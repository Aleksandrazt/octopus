import { z } from "zod";

import { type WorkerTasks, workerTasks } from "./workerTasks";

const folderSchema = z.object({ name: z.string(), path: z.string(), repository: z.boolean() });
export type CodeFolder = z.output<typeof folderSchema>;

const listingSchema = z.object({
  root: z.string(),
  path: z.string(),
  parent: z.string().nullable(),
  folders: z.array(folderSchema),
  truncated: z.boolean(),
});
/** Содержимое папки внутри одной из папок с кодом */
export type FolderListing = z.output<typeof listingSchema>;

const infoSchema = z
  .object({
    repository: z.boolean(),
    remote: z.string().nullable(),
    default_branch: z.string().nullable(),
  })
  .transform(({ default_branch: defaultBranch, ...rest }) => ({ ...rest, defaultBranch }));
/** Что Git знает о папке: репозиторий ли это, адрес remote и основная ветка */
export type RepositoryInfo = z.output<typeof infoSchema>;

/** Обзор папок с кодом через Worker: браузер не отдаёт полный путь выбранной папки */
export class FoldersApi {
  constructor(private readonly tasks: WorkerTasks) {}

  /** Папки внутри path; без path — список подключённых папок с кодом */
  list(path: string | null, signal?: AbortSignal): Promise<FolderListing> {
    return this.tasks.run("code_folders", path ? { path } : {}, listingSchema, { signal });
  }

  info(path: string): Promise<RepositoryInfo> {
    return this.tasks.run("repository_info", { path }, infoSchema);
  }
}

export const foldersApi = new FoldersApi(workerTasks);
