import {
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  FileQuestion,
  type LucideIcon,
  X,
} from "lucide-react";
import { useState } from "react";

import { Badge, Button, IconButton } from "@/components/ui";

import type { EnvComparison } from "./envApi";

type ComparedFile = EnvComparison["files"][number];

/** Итог сверки файла: каждый файл попадает ровно в одно состояние и в один счётчик */
type FileState = "error" | "absent" | "lacking" | "ready";

/**
 * Состояние файла. Готов файл, где заданы все переменные шаблона; без .env готов только
 * шаблон без переменных: ему .env не нужен
 */
function fileState(file: ComparedFile): FileState {
  if (file.error) return "error";
  if (file.ok) return "ready";
  return file.envExists ? "lacking" : "absent";
}

/** Порядок в списке: сначала то, что требует внимания */
const STATE_RANK: Record<FileState, number> = { error: 0, absent: 1, lacking: 2, ready: 3 };

function countStates(files: ReadonlyArray<ComparedFile>): Record<FileState, number> {
  const counts: Record<FileState, number> = { error: 0, absent: 0, lacking: 0, ready: 0 };
  for (const file of files) counts[fileState(file)] += 1;
  return counts;
}

/** Папка шаблона внутри репозитория или «корень» для файлов верхнего уровня */
function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "корень" : path.slice(0, slash);
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function ComparisonCard({
  comparison,
  onClose,
}: {
  readonly comparison: EnvComparison;
  readonly onClose: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const files = [...comparison.files].sort(
    (left, right) =>
      STATE_RANK[fileState(left)] - STATE_RANK[fileState(right)] ||
      left.template.localeCompare(right.template),
  );
  const { error: failed, absent, lacking, ready } = countStates(files);
  const visible = showAll ? files : files.filter((file) => fileState(file) !== "ready");

  return (
    <section
      aria-label="Сверка с шаблонами"
      className="overflow-hidden rounded-lg border border-line bg-panel text-sm"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-2">
        <h2 className="font-medium">Сверка с шаблонами</h2>
        {files.length ? (
          <p className="flex flex-wrap gap-x-3 text-xs text-muted">
            <span>Файлов: {files.length}</span>
            <span className="text-emerald-300">готово {ready}</span>
            {lacking ? <span className="text-danger">с пропусками {lacking}</span> : null}
            {absent ? <span className="text-amber-200">без .env {absent}</span> : null}
            {failed ? <span className="text-danger">с ошибкой {failed}</span> : null}
          </p>
        ) : null}
        <span className="flex-1" />
        {ready && ready < files.length ? (
          <Button variant="ghost" size="sm" onClick={() => setShowAll((value) => !value)}>
            {showAll ? "Только с проблемами" : `Показать все (${files.length})`}
          </Button>
        ) : null}
        <IconButton label="Скрыть сверку" className="size-7" onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </header>
      {!files.length ? (
        <p className="p-3 text-muted">
          В репозитории нет шаблонов .env.example, .env.sample, .env.template или .env.dist.
        </p>
      ) : null}
      {files.length && !visible.length ? (
        <p className="flex items-center gap-2 p-3 text-muted">
          <CheckCircle2 className="size-4 text-emerald-400" /> Все переменные шаблонов заданы
        </p>
      ) : null}
      <ul className="divide-y divide-line">
        {visible.map((file) => (
          <ComparedFileRow key={file.template} file={file} />
        ))}
      </ul>
    </section>
  );
}

interface FileStatus {
  readonly icon: LucideIcon;
  readonly tone: string;
}

/** Значок и цвет состояния файла: ошибка, нет .env, всё задано или есть пропуски */
function fileStatus(file: ComparedFile): FileStatus {
  const statuses: Record<FileState, FileStatus> = {
    error: { icon: CircleAlert, tone: "text-danger" },
    absent: { icon: FileQuestion, tone: "text-amber-200" },
    ready: { icon: CheckCircle2, tone: "text-emerald-400" },
    lacking: { icon: CircleAlert, tone: file.missing.length ? "text-danger" : "text-amber-200" },
  };
  return statuses[fileState(file)];
}

/** Файл одной строкой со счётчиками; имена переменных раскрываются по нажатию */
function ComparedFileRow({ file }: { readonly file: ComparedFile }) {
  const state = fileState(file);
  const status = fileStatus(file);
  const Icon = status.icon;
  const lacking = state === "lacking";
  const summary = (
    <>
      <Icon className={`size-4 shrink-0 ${status.tone}`} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-xs text-ink">{folderOf(file.template)}</span>
        <span className="block truncate font-mono text-[11px] text-muted">
          {fileName(file.template)} → {fileName(file.envFile)}
        </span>
      </span>
      <span className="flex shrink-0 flex-wrap justify-end gap-1 *:text-[11px]">
        {file.error ? <Badge tone="danger">{file.error}</Badge> : null}
        {state === "absent" ? (
          <Badge tone="warning">нет файла {fileName(file.envFile)}</Badge>
        ) : null}
        {lacking && file.missing.length ? (
          <Badge tone="danger">не хватает {file.missing.length}</Badge>
        ) : null}
        {lacking && file.empty.length ? (
          <Badge tone="warning">пустых {file.empty.length}</Badge>
        ) : null}
        {file.envExists && !file.error && file.extra.length ? (
          <Badge tone="neutral">лишних {file.extra.length}</Badge>
        ) : null}
        {state === "ready" ? (
          <span className="text-muted">
            {file.envExists ? "Все переменные шаблона заданы" : "В шаблоне нет переменных"}
          </span>
        ) : null}
      </span>
    </>
  );
  if (!lacking) {
    return <li className="flex items-center gap-3 px-3 py-2">{summary}</li>;
  }
  return (
    <li>
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2 hover:bg-raised/40">
          {summary}
          <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
        </summary>
        <div className="flex flex-col gap-2 px-3 pb-3 pl-10">
          <KeyChips label="Не хватает" keys={file.missing} tone="border-danger/30 text-danger" />
          <KeyChips label="Пустые" keys={file.empty} tone="border-amber-500/30 text-amber-100" />
          <KeyChips label="Нет в шаблоне" keys={file.extra} tone="border-line text-muted" />
        </div>
      </details>
    </li>
  );
}

function KeyChips({
  label,
  keys,
  tone,
}: {
  readonly label: string;
  readonly keys: ReadonlyArray<string>;
  readonly tone: string;
}) {
  if (!keys.length) return null;
  return (
    <div>
      <p className="mb-1 text-xs text-muted">{label}</p>
      <ul aria-label={label} className="flex flex-wrap gap-1">
        {keys.map((key) => (
          <li key={key} className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${tone}`}>
            {key}
          </li>
        ))}
      </ul>
    </div>
  );
}
