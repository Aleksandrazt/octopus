import { z } from "zod";

import { type WorkerTasks, workerTasks } from "./workerTasks";

const fileSchema = z.object({ status: z.string(), path: z.string(), conflict: z.boolean() });

const statusSchema = z
  .object({
    branch: z.string().nullable(),
    head: z.string().nullable(),
    upstream: z.string().nullable(),
    ahead: z.number().int(),
    behind: z.number().int(),
    dirty: z.boolean(),
    files: z.array(fileSchema),
    truncated: z.boolean(),
  })
  .transform((state) => ({
    ...state,
    hasConflicts: state.files.some((file) => file.conflict),
  }));

/** Состояние рабочей копии: ветка, синхронизация с upstream, изменённые файлы */
export type GitStatus = z.output<typeof statusSchema>;

const branchSchema = z.object({
  name: z.string(),
  hash: z.string(),
  current: z.boolean(),
  remote: z.boolean(),
});
export type GitBranch = z.output<typeof branchSchema>;

const branchesSchema = z.object({ branches: z.array(branchSchema), truncated: z.boolean() });
export type GitBranches = z.output<typeof branchesSchema>;

const stashSchema = z.object({ index: z.number().int(), hash: z.string(), subject: z.string() });
export type GitStash = z.output<typeof stashSchema>;
const stashesSchema = z.object({ entries: z.array(stashSchema), truncated: z.boolean() });

const writeSchema = z
  .object({
    action: z.string(),
    outcome: z.enum(["completed", "conflict", "awaiting_manual_commit"]),
    state: statusSchema,
  })
  .passthrough();
export type GitWriteResult = z.output<typeof writeSchema>;

export type StashAction = "stash_apply" | "stash_pop" | "stash_drop";

/** Чтение и подтверждённые операции Git в подключённом репозитории через Worker */
export class GitApi {
  constructor(private readonly tasks: WorkerTasks) {}

  status(projectId: string, signal?: AbortSignal): Promise<GitStatus> {
    return this.tasks.run("git_status", { project_id: projectId }, statusSchema, { signal });
  }

  branches(projectId: string, signal?: AbortSignal): Promise<GitBranches> {
    return this.tasks.run("git_branches", { project_id: projectId }, branchesSchema, { signal });
  }

  /** Локальные ветки, уже слитые в base: без текущей, защищённых и занятых worktree */
  mergedInto(projectId: string, base: string, signal?: AbortSignal): Promise<GitBranches> {
    const input = { project_id: projectId, base };
    return this.tasks.run("git_branches", input, branchesSchema, { signal });
  }

  stashes(projectId: string, signal?: AbortSignal) {
    return this.tasks.run("git_stashes", { project_id: projectId }, stashesSchema, { signal });
  }

  private write(projectId: string, action: string, input: Record<string, unknown> = {}) {
    const payload = { project_id: projectId, action, confirmed: true, ...input };
    return this.tasks.run("git_write", payload, writeSchema);
  }

  fetch(projectId: string) {
    return this.write(projectId, "fetch");
  }

  pull(projectId: string, branch: string) {
    return this.write(projectId, "pull", { expected_branch: branch });
  }

  push(projectId: string, branch: string) {
    return this.write(projectId, "push", { branch });
  }

  switchTo(projectId: string, branch: string) {
    return this.write(projectId, "switch", { branch });
  }

  createBranch(projectId: string, branch: string) {
    return this.write(projectId, "branch_create", { branch });
  }

  /** Удаляет только слитую ветку и только если её хеш не изменился с момента показа */
  deleteMerged(projectId: string, branch: GitBranch, base: string) {
    return this.write(projectId, "branch_delete", {
      branch: branch.name,
      base,
      expected_hash: branch.hash,
    });
  }

  stash(projectId: string, message: string, includeUntracked: boolean) {
    return this.write(projectId, "stash_create", {
      include_untracked: includeUntracked,
      ...(message ? { message } : {}),
    });
  }

  changeStash(projectId: string, action: StashAction, entry: GitStash) {
    return this.write(projectId, action, { index: entry.index, expected_hash: entry.hash });
  }
}

export const gitApi = new GitApi(workerTasks);

/** Ветки, от которых обычно считают слитые: первая найденная станет базой по умолчанию */
export const BASE_CANDIDATES = ["main", "master", "dev", "develop"] as const;

/** База для очистки: основная ветка репозитория или текущая */
export function defaultBase(branches: ReadonlyArray<GitBranch>, current: string | null): string {
  const local = new Set(branches.filter((branch) => !branch.remote).map((branch) => branch.name));
  return BASE_CANDIDATES.find((name) => local.has(name)) ?? current ?? "";
}
