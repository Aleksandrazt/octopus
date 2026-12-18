import { z } from "zod";

import { REQUIRED } from "@/components/ui/Field";

import { TITLE_KINDS, TRACK_STATUSES, type ItemDraft, type TrackedItem } from "./api";
import { EPISODIC_KINDS, MAX_RATING, PROGRESS_LABELS, type TrackerShelf } from "./options";

/** Ограничения совпадают с CreateItem в services/tracker/schema/item.py */
const TITLE_MAX = 200;
const CREATOR_MAX = 200;
const PERSON_MAX = 100;
const URL_PROTOCOL = /^https?$/;
const COUNT_PATTERN = /^\d{0,6}$/;
const YEAR_PATTERN = /^(\d{4})?$/;
export const IMAGE_TYPE_LIST = ["image/jpeg", "image/png", "image/gif", "image/webp"];
export const IMAGE_TYPES = IMAGE_TYPE_LIST.join(",");

const countField = z.string().trim().regex(COUNT_PATTERN, "Целое число");

export const formSchema = z.object({
  kind: z.enum(TITLE_KINDS),
  title: z.string().trim().min(1, REQUIRED).max(TITLE_MAX, "Слишком длинное название"),
  status: z.enum(TRACK_STATUSES),
  rating: z.number().int().min(1).max(MAX_RATING).nullable(),
  creator: z.string().trim().max(CREATOR_MAX, "Слишком длинно"),
  year: z.string().trim().regex(YEAR_PATTERN, "Год из четырёх цифр"),
  genres: z.string(),
  platform: z.string().trim().max(PERSON_MAX, "Слишком длинно"),
  season: countField,
  progress: countField,
  progressTotal: countField,
  comment: z.string(),
  url: z
    .string()
    .trim()
    .pipe(
      z.union([
        z.literal(""),
        z.url({ protocol: URL_PROTOCOL, error: "Ссылка должна начинаться с http:// или https://" }),
      ]),
    ),
  recommendedBy: z.string().trim().max(PERSON_MAX, "Слишком длинно"),
  startedAt: z.string(),
  finishedAt: z.string(),
});

export type FormValues = z.infer<typeof formSchema>;

export function emptyForm(shelf: TrackerShelf): FormValues {
  return {
    kind: shelf.kinds[0] ?? "movie",
    title: "",
    status: "planned",
    rating: null,
    creator: "",
    year: "",
    genres: "",
    platform: "",
    season: "",
    progress: "",
    progressTotal: "",
    comment: "",
    url: "",
    recommendedBy: "",
    startedAt: "",
    finishedAt: "",
  };
}

const text = (value: string | number | null) => (value === null ? "" : String(value));

export function toFormValues(item: TrackedItem): FormValues {
  return {
    kind: item.kind,
    title: item.title,
    status: item.status,
    rating: item.rating,
    creator: text(item.creator),
    year: text(item.year),
    genres: item.genres.join(", "),
    platform: text(item.platform),
    season: text(item.season),
    progress: text(item.progress),
    progressTotal: text(item.progressTotal),
    comment: text(item.comment),
    url: text(item.url),
    recommendedBy: text(item.recommendedBy),
    startedAt: text(item.startedAt),
    finishedAt: text(item.finishedAt),
  };
}

const orNull = (value: string) => value.trim() || null;
const numberOrNull = (value: string) => (value.trim() ? Number(value) : null);

/** Пустые поля уходят как null; поля чужого вида (серии у фильма) очищаются */
export function toDraft(values: FormValues): ItemDraft {
  const episodic = EPISODIC_KINDS.has(values.kind);
  const counted = PROGRESS_LABELS[values.kind] !== undefined;
  const finished = values.status === "completed" || values.status === "dropped";
  return {
    kind: values.kind,
    title: values.title.trim(),
    status: values.status,
    rating: values.rating,
    creator: orNull(values.creator),
    year: numberOrNull(values.year),
    genres: [
      ...new Set(
        values.genres
          .split(",")
          .map((genre) => genre.trim())
          .filter(Boolean),
      ),
    ],
    platform: values.kind === "game" ? orNull(values.platform) : null,
    season: episodic ? numberOrNull(values.season) : null,
    progress: counted ? numberOrNull(values.progress) : null,
    progressTotal: counted ? numberOrNull(values.progressTotal) : null,
    comment: orNull(values.comment),
    url: orNull(values.url),
    recommendedBy: orNull(values.recommendedBy),
    startedAt: orNull(values.startedAt),
    finishedAt: finished ? orNull(values.finishedAt) : null,
  };
}
