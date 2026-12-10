"use client";

import { ChevronRight } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Permit list row that folds open in place: key facts and the status steps without opening the
 * drawer. The chevron (or a click on the row's empty space) toggles it; links and buttons inside
 * the row keep their own behaviour (the title still opens the drawer).
 */
export function ExpandablePermitRow({
  summary,
  details,
  selected,
  expandLabel,
  collapseLabel,
  pinHref,
}: {
  summary: React.ReactNode;
  details: React.ReactNode;
  selected?: boolean;
  expandLabel: string;
  collapseLabel: string;
  /**
   * URL that names the row's market (`?markt=…`). Written into the address on first open when the
   * market is only the default choice, so a status change that re-sorts the rail keeps it in view.
   */
  pinHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const router = useRouter();
  const searchParams = useSearchParams();

  function toggle() {
    setOpen((v) => !v);
    if (!open && pinHref && !searchParams.has("markt")) {
      router.replace(pinHref as never, { scroll: false });
    }
  }

  return (
    <li className={cn(selected && "bg-accent-soft/60", open && "bg-surface-2/40")}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: pointer shortcut only; the chevron button is the keyboard path */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: see above */}
      <div
        className="flex cursor-pointer items-center gap-x-2 py-2.5 pr-4 pl-2 transition-colors hover:bg-hover"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a, button")) return;
          toggle();
        }}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          aria-label={open ? collapseLabel : expandLabel}
          title={open ? collapseLabel : expandLabel}
          onClick={toggle}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronRight
            className={cn("size-4 transition-transform", open && "rotate-90")}
            aria-hidden
          />
        </button>
        {summary}
      </div>
      {open && (
        <div id={detailsId} className="border-t border-dashed px-4 pt-3 pb-4 pl-11">
          {details}
        </div>
      )}
    </li>
  );
}
