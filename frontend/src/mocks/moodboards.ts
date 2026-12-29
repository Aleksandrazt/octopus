import { http, HttpResponse } from "msw";

import { placeholderSvg } from "./museum";
import { placed } from "./ordering";
import { apiUrl } from "./url";

/** Мудборд в формате ReadBoard из services/moodboards/schema/board.py */
export interface MockBoard {
  id_: string;
  title: string;
  notes: string;
  folder_id: string | null;
  position: number;
  tracker_item_id: string | null;
  made_on: string | null;
  content_type: string;
  size: number;
  created_at: string;
  updated_at: string;
}

export interface MockFolder {
  id_: string;
  title: string;
  description: string;
  tracker_item_id: string | null;
  position: number;
  created_at: string;
}

let created = 0;

function nextTime(): string {
  return new Date(Date.UTC(2026, 0, 1) + (created += 1) * 60_000).toISOString();
}

export function mockBoard(fields: Partial<MockBoard> & Pick<MockBoard, "title">): MockBoard {
  const at = nextTime();
  return {
    id_: crypto.randomUUID(),
    notes: "",
    folder_id: null,
    position: 0,
    tracker_item_id: null,
    made_on: null,
    content_type: "image/png",
    size: 100,
    created_at: at,
    updated_at: at,
    ...fields,
  };
}

export function mockFolder(fields: Partial<MockFolder> & Pick<MockFolder, "title">): MockFolder {
  return {
    id_: crypto.randomUUID(),
    description: "",
    tracker_item_id: null,
    position: 0,
    created_at: nextTime(),
    ...fields,
  };
}

function demo(): { boards: MockBoard[]; folders: MockFolder[] } {
  const novels = mockFolder({ title: "Достоевский", description: "Герои и их комнаты" });
  const games = mockFolder({ title: "Мор", position: 1 });
  return {
    folders: [novels, games],
    boards: [
      mockBoard({ title: "Ставрогин", folder_id: novels.id_, made_on: "2026-12-24" }),
      mockBoard({ title: "Иван Карамазов", folder_id: novels.id_, position: 1 }),
      mockBoard({ title: "Бакалавр", folder_id: games.id_ }),
      mockBoard({ title: "Обломов", made_on: "2026-12-25" }),
      mockBoard({ title: "Долохов", position: 1 }),
    ],
  };
}

const boards = new Map<string, MockBoard>();
const folders = new Map<string, MockFolder>();
const uploads = new Map<string, File>();

/** Заменить мудборды и папки; без аргументов — демонстрационные */
export function resetMoodboards(
  items?: ReadonlyArray<MockBoard>,
  folderItems: ReadonlyArray<MockFolder> = [],
): void {
  const data = items ? { boards: items, folders: folderItems } : demo();
  boards.clear();
  folders.clear();
  uploads.clear();
  data.boards.forEach((board) => boards.set(board.id_, structuredClone(board)));
  data.folders.forEach((folder) => folders.set(folder.id_, structuredClone(folder)));
}

resetMoodboards();

export function storedBoards(): MockBoard[] {
  return [...boards.values()];
}

export function storedFolders(): MockFolder[] {
  return [...folders.values()].sort((a, b) => a.position - b.position);
}

/** Мудборды папки по порядку; null — без папки */
export function boardsIn(folderId: string | null): MockBoard[] {
  return storedBoards()
    .filter((board) => board.folder_id === folderId)
    .sort((a, b) => a.position - b.position);
}

function matches(board: MockBoard, params: URLSearchParams): boolean {
  const folder = params.get("folder_id");
  const item = params.get("tracker_item_id");
  const search = params.get("search")?.toLowerCase();
  return (
    (!folder || board.folder_id === folder) &&
    (params.get("unfiled") !== "true" || board.folder_id === null) &&
    (!item || board.tracker_item_id === item) &&
    (!search || `${board.title} ${board.notes}`.toLowerCase().includes(search))
  );
}

/** Мудборд с такой же картинкой: сервис сравнивает хеши, здесь хватает размера и текста */
async function sameUpload(file: File): Promise<string | undefined> {
  const content = await file.text();
  for (const [id, stored] of uploads) {
    if (stored.size === file.size && (await stored.text()) === content) {
      return id;
    }
  }
  return undefined;
}

const url = (path: string) => apiUrl(`/moodboards${path}`);
const ok = () => HttpResponse.json({ status: "ok" });
const notFound = (detail = "Мудборд не найден") => HttpResponse.json({ detail }, { status: 404 });
const textField = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : null;
};

/** Поддельный Moodboards API; форматы ответов совпадают с services/moodboards/main.py */
export const moodboardsHandlers = [
  http.get(url("/boards"), ({ request }) => {
    const params = new URL(request.url).searchParams;
    const byPosition = params.get("sort_by") === "position";
    const items = storedBoards()
      .filter((board) => matches(board, params))
      .sort((a, b) =>
        byPosition ? a.position - b.position : b.created_at.localeCompare(a.created_at),
      );
    return HttpResponse.json({ items, next_cursor: null });
  }),
  http.post(url("/boards"), async ({ request }) => {
    const form = await request.formData();
    const file = form.get("file") as File;
    const existing = await sameUpload(file);
    if (existing) {
      return HttpResponse.json({ id: existing, duplicate: true });
    }
    const folderId = textField(form, "folder_id");
    if (folderId && !folders.has(folderId)) {
      return notFound("Папка не найдена");
    }
    const board = mockBoard({
      title: textField(form, "title") ?? "",
      notes: textField(form, "notes") ?? "",
      folder_id: folderId,
      position: boardsIn(folderId).length,
      tracker_item_id: textField(form, "tracker_item_id"),
      made_on: textField(form, "made_on"),
      content_type: file.type || "image/png",
      size: file.size,
    });
    boards.set(board.id_, board);
    uploads.set(board.id_, file);
    return HttpResponse.json({ id: board.id_, duplicate: false }, { status: 201 });
  }),
  http.post(url("/boards/bulk-delete"), async ({ request }) => {
    const ids = (await request.json()) as string[];
    ids.forEach((id) => uploads.delete(id));
    return HttpResponse.json({ deleted: ids.filter((id) => boards.delete(id)).length });
  }),
  http.get(url("/boards/:id/content"), ({ params }) => {
    const id = String(params.id);
    const upload = uploads.get(id);
    return upload
      ? new HttpResponse(upload, { headers: { "Content-Type": upload.type } })
      : new HttpResponse(placeholderSvg(id), { headers: { "Content-Type": "image/svg+xml" } });
  }),
  http.get(url("/boards/:id"), ({ params }) => {
    const board = boards.get(String(params.id));
    return board ? HttpResponse.json(board) : notFound();
  }),
  http.patch(url("/boards/:id"), async ({ params, request }) => {
    const board = boards.get(String(params.id));
    if (!board) {
      return notFound();
    }
    const { position, ...fields } = (await request.json()) as Partial<MockBoard>;
    const folderId = fields.folder_id === undefined ? board.folder_id : fields.folder_id;
    const moved = folderId !== board.folder_id;
    const next = {
      ...board,
      ...fields,
      position: moved ? boardsIn(folderId).length : board.position,
    };
    boards.set(next.id_, next);
    if (position !== undefined) {
      placed(boardsIn(folderId), next, position).forEach((item) => boards.set(item.id_, item));
    }
    return ok();
  }),
  http.get(url("/folders"), () =>
    HttpResponse.json({
      total: boards.size,
      unfiled: boardsIn(null).length,
      folders: storedFolders().map((folder) => {
        const content = boardsIn(folder.id_);
        return { ...folder, boards: content.length, cover_board_id: content[0]?.id_ ?? null };
      }),
    }),
  ),
  http.post(url("/folders"), async ({ request }) => {
    const body = (await request.json()) as Pick<MockFolder, "title">;
    const folder = mockFolder({ ...body, position: folders.size });
    folders.set(folder.id_, folder);
    return HttpResponse.json({ id: folder.id_ }, { status: 201 });
  }),
  http.patch(url("/folders/:id"), async ({ params, request }) => {
    const folder = folders.get(String(params.id));
    if (!folder) {
      return notFound("Папка не найдена");
    }
    const { position, ...fields } = (await request.json()) as Partial<MockFolder>;
    Object.assign(folder, fields);
    if (position !== undefined) {
      placed(storedFolders(), folder, position).forEach((item) => folders.set(item.id_, item));
    }
    return ok();
  }),
  http.delete(url("/folders/:id"), ({ params }) => {
    const id = String(params.id);
    if (!folders.delete(id)) {
      return notFound("Папка не найдена");
    }
    const start = boardsIn(null).length;
    boardsIn(id).forEach((board, index) =>
      boards.set(board.id_, { ...board, folder_id: null, position: start + index }),
    );
    return ok();
  }),
];
