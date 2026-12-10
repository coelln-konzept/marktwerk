"use client";

import { Check, LoaderCircle, Minus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { MarketMarker } from "@/components/ui/market-marker";
import { cn } from "@/lib/utils";

export type YearLegendItem = {
  key: string;
  /** "Altstadt", or "Einzeltermine". */
  name: string;
  code: string | null;
  color: string | null;
  typeKey: string | null;
  /** "7 Termine" */
  countLabel: string;
  /** Accessible name: "Altstadt (ALT), 7 Termine". */
  label: string;
  /** Switched off: its dots are hidden. */
  hidden: boolean;
  /** The Jahr view with this market switched the other way. */
  href: string;
};

/** The look of a checkbox (on, off or mixed) for a toggle button; the button carries the state for AT. */
function CheckMark({ state }: { state: "on" | "off" | "mixed" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border print:hidden",
        state === "off"
          ? "border-input bg-card"
          : "border-primary bg-primary text-primary-foreground",
      )}
    >
      {state === "on" && <Check className="size-3" strokeWidth={3} />}
      {state === "mixed" && <Minus className="size-3" strokeWidth={3} />}
    </span>
  );
}

/**
 * Legend of the Jahresübersicht (Fahrplan R22): every market with its colour, Kürzel, name and number of
 * dates, like the legend on the wall calendar. It reads as a checklist in alphabetical order down the columns
 * (like a printed index); each line is a toggle button (pressed = shown) that hides or shows the market's dots,
 * and "Alle Märkte" switches all of them on or off at once. The choice is a URL (`?ohne=`), so it survives the
 * year switch and can be shared or printed. Switched-off markets are not printed.
 */
export function YearLegend({
  title,
  items,
  hint,
  visibleLabel,
  allLabel,
  showAllHref,
  hideAllHref,
}: {
  title: string;
  items: YearLegendItem[];
  /** "Klick blendet einen Markt aus oder ein" */
  hint: string;
  /** "21 von 24 sichtbar" */
  visibleLabel: string;
  /** "Alle Märkte" */
  allLabel: string;
  /** The Jahr view with every market shown. */
  showAllHref: string;
  /** The Jahr view with every market switched off. */
  hideAllHref: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const go = (href: string) =>
    startTransition(() => router.replace(href as never, { scroll: false }));

  const hiddenCount = items.filter((item) => item.hidden).length;
  const allState = hiddenCount === 0 ? "on" : hiddenCount === items.length ? "off" : "mixed";

  return (
    <section
      aria-labelledby="jahr-legend-title"
      aria-busy={pending || undefined}
      className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-card print:gap-[1mm] print:rounded-none print:border-0 print:border-t print:p-0 print:pt-[1.5mm] print:shadow-none"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b pb-2 print:border-0 print:pb-0">
        <h3 id="jahr-legend-title" className="m-0 font-semibold text-[15px] print:text-[8pt]">
          {title}
        </h3>
        <span className="tabular text-muted-foreground text-tiny print:hidden">{visibleLabel}</span>
        <span className="text-muted-foreground text-tiny print:hidden">{hint}</span>
        {pending && (
          <LoaderCircle
            aria-hidden
            className="size-4 text-muted-foreground motion-safe:animate-spin"
          />
        )}
        {items.length > 0 && (
          <button
            type="button"
            aria-pressed={allState === "mixed" ? "mixed" : allState === "on"}
            onClick={() => go(allState === "on" ? hideAllHref : showAllHref)}
            className="ml-auto inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-lg px-2 font-medium text-small hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring print:hidden"
          >
            <CheckMark state={allState} />
            {allLabel}
          </button>
        )}
      </div>
      <ul className="m-0 list-none columns-[17rem] gap-x-6 p-0 print:columns-4 print:gap-x-[4mm] print:text-[6.5pt] print:leading-none">
        {items.map((item) => (
          <li key={item.key} className={cn("break-inside-avoid", item.hidden && "print:hidden")}>
            <button
              type="button"
              aria-pressed={!item.hidden}
              aria-label={item.label}
              onClick={() => go(item.href)}
              className="flex min-h-8 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-small hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring print:min-h-0 print:gap-[1mm] print:px-0 print:py-[0.4mm] print:text-[6.5pt] print:leading-none"
            >
              <CheckMark state={item.hidden ? "off" : "on"} />
              <MarketMarker
                color={item.color}
                typeKey={item.typeKey}
                shape="dot"
                className={cn("size-2.5 shrink-0 print:size-[2mm]", item.hidden && "opacity-40")}
              />
              <span className="w-9 shrink-0 font-semibold text-[11px] tracking-wide print:w-auto print:text-[6.5pt]">
                {item.code}
              </span>
              <span
                title={item.name}
                className={cn(
                  "min-w-0 flex-1 truncate",
                  item.hidden && "text-muted-foreground line-through",
                )}
              >
                {item.name}
              </span>
              <span className="tabular shrink-0 text-muted-foreground text-tiny print:text-[6pt]">
                {item.countLabel}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
