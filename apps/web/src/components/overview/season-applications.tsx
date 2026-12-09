import { FileClock } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DatesChangedBadge, PermitStateBadge } from "@/components/permits/permit-state-badge";
import { DueBadge } from "@/components/ui/due-badge";
import { rowFocus } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { OverviewPermitItem } from "@/server/queries/permits";

/**
 * Actionable permits & seasonal bookings shown on the Übersicht (ADR 0026):
 * 1. Date changes after applying ("Termine geändert")
 * 2. Overdue / due-soon open applications
 * 3. Overdue authority answers
 */
export async function SeasonApplicationsGroup({
  items,
  today,
}: {
  items: OverviewPermitItem[];
  today: string;
}) {
  if (items.length === 0) return null;
  const t = await getTranslations("logbook");

  return (
    <div className="border-border-subtle border-b last:border-b-0">
      <div className="flex items-center gap-2 bg-surface-2/60 px-4 py-1.5 font-semibold text-foreground-2 text-tiny">
        <FileClock aria-hidden className="size-3.5 text-muted-foreground" />
        <span>{t("actionableCount", { count: items.length })}</span>
      </div>
      <ul className="m-0 list-none divide-y p-0">
        {items.slice(0, 8).map((p) => {
          const href = `/genehmigungen?genehmigung=${p.id}`;
          return (
            <li
              key={p.id}
              data-row
              data-href={href}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: rows are focusable for J/K/Enter/Space (KeyboardRows)
              tabIndex={0}
              className={cn(
                "flex cursor-pointer flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 hover:bg-hover",
                rowFocus,
              )}
            >
              <span className="min-w-0 flex-1 break-words">
                <Link href={href as never} className="font-medium hover:underline">
                  {p.title}
                </Link>
                {p.contextLabel && (
                  <span className="text-muted-foreground text-small"> · {p.contextLabel}</span>
                )}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {p.datesChangedAt && <DatesChangedBadge />}
                <PermitStateBadge status={p.status} category={p.category} />
                {p.status === "open" && p.applyBy && (
                  <DueBadge dueOn={p.applyBy} today={today} withDate />
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {items.length > 8 && (
        <div className="border-border-subtle border-t bg-surface-2/40 px-4 py-2 text-small">
          <Link
            href={"/genehmigungen?fokus=actionable" as never}
            className="font-medium text-accent-soft-foreground hover:underline"
          >
            + {items.length - 8} weitere →
          </Link>
        </div>
      )}
    </div>
  );
}
