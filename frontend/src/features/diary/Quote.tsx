import { Quote as QuoteIcon } from "lucide-react";

import { cn } from "@/lib/cn";

import type { QuoteParts } from "./templates";

/** Цитата крупным курсивом с подписью автора и источника */
export function Quote({
  quote,
  className,
}: {
  readonly quote: QuoteParts;
  readonly className?: string;
}) {
  return (
    <figure
      className={cn(
        "relative rounded-lg bg-gradient-to-br from-quote/15 to-section-diary-deep/10 px-5 py-4",
        className,
      )}
    >
      <QuoteIcon aria-hidden className="absolute top-3 left-3 size-5 text-quote/40" />
      <blockquote className="pl-6 font-serif text-lg leading-relaxed whitespace-pre-wrap italic">
        {quote.text}
      </blockquote>
      {quote.signature ? (
        <figcaption className="mt-2 text-right text-sm text-muted">— {quote.signature}</figcaption>
      ) : null}
    </figure>
  );
}
