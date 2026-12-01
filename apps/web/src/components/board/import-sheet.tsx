"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { ChevronRight, CircleAlert, Download, Ellipsis, ListChecks, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  importTasksAction,
  previewImportAction,
  undoImportAction,
} from "@/app/(app)/veranstaltungen/[id]/import-actions";
import { useShell } from "@/components/shell/shell-context";
import { dateOfInstant } from "@/components/templates/labels";
import { Button } from "@/components/ui/button";
import { RecordPicker } from "@/components/ui/record-picker";
import { StatusBadge } from "@/components/ui/status-badge";
import { callAction, NETWORK_ERROR, SERVER_ERROR } from "@/lib/call-action";
import { formatDateRangeYear, formatDateShortYear } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ImportPreview, ImportSource, ImportSources } from "@/server/services/task-import";

const item =
  "flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-small outline-hidden data-[highlighted]:bg-hover";

/** The task list's "…" menu on a date (spec B2): "Aufgaben importieren…" opens the sheet (`?importieren=1`). */
export function TaskListMenu({ importHref }: { importHref: string }) {
  const t = useTranslations("board.import");
  const router = useRouter();
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={t("menu")}
        className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-input bg-card text-foreground-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring data-[popup-open]:bg-hover"
      >
        <Ellipsis aria-hidden className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
          <Menu.Popup className="flex min-w-[220px] flex-col rounded-[10px] border bg-popover p-1 text-popover-foreground shadow-pop outline-hidden">
            <Menu.Item
              className={item}
              onClick={() => router.push(importHref as never, { scroll: false })}
            >
              <Download aria-hidden className="size-4 text-muted-foreground" />
              {t("open")}
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

type Kind = "master" | "type" | "market" | "event";

/**
 * "Aufgaben importieren…" (spec B2, UX concept §4: side sheet with steps). 1 Quelle: Grundvorlage, a Typvorlage, a
 * market's template or another date (searchable pickers). 2 Aufgaben: tick boxes, "Alle auswählen" as a button;
 * what this date has already (same stable key) shows "schon vorhanden" and can't be ticked. 3 Vorschau: the due
 * dates on this date, "n sofort fällig" for those already past. "Importieren" writes; the toast offers undo.
 */
export function ImportSheet({
  eventId,
  sources,
  today,
  closeHref,
}: {
  eventId: string;
  sources: ImportSources;
  today: string;
  closeHref: string;
}) {
  const t = useTranslations("board.import");
  const locale = useLocale();
  const router = useRouter();
  const { showToast, showError } = useShell();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [kind, setKind] = useState<Kind | null>(sources.master ? "master" : null);
  const [picked, setPicked] = useState<Record<Exclude<Kind, "master">, string | null>>({
    type: null,
    market: null,
    event: null,
  });
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    stepHeading.current?.focus();
  }, [step]);

  const close = () => router.replace(closeHref as never, { scroll: false });
  const errorText = (code: string) =>
    code === NETWORK_ERROR || code === SERVER_ERROR
      ? t(`errors.${code}` as never)
      : t.has(`errors.${code}` as never)
        ? t(`errors.${code}` as never)
        : t("errors.generic");

  const source: ImportSource | null =
    kind === "master" && sources.master
      ? { kind: "template", templateId: sources.master.templateId }
      : kind === "type" && picked.type
        ? { kind: "template", templateId: picked.type }
        : kind === "market" && picked.market
          ? { kind: "template", templateId: picked.market }
          : kind === "event" && picked.event
            ? { kind: "event", eventId: picked.event }
            : null;

  const dueOn = (dueAt: number | null) => (dueAt === null ? null : dateOfInstant(new Date(dueAt)));
  const dueText = (dueAt: number | null) => {
    const due = dueOn(dueAt);
    return due === null
      ? t("noDue")
      : t("dueOn", { date: formatDateShortYear(due, locale, today) });
  };
  const isLate = (dueAt: number | null) => {
    const due = dueOn(dueAt);
    return due !== null && due < today;
  };

  const rows = preview?.rows ?? [];
  const importable = rows.filter((r) => !r.present);
  const chosen = rows.filter((r) => selected.has(r.key) && !r.present);
  const count = (r: (typeof rows)[number]) => 1 + r.children.length;
  const total = chosen.reduce((n, r) => n + count(r), 0);
  const late = chosen.reduce(
    (n, r) => n + (isLate(r.dueAt) ? 1 : 0) + r.children.filter((c) => isLate(c.dueAt)).length,
    0,
  );

  function loadPreview() {
    if (!source) return;
    setError(null);
    startTransition(async () => {
      const result = await callAction(() => previewImportAction(eventId, source));
      if (!result.ok) {
        setError(errorText(result.error));
        return;
      }
      setPreview(result.data);
      setSelected(new Set());
      setStep(2);
    });
  }

  function runImport() {
    if (!preview || chosen.length === 0) return;
    setError(null);
    startTransition(async () => {
      const result = await callAction(() =>
        importTasksAction(
          eventId,
          preview.source,
          chosen.map((r) => r.key),
        ),
      );
      if (!result.ok) {
        // Something changed meanwhile (another tab imported the same task): back to the list, refreshed.
        if (result.error === "already_present" || result.error === "invalid_selection") {
          const again = await callAction(() => previewImportAction(eventId, preview.source));
          if (again.ok) setPreview(again.data);
          setStep(2);
        }
        setError(errorText(result.error));
        return;
      }
      const { created, auditId } = result.data;
      close();
      showToast({
        message: t("done", { count: created, source: preview.sourceName }),
        actionLabel: t("undo"),
        onAction: async () => {
          const undone = await callAction(() => undoImportAction(auditId));
          if (undone.ok && undone.data > 0)
            showToast({ message: t("undone", { count: undone.data }) });
          else if (undone.ok) showError(t("undoNothing"));
          else showError(errorText(undone.error));
        },
      });
    });
  }

  const pickerFor = (k: Exclude<Kind, "master">) => {
    const options =
      k === "type"
        ? sources.typeTemplates.map((s) => ({
            id: s.templateId,
            label: locale === "en" ? s.typeNameEn : s.typeNameDe,
            hint: s.name,
          }))
        : k === "market"
          ? sources.markets.map((s) => ({
              id: s.templateId,
              label: s.marketName,
              hint: s.templateName,
            }))
          : sources.events.map((e) => ({
              id: e.id,
              label: e.name,
              hint: formatDateRangeYear(e.startsOn, e.endsOn, locale, today),
            }));
    return (
      <RecordPicker
        id={`import-${k}`}
        options={options}
        value={picked[k]}
        onChange={(id) => setPicked((current) => ({ ...current, [k]: id }))}
        placeholder={t(`placeholder.${k}`)}
      />
    );
  };

  const kinds: { kind: Kind; available: boolean }[] = [
    { kind: "master", available: sources.master !== null },
    { kind: "type", available: sources.typeTemplates.length > 0 },
    { kind: "market", available: sources.markets.length > 0 },
    { kind: "event", available: sources.events.length > 0 },
  ];

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !pending && close()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim" />
        <Dialog.Popup className="fixed inset-y-0 right-0 z-40 flex w-[min(640px,100%)] flex-col border-l bg-card shadow-overlay outline-hidden">
          <header className="flex flex-col gap-3 border-border-subtle border-b px-5 pt-4 pb-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Dialog.Title className="font-semibold text-lg">{t("title")}</Dialog.Title>
                <Dialog.Description className="mt-0.5 text-muted-foreground text-small">
                  {preview && step > 1
                    ? t("subtitleSource", { source: preview.sourceName })
                    : t("subtitle")}
                </Dialog.Description>
              </div>
              <Dialog.Close
                aria-label={t("close")}
                className="grid size-8 cursor-pointer place-items-center rounded-lg hover:bg-hover"
              >
                <X aria-hidden className="size-4" />
              </Dialog.Close>
            </div>
            <ol className="flex flex-wrap items-center gap-2" aria-label={t("steps")}>
              {([1, 2, 3] as const).map((n) => (
                <li key={n} className="flex items-center gap-2">
                  <span
                    aria-current={step === n ? "step" : undefined}
                    className={cn(
                      "grid size-6 place-items-center rounded-full font-semibold text-tiny",
                      n < step
                        ? "bg-status-ok-dot text-on-ok"
                        : n === step
                          ? "bg-primary text-primary-foreground"
                          : "bg-status-neutral-bg text-foreground-2",
                    )}
                  >
                    {n}
                  </span>
                  <span
                    className={cn(
                      "font-medium",
                      n === step ? "text-foreground" : "text-foreground-2",
                    )}
                  >
                    {t(`step${n}`)}
                  </span>
                  {n < 3 && <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />}
                </li>
              ))}
            </ol>
          </header>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
            <h3 ref={stepHeading} tabIndex={-1} className="sr-only">
              {t(`step${step}`)}
            </h3>
            {error && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg bg-status-critical-bg px-3 py-2 text-small text-status-critical"
              >
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {error}
              </p>
            )}

            {step === 1 && (
              <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
                <legend className="mb-2 p-0 font-medium">{t("sourceLabel")}</legend>
                {kinds.map(({ kind: k, available }) => (
                  <div key={k} className="flex flex-col gap-2">
                    <label
                      className={cn(
                        "flex min-h-8 cursor-pointer items-center gap-2",
                        !available && "cursor-default text-muted-foreground",
                      )}
                    >
                      <input
                        type="radio"
                        name="import-source"
                        className="size-4 accent-(--primary)"
                        checked={kind === k}
                        disabled={!available}
                        onChange={() => setKind(k)}
                      />
                      <span>
                        {t(`kind.${k}`)}
                        {!available && <span className="text-small"> · {t("none")}</span>}
                      </span>
                    </label>
                    {kind === k && k !== "master" && <div className="pl-6">{pickerFor(k)}</div>}
                  </div>
                ))}
                <p className="m-0 text-muted-foreground text-small">{t("sourceHint")}</p>
              </fieldset>
            )}

            {step === 2 && preview && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-col">
                    <strong>{t("selected", { count: chosen.length })}</strong>
                    <span className="text-muted-foreground text-tiny">
                      {t("listCount", {
                        total: rows.length,
                        present: rows.length - importable.length,
                      })}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={importable.length === 0}
                      onClick={() => setSelected(new Set(importable.map((r) => r.key)))}
                    >
                      {t("selectAll")}
                    </Button>
                    <Button
                      size="sm"
                      disabled={chosen.length === 0}
                      onClick={() => setSelected(new Set())}
                    >
                      {t("clear")}
                    </Button>
                  </span>
                </div>
                {rows.length === 0 ? (
                  <p className="py-6 text-center text-muted-foreground">{t("empty")}</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {rows.map((r) => (
                      <li key={r.key}>
                        <label
                          className={cn(
                            "flex items-start gap-3 rounded-lg border px-3 py-2",
                            r.present
                              ? "cursor-default bg-muted/40"
                              : "cursor-pointer hover:bg-hover",
                            selected.has(r.key) && !r.present && "border-primary bg-selected",
                          )}
                        >
                          <input
                            type="checkbox"
                            className="mt-1 size-4 accent-(--primary)"
                            checked={selected.has(r.key) && !r.present}
                            disabled={r.present}
                            onChange={() =>
                              setSelected((current) => {
                                const next = new Set(current);
                                if (next.has(r.key)) next.delete(r.key);
                                else next.add(r.key);
                                return next;
                              })
                            }
                          />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span
                                className={cn("font-medium", r.present && "text-muted-foreground")}
                              >
                                {r.title}
                              </span>
                              {r.present && (
                                <StatusBadge tone="neutral" icon={ListChecks}>
                                  {t("present")}
                                </StatusBadge>
                              )}
                            </span>
                            <span className="tabular text-muted-foreground text-small">
                              {dueText(r.dueAt)}
                              {r.children.length > 0 &&
                                ` · ${t("subtasks", { count: r.children.length })}`}
                            </span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            {step === 3 && preview && (
              <>
                <p className="text-small">{t("previewIntro", { count: total })}</p>
                {late > 0 && (
                  <p className="flex items-start gap-2 rounded-lg bg-status-critical-bg px-3 py-2 text-small text-status-critical">
                    <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                    {t("overdue", { count: late })}
                  </p>
                )}
                <ul className="flex flex-col gap-2">
                  {chosen.map((r) => (
                    <li key={r.key} className="rounded-lg border px-3 py-2 text-small">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-medium">{r.title}</span>
                        <span className="tabular text-muted-foreground">{dueText(r.dueAt)}</span>
                        {isLate(r.dueAt) && (
                          <StatusBadge tone="critical" icon={CircleAlert}>
                            {t("dueNow")}
                          </StatusBadge>
                        )}
                      </span>
                      {r.children.length > 0 && (
                        <ul className="mt-1 ml-4 flex flex-col gap-0.5 text-muted-foreground">
                          {r.children.map((c, i) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: subtasks have no id before they exist
                            <li key={i}>
                              {c.title} · <span className="tabular">{dueText(c.dueAt)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="m-0 text-muted-foreground text-small">
                  {preview.source.kind === "template" ? t("rulesTemplate") : t("rulesEvent")}
                </p>
              </>
            )}
          </div>

          <footer className="flex items-center justify-between gap-2 border-border-subtle border-t px-5 py-3">
            <Button disabled={pending} onClick={close}>
              {t("cancel")}
            </Button>
            <span className="flex gap-2">
              {step > 1 && (
                <Button disabled={pending} onClick={() => setStep(step === 3 ? 2 : 1)}>
                  {t("back")}
                </Button>
              )}
              {step === 1 && (
                <Button
                  key="to-2"
                  variant="default"
                  disabled={!source || pending}
                  aria-busy={pending}
                  onClick={loadPreview}
                >
                  {t("next")}
                </Button>
              )}
              {step === 2 && (
                <Button
                  key="to-3"
                  variant="default"
                  disabled={chosen.length === 0}
                  onClick={() => {
                    setError(null);
                    setStep(3);
                  }}
                >
                  {t("toPreview")}
                </Button>
              )}
              {step === 3 && (
                <Button
                  key="run"
                  variant="default"
                  disabled={pending || chosen.length === 0}
                  aria-busy={pending}
                  onClick={runImport}
                >
                  {t("confirm", { count: total })}
                </Button>
              )}
            </span>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
