"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export type HistoryCategory = "event" | "task" | "document";

export type SerializedHistoryRow = {
  id: string;
  atIso: string;
  when: string;
  who: string;
  text: string;
  reason?: string;
  category: HistoryCategory;
  restoreNode?: React.ReactNode;
};

/**
 * Client-side search & category filter over the event's history entries (translations & timestamps
 * remain rendered on the server).
 */
export function HistoryList({ rows }: { rows: SerializedHistoryRow[] }) {
  const t = useTranslations("eventDetail.history");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"all" | HistoryCategory>("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (category !== "all" && r.category !== category) return false;
      if (!q) return true;
      return (
        r.text.toLowerCase().includes(q) ||
        r.who.toLowerCase().includes(q) ||
        (r.reason ? r.reason.toLowerCase().includes(q) : false)
      );
    });
  }, [rows, query, category]);

  const counts = useMemo(() => {
    let eventCount = 0;
    let taskCount = 0;
    let docCount = 0;
    for (const r of rows) {
      if (r.category === "event") eventCount += 1;
      else if (r.category === "task") taskCount += 1;
      else docCount += 1;
    }
    return { all: rows.length, event: eventCount, task: taskCount, document: docCount };
  }, [rows]);

  const filters: { key: "all" | HistoryCategory; label: string; count: number }[] = [
    { key: "all", label: t("filterAll"), count: counts.all },
    { key: "event", label: t("filterEvent"), count: counts.event },
    { key: "task", label: t("filterTasks"), count: counts.task },
    { key: "document", label: t("filterDocuments"), count: counts.document },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-border-subtle border-b px-4 py-3">
        <div className="relative min-w-52 flex-1 max-w-xs">
          <Search
            aria-hidden
            className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("searchPlaceholder")}
            aria-label={t("searchPlaceholder")}
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={category === f.key}
              onClick={() => setCategory(f.key)}
              className={cn(
                "inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full border border-input bg-card px-2.5 text-small font-medium hover:bg-hover",
                category === f.key && "border-primary bg-selected text-foreground",
              )}
            >
              <span>{f.label}</span>
              <span className="tabular text-tiny text-muted-foreground">{f.count}</span>
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="px-4 py-6 text-center text-muted-foreground text-small">{t("noMatches")}</p>
      ) : (
        <>
          <ul aria-label={t("caption")} className="m-0 flex list-none flex-col p-0 sm:hidden">
            {filtered.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-col gap-0.5 border-border-subtle border-b px-4 py-2.5 last:border-b-0"
              >
                <span className="text-foreground-2 text-small">
                  <time dateTime={entry.atIso} className="tabular">
                    {entry.when}
                  </time>
                  {" · "}
                  {entry.who}
                </span>
                <span className="font-medium">{entry.text}</span>
                {entry.reason && (
                  <span className="text-muted-foreground text-small">{entry.reason}</span>
                )}
                {entry.restoreNode && <span className="mt-1">{entry.restoreNode}</span>}
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <Table>
              <caption className="sr-only">{t("caption")}</caption>
              <THead>
                <TR className="hover:bg-transparent">
                  <TH>{t("when")}</TH>
                  <TH>{t("who")}</TH>
                  <TH>{t("what")}</TH>
                </TR>
              </THead>
              <tbody>
                {filtered.map((entry) => (
                  <TR key={entry.id}>
                    <TD className="tabular whitespace-nowrap text-foreground-2">
                      <time dateTime={entry.atIso}>{entry.when}</time>
                    </TD>
                    <TD className="whitespace-nowrap">{entry.who}</TD>
                    <TD>
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <span>
                          <span className="font-medium">{entry.text}</span>
                          {entry.reason && (
                            <span className="block text-muted-foreground text-small">
                              {entry.reason}
                            </span>
                          )}
                        </span>
                        {entry.restoreNode}
                      </div>
                    </TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          </div>
        </>
      )}
    </>
  );
}
