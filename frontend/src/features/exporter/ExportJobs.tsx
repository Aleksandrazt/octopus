import { CardSection } from "@/components/ui";
import { cn } from "@/lib/cn";

import { isActive, type Job } from "./api";
import { JobResult } from "./JobResult";
import { JOB_STATUS_VIEWS } from "./labels";
import { dateTimeFormat } from "./labels";

/** Последнее задание с итогом и короткая история предыдущих */
export function Jobs({ jobs }: { readonly jobs: ReadonlyArray<Job> }) {
  const [latest, ...earlier] = jobs;
  if (!latest) {
    return null;
  }
  return (
    <CardSection title="Задания">
      <JobItem job={latest} open />
      {earlier.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">
            Предыдущие задания: {earlier.length}
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {earlier.map((job) => (
              <li key={job.id}>
                <JobItem job={job} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </CardSection>
  );
}

function JobItem({ job, open = false }: { readonly job: Job; readonly open?: boolean }) {
  const status = JOB_STATUS_VIEWS[job.status];
  const header = (
    <span className="flex flex-wrap items-baseline gap-2">
      <span className="font-medium">{job.title}</span>
      <span className={cn("text-xs", status.tone)}>{status.label}</span>
      <span className="ml-auto text-xs text-faint">{dateTimeFormat.format(job.createdAt)}</span>
    </span>
  );
  if (isActive(job)) {
    return (
      <div role="status" className="flex flex-col gap-1 text-sm">
        {header}
        <p className="text-muted">
          Можно уйти со страницы: задание продолжится, итог появится здесь.
        </p>
      </div>
    );
  }
  return open ? (
    <div className="flex flex-col gap-3 text-sm">
      {header}
      <JobResult job={job} details="collapsed" />
    </div>
  ) : (
    <details className="rounded-md border border-line px-3 py-2">
      <summary className="cursor-pointer">{header}</summary>
      <div className="mt-2">
        <JobResult job={job} details="collapsed" />
      </div>
    </details>
  );
}
