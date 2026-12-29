import { z } from "zod";

import { createdRecordSchema, operationStatusSchema } from "@/api/common";
import { CrudClient } from "@/api/crud";
import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient, Query } from "@/api/http";

const boardSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    notes: z.string(),
    folder_id: z.uuid().nullable(),
    position: z.number().int(),
    tracker_item_id: z.uuid().nullable(),
    made_on: z.iso.date().nullable(),
    content_type: z.string(),
    size: z.number().int(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .transform(
    ({
      id_,
      folder_id,
      tracker_item_id,
      made_on,
      content_type,
      created_at,
      updated_at,
      ...rest
    }) => ({
      ...rest,
      id: id_,
      folderId: folder_id,
      trackerItemId: tracker_item_id,
      madeOn: made_on,
      contentType: content_type,
      createdAt: new Date(created_at),
      updatedAt: new Date(updated_at),
    }),
  );

export type Board = z.output<typeof boardSchema>;

const folderSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    description: z.string(),
    tracker_item_id: z.uuid().nullable(),
    position: z.number().int(),
    boards: z.number().int(),
    cover_board_id: z.uuid().nullable(),
    created_at: z.iso.datetime({ offset: true }),
  })
  .transform(({ id_, tracker_item_id, cover_board_id, created_at, ...rest }) => ({
    ...rest,
    id: id_,
    trackerItemId: tracker_item_id,
    coverBoardId: cover_board_id,
    createdAt: new Date(created_at),
  }));

export type Folder = z.output<typeof folderSchema>;

const folderListSchema = z.object({
  total: z.number().int(),
  unfiled: z.number().int(),
  folders: z.array(folderSchema),
});

export type FolderList = z.output<typeof folderListSchema>;

const addedBoardSchema = z.object({ id: z.uuid(), duplicate: z.boolean() });

/** Новый мудборд или, при duplicate, уже имеющийся с такой же картинкой */
export type AddedBoard = z.output<typeof addedBoardSchema>;

/** Отбор мудбордов; пустой отбор — все */
export interface BoardFilter {
  readonly folderId?: string;
  /** Только мудборды без папки */
  readonly unfiled?: boolean;
  readonly trackerItemId?: string;
  readonly search?: string;
}

/** Поля мудборда, которые задаёт пользователь; null очищает поле */
export interface BoardDraft {
  readonly title: string;
  readonly notes?: string;
  readonly folderId?: string | null;
  readonly trackerItemId?: string | null;
  readonly madeOn?: string | null;
}

export type BoardChanges = Partial<BoardDraft> & { readonly position?: number };

export interface FolderDraft {
  readonly title?: string;
  readonly description?: string;
  readonly trackerItemId?: string | null;
  readonly position?: number;
}

const PAGE_SIZE = 60;
const BOARDS_PATH = "/moodboards/boards";
const FOLDERS_PATH = "/moodboards/folders";

/** Имена полей в API: остальные совпадают */
const FIELD_NAMES: Readonly<Record<string, string>> = {
  folderId: "folder_id",
  trackerItemId: "tracker_item_id",
  madeOn: "made_on",
};

/** Поля в именах API: пропущенные не отправляются */
function toPayload(fields: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [FIELD_NAMES[key] ?? key, value]),
  );
}

/** Порядок папки, а при поиске и отборе по всем папкам — новые сверху */
function sortQuery({ folderId, unfiled }: BoardFilter): Query {
  return folderId || unfiled
    ? { sort_by: "position", direction: "asc" }
    : { sort_by: "created_at", direction: "desc" };
}

/** Адрес картинки мудборда для <img> */
export function boardSrc(boardId: string): string {
  return `${API_BASE_URL}${BOARDS_PATH}/${boardId}/content`;
}

/** Клиент маршрутов /moodboards в Gateway: мудборды и папки */
class MoodboardsApi extends CrudClient<Board, BoardDraft, BoardChanges> {
  constructor(client: HttpClient) {
    super(client, BOARDS_PATH, boardSchema);
  }

  boards(filter: BoardFilter, cursor?: string, signal?: AbortSignal) {
    return this.page(
      {
        folder_id: filter.folderId,
        unfiled: filter.unfiled || undefined,
        tracker_item_id: filter.trackerItemId,
        search: filter.search || undefined,
        ...sortQuery(filter),
        limit: PAGE_SIZE,
        cursor,
      },
      signal,
    );
  }

  protected override toPayload(fields: BoardDraft | BoardChanges): Record<string, unknown> {
    return toPayload(fields);
  }

  /** Добавить картинку мудбордом; такая же картинка второй раз не сохраняется */
  add(file: File, draft: BoardDraft): Promise<AddedBoard> {
    const form = new FormData();
    form.append("file", file);
    for (const [name, value] of Object.entries(toPayload(draft))) {
      if (typeof value === "string" && value) {
        form.append(name, value);
      }
    }
    return this.client.post(BOARDS_PATH, addedBoardSchema, { body: form });
  }

  folders(signal?: AbortSignal): Promise<FolderList> {
    return this.client.get(FOLDERS_PATH, folderListSchema, { signal });
  }

  createFolder(draft: FolderDraft): Promise<string> {
    return this.client.post(FOLDERS_PATH, createdRecordSchema, { body: toPayload(draft) });
  }

  updateFolder(id: string, draft: FolderDraft): Promise<void> {
    return this.client.patch(`${FOLDERS_PATH}/${id}`, operationStatusSchema, {
      body: toPayload(draft),
    });
  }

  removeFolder(id: string): Promise<void> {
    return this.client.delete(`${FOLDERS_PATH}/${id}`, operationStatusSchema);
  }
}

export const moodboardsApi = new MoodboardsApi(gateway);
