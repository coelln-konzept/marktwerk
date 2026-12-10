"use client";

import { ChevronRight } from "lucide-react";
import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * A form section that folds shut. Closed, its header shows a one-line `summary` of what is inside, so
 * nothing disappears without a trace. The body stays in the DOM while closed (`hidden`), so the form
 * keeps its fields; open it before focusing one of them. Controlled: the parent owns `open`.
 */
export function CollapsiblePanel({
  title,
  titleId,
  summary,
  open,
  onOpenChange,
  children,
}: {
  title: React.ReactNode;
  titleId?: string;
  summary?: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const generated = useId();
  const headingId = titleId ?? `collapsible-${generated}`;
  const bodyId = `${headingId}-body`;
  const labelId = `${headingId}-label`;

  return (
    <section aria-labelledby={labelId} className="min-w-0 rounded-xl border bg-card">
      {/* Named by the title alone: the summary is extra detail on the button, not part of the heading. */}
      <h2 id={headingId} aria-labelledby={labelId} className="m-0 font-semibold text-[15px]">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => onOpenChange(!open)}
          className={cn(
            "flex min-h-11 w-full items-center gap-2.5 rounded-xl px-4 py-2 text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2",
            open && "rounded-b-none",
          )}
        >
          <ChevronRight
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
            aria-hidden
          />
          <span id={labelId} className="shrink-0">
            {title}
          </span>
          {!open && summary && (
            <span className="min-w-0 flex-1 truncate font-normal text-muted-foreground text-small">
              {summary}
            </span>
          )}
        </button>
      </h2>
      <div id={bodyId} hidden={!open} className="border-t">
        {children}
      </div>
    </section>
  );
}
