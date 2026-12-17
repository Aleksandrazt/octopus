import { Download } from "lucide-react";

import { InlineNotice } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";

import { fileUrl, type BlockReport, type ImportReport, type Job, type Manifest } from "./api";
import { BLOCK_STATUS_VIEWS, blockTitle, describeChange, DRY_RUN_STATUS_VIEWS } from "./labels";

/** Как показывать подробности отчёта по блокам: сразу или под «Подробно по блокам» */
export type ReportDetails = "open" | "collapsed";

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
        <p className="text-sm text-emerald-300">Архив цел, пароль подходит</p>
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
      className="inline-flex items-center gap-1 text-sky-300 hover:underline"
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

/** Итог отчёта одной строкой: сколько записей и файлов добавит или добавил импорт */
function reportSummary(report: ImportReport): string {
  const rows = report.blocks
    .flatMap((block) => block.tables)
    .reduce((sum, t) => sum + t.inserted, 0);
  const files = report.blocks.reduce((sum, block) => sum + (block.files?.copied ?? 0), 0);
  const counts = `записей ${rows}, файлов ${files}`;
  return report.dry_run
    ? `Проверка без изменений: импорт добавит ${counts}. Остальное уже есть на стенде`
    : `Импорт закончен: добавлено ${counts}. Записи и файлы стенда не изменены`;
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
        <p key={reason} className="text-red-300">
          {reason}
        </p>
      ))}
      {block.warnings.map((warning) => (
        <p key={warning} className="text-amber-300">
          {warning}
        </p>
      ))}
      {block.tables.map((table) => (
        <p key={table.name} className="text-muted">
          <span className="font-mono text-xs">{table.name}</span>: {added} {table.inserted} из{" "}
          {table.offered}
          {table.skipped
            ? `, пропущено ${table.skipped}: уже есть на стенде или не к чему привязать`
            : ""}
          {table.matched ? `, совпали с записями стенда ${table.matched}` : ""}
          {table.ambiguous ? `, совпали сразу с несколькими и не связаны ${table.ambiguous}` : ""}
        </p>
      ))}
      {block.files ? (
        <p className="text-muted">
          Файлы: {added} {block.files.copied}, уже были {block.files.identical}
          {block.files.conflicts.length
            ? `, оставлены файлы стенда вместо других из архива: ${block.files.conflicts.length}`
            : ""}
        </p>
      ) : null}
    </li>
  );
}
