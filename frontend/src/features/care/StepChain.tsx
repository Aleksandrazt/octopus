import { Fragment } from "react";

import type { SkinStep } from "./api";

/** Шаги ухода через стрелку, как в расписании: особое средство дня выделено */
export function StepChain({ steps }: { readonly steps: ReadonlyArray<SkinStep> }) {
  if (!steps.length) {
    return <span className="text-faint">шагов нет</span>;
  }
  return (
    <span className="leading-relaxed">
      {steps.map((step, index) => (
        <Fragment key={step.id}>
          {index ? <span className="text-faint"> → </span> : null}
          {step.accent ? (
            <strong className="font-semibold text-section-care">{step.title}</strong>
          ) : (
            <span>{step.title}</span>
          )}
        </Fragment>
      ))}
    </span>
  );
}
