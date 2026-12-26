import { Download } from "lucide-react";

import { InlineNotice } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";

import { fileUrl, type BlockReport, type ImportReport, type Job, type Manifest } from "./api";
import { BLOCK_STATUS_VIEWS, blockTitle, describeChange, DRY_RUN_STATUS_VIEWS } from "./labels";

/** Как показывать подробности отчёта по блокам: сразу или под «Подробно по блокам» */
type ReportDetails = "open" | "collapsed";

interface JobResultProps {
  readonly job: Job;
  readonly details?: ReportDetails;
}

/** Итог задания: опись архива, отчёт импорта или собранный установщик */
export function JobResult({ job, details = "open" }: JobResultProps) {
  if (job.error) {
    return <InlineNotice>{job.error}</InlineNotice>;
  }
  return (
    <div className="flex flex-col gap-3">
      {job.archive ? (
        <p className="text-sm">
          Создан архив <DownloadLink name={job.archive} />. Пароль храни отдельно от файла.
        </p>
      ) : null}
      {job.kind === "inspect" && job.manifest ? (
        <p className="text-sm text-success">Архив цел, пароль подходит</p>
      ) : null}
      {job.manifest ? <ManifestTable manifest={job.manifest} /> : null}
      {job.report ? <ReportView report={job.report} details={details} /> : null}
      {job.installer ? (
        <div className="flex flex-col gap-2 text-sm">
          <p>
            Установщик <DownloadLink name={job.installer.name} /> из коммита{" "}
            <code>{job.installer.commit}</code>
            {job.installer.data ? `, данные ${job.installer.data} внутри` : ", без данных"}.
          </p>
          <p className="text-muted">
            На другом компьютере распакуй zip и запусти <code>install.cmd</code>.
            {job.installer.data ? " Пароль архива данных передай отдельно от файла." : ""}
          </p>
          {job.installer.changes.length ? <ChangesNotice changes={job.installer.changes} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function DownloadLink({ name }: { readonly name: string }) {
  return (
    <a
      className="inline-flex items-center gap-1 text-info hover:underline"
      href={fileUrl(name)}
      download={name}
    >
      <Download className="size-3.5" />
      {name}
    </a>
  );
}

/** Незакоммиченные изменения, которые не попадут в установщик */
export function ChangesNotice({ changes }: { readonly changes: ReadonlyArray<string> }) {
  return (
    <InlineNotice tone="info" title={`Не попадёт в установщик: ${changes.length}`}>
      <p>Установщик берёт код последнего коммита. Закоммить изменения, чтобы они туда попали.</p>
      <details className="mt-1">
        <summary className="cursor-pointer">Список изменений</summary>
        <ul className="mt-1 text-xs">
          {changes.map((change) => {
            const { kind, path } = describeChange(change);
            return (
              <li key={change}>
                <span className="text-faint">{kind}</span>{" "}
                <span className="font-mono break-all">{path}</span>
              </li>
            );
          })}
        </ul>
      </details>
    </InlineNotice>
  );
}

function ManifestTable({ manifest }: { readonly manifest: Manifest }) {
  return (
    <table aria-label="Опись архива" className="w-full text-left text-sm">
      <caption className="mb-1 text-left text-xs text-faint">
        Архив от {manifest.created_at}, PostgreSQL {manifest.postgres_version}
      </caption>
      <thead className="text-xs text-faint">
        <tr>
          <th className="py-1 font-normal">Блок</th>
          <th className="py-1 font-normal">Таблиц</th>
          <th className="py-1 font-normal">Строк</th>
          <th className="py-1 font-normal">Файлов</th>
        </tr>
      </thead>
      <tbody>
        {manifest.blocks.map((block) => (
          <tr key={block.name} className="border-t border-line">
            <td className="py-1">{blockTitle(block.name)}</td>
            <td className="py-1">{block.tables}</td>
            <td className="py-1">{block.rows}</td>
            <td className="py-1">{block.files ?? "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ReportView({
  report,
  details,
}: {
  readonly report: ImportReport;
  readonly details: ReportDetails;
}) {
  const blocks = (
    <ul className="flex flex-col gap-3">
      {report.blocks.map((block) => (
        <BlockReportItem key={block.name} block={block} dryRun={report.dry_run} />
      ))}
    </ul>
  );
  return (
    <div aria-label="Отчёт импорта" role="region" className="flex flex-col gap-3">
      <p className="text-sm font-medium">{reportSummary(report)}</p>
      {report.restart.length ? (
        <InlineNotice tone="info" title="Нужен перезапуск">
          Добавлены ключи Credentials. Выполни <code>docker compose run --rm secrets-init</code> и{" "}
          <code>docker compose restart {report.restart.join(" ")}</code>.
        </InlineNotice>
      ) : null}
      {details === "open" ? (
        blocks
      ) : (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">Подробно по блокам</summary>
          <div className="mt-2">{blocks}</div>
        </details>
      )}
    </div>
  );
}

function sumOf<T>(items: ReadonlyArray<T>, count: (item: T) => number): number {
  return items.reduce((sum, item) => sum + count(item), 0);
}

/** Итог отчёта одной строкой: сколько записей и файлов добавит или добавил импорт */
function reportSummary(report: ImportReport): string {
  const tables = report.blocks.flatMap((block) => block.tables);
  const files = report.blocks.flatMap((block) => block.files ?? []);
  const added = `записей ${sumOf(tables, (t) => t.inserted)}, файлов ${sumOf(files, (f) => f.copied)}`;
  const updated = `записей ${sumOf(tables, (t) => t.updated)}, файлов ${sumOf(files, (f) => f.replaced)}`;
  const kept = sumOf(tables, (t) => t.kept);
  const conflicts = sumOf(files, (f) => f.conflicts.length);
  const rest =
    kept || conflicts
      ? `Отличаются от архива и ${report.dry_run ? "останутся" : "остались"} как на стенде: записей ${kept}, файлов ${conflicts}`
      : "Остальное уже есть на стенде";
  return report.dry_run
    ? `Проверка без изменений: импорт добавит ${added}, обновит ${updated}. ${rest}`
    : `Импорт закончен: добавлено ${added}, обновлено ${updated}. ${rest}`;
}

interface BlockReportItemProps {
  readonly block: BlockReport;
  readonly dryRun: boolean;
}

function BlockReportItem({ block, dryRun }: BlockReportItemProps) {
  const status = (dryRun ? DRY_RUN_STATUS_VIEWS : BLOCK_STATUS_VIEWS)[block.status];
  const added = dryRun ? "добавится" : "добавлено";
  return (
    <li className="flex flex-col gap-1 rounded-lg border border-line p-3 text-sm">
      <div className="flex items-baseline gap-2">
        <span className="font-medium">{blockTitle(block.name)}</span>
        <span className={cn("text-xs", status.tone)}>{status.label}</span>
      </div>
      {block.reasons.map((reason) => (
        <p key={reason} className="text-danger">
          {reason}
        </p>
      ))}
      {block.warnings.map((warning) => (
        <p key={warning} className="text-warning">
          {warning}
        </p>
      ))}
      {block.tables.map((table) => (
        <p key={table.name} className="text-muted">
          <span className="font-mono text-xs">{table.name}</span>: {added} {table.inserted} из{" "}
          {table.offered}
          {table.updated ? `, ${dryRun ? "обновится" : "обновлено"} ${table.updated}` : ""}
          {table.skipped
            ? `, пропущено ${table.skipped}: уже есть на стенде или не к чему привязать`
            : ""}
          {table.matched ? `, совпали с записями стенда ${table.matched}` : ""}
          {table.kept ? (
            <span className="text-warning">, отличаются и не перенесены {table.kept}</span>
          ) : null}
          {table.ambiguous ? `, совпали сразу с несколькими и не связаны ${table.ambiguous}` : ""}
        </p>
      ))}
      {block.files ? (
        <p className="text-muted">
          Файлы: {added} {block.files.copied}
          {block.files.replaced ? `, заменено ${block.files.replaced}` : ""}, уже были{" "}
          {block.files.identical}
          {block.files.conflicts.length
            ? `, оставлены файлы стенда вместо других из архива: ${block.files.conflicts.length}`
            : ""}
        </p>
      ) : null}
    </li>
  );
}
