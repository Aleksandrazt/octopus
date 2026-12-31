import { ArrowLeft, MapPin, Pencil, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { Slot } from "@/app/Slot";
import {
  Badge,
  Confirm,
  IconButton,
  InlineNotice,
  PageTitle,
  Select,
  LoadingNote,
} from "@/components/ui";

import type { Work } from "./api";
import { useDeleteWork, useHalls, useHang, useUnhang, useWork } from "./hooks";
import { MuseumLayout } from "./MuseumLayout";
import { centuryLabel, formatSeenOn, KIND_LABELS, sharedPicture, workByline } from "./options";
import { EditWorkDialog } from "./WorkForm";
import { Gallery } from "./WorkGallery";

/** Страница работы: изображения, табличка, заметки и залы, где она висит */
export function WorkPage() {
  const { workId = "" } = useParams();
  const { data: work, isPending, isError, error } = useWork(workId);

  return (
    <MuseumLayout>
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 md:px-8">
        <Link
          to="/museum"
          className="flex items-center gap-1 self-start text-sm text-muted hover:text-ink"
        >
          <ArrowLeft className="size-4" />К коллекции
        </Link>
        {isPending ? <LoadingNote /> : null}
        {isError ? <InlineNotice>Не удалось открыть работу: {error.message}</InlineNotice> : null}
        {work ? <WorkView work={work} /> : null}
      </div>
    </MuseumLayout>
  );
}

function WorkView({ work }: { readonly work: Work }) {
  const [editing, setEditing] = useState(false);
  const remove = useDeleteWork();
  const navigate = useNavigate();
  const byline = workByline(work);

  return (
    // Длинное слово без пробелов в названии, заметках или месте переносится, а не
    // растягивает страницу вбок: overflow-wrap наследуется всеми строками работы
    <article
      aria-label={work.title}
      className="grid grid-cols-1 gap-6 [overflow-wrap:anywhere] lg:grid-cols-[minmax(0,1fr)_360px]"
    >
      <Gallery work={work} pasteDisabled={editing} />
      <div className="flex min-w-0 flex-col gap-5">
        <header className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <PageTitle variant="gallery" className="leading-tight">
              {work.title}
            </PageTitle>
            {byline ? <p className="mt-1 text-muted">{byline}</p> : null}
          </div>
          <Slot name="museumWorkActions" props={{ picture: sharedPicture(work) }} />
          <IconButton label="Изменить работу" onClick={() => setEditing(true)}>
            <Pencil className="size-4" />
          </IconButton>
          <Confirm
            trigger={
              <IconButton label="Удалить работу">
                <Trash2 className="size-4" />
              </IconButton>
            }
            title="Удалить работу?"
            subject={work.title}
            description="Работа и её изображения пропадут из музея и из всех залов."
            confirmLabel="Удалить"
            onConfirm={() =>
              remove.mutate(work.id, {
                onSuccess: () => void navigate("/museum", { replace: true }),
              })
            }
          />
        </header>
        <div className="flex flex-wrap gap-1.5">
          <Link to={`/museum?kind=${work.kind}`}>
            <Badge>{KIND_LABELS[work.kind]}</Badge>
          </Link>
          {work.century !== null ? (
            <Link to={`/museum?century=${work.century}`}>
              <Badge>{centuryLabel(work.century)}</Badge>
            </Link>
          ) : null}
          {work.tags.map((tag) => (
            <Link key={tag} to={`/museum?tag=${encodeURIComponent(tag)}`}>
              <Badge tone="accent">#{tag}</Badge>
            </Link>
          ))}
        </div>
        {work.seenAt || work.seenOn ? (
          <p className="flex items-start gap-2 text-sm text-muted">
            <MapPin className="mt-0.5 size-4 shrink-0" />
            <span>
              Увидела{" "}
              {work.seenAt ? (
                <Link
                  to={`/museum?place=${encodeURIComponent(work.seenAt)}`}
                  className="text-ink hover:underline"
                >
                  {work.seenAt}
                </Link>
              ) : null}
              {work.seenAt && work.seenOn ? ", " : null}
              {work.seenOn ? formatSeenOn(work.seenOn) : null}
            </span>
          </p>
        ) : null}
        {work.notes ? (
          <p className="text-sm leading-relaxed whitespace-pre-wrap">{work.notes}</p>
        ) : null}
        <HallsOfWork work={work} />
      </div>
      {editing ? <EditWorkDialog work={work} open onOpenChange={setEditing} /> : null}
    </article>
  );
}

/** Залы, где висит работа: ссылка, снять из зала и повесить в другой */
function HallsOfWork({ work }: { readonly work: Work }) {
  const halls = useHalls().data ?? [];
  const hang = useHang();
  const unhang = useUnhang();
  const hanging = halls.filter((hall) => work.hallIds.includes(hall.id));
  const free = halls.filter((hall) => !work.hallIds.includes(hall.id));

  return (
    <section aria-label="Залы" className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold tracking-wide text-faint uppercase">Залы</h2>
      {hanging.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {hanging.map((hall) => (
            <li
              key={hall.id}
              className="inline-flex items-center gap-1 rounded-full bg-section-museum/15 py-1 pr-1 pl-3 text-sm"
            >
              <Link to={`/museum/halls/${hall.id}`} className="hover:underline">
                {hall.title}
              </Link>
              <button
                type="button"
                aria-label={`Снять из зала «${hall.title}»`}
                className="rounded-full p-0.5 hover:bg-white/10"
                onClick={() => unhang.mutate({ hallId: hall.id, workId: work.id })}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Пока ни в одном зале.</p>
      )}
      {free.length ? (
        <Select
          aria-label="Повесить в зал"
          value=""
          onChange={(event) => {
            if (event.target.value) {
              hang.mutate({ hallId: event.target.value, workId: work.id });
            }
          }}
        >
          <option value="">Повесить в зал…</option>
          {free.map((hall) => (
            <option key={hall.id} value={hall.id}>
              {hall.title}
            </option>
          ))}
        </Select>
      ) : null}
      {!halls.length ? (
        <Link to="/museum/halls" className="text-sm text-accent hover:underline">
          Создать первый зал
        </Link>
      ) : null}
    </section>
  );
}
