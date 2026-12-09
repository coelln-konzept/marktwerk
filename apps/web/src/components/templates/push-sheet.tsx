"use client";

import { Dialog } from "@base-ui/react/dialog";
import {
  CircleAlert,
  Clock,
  FilePen,
  Info,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { pushTemplateAction } from "@/app/(app)/vorlagen/ablauf/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
import { cn } from "@/lib/utils";
import type { PushPreview, PushTargetPlan } from "@/server/services/template-push";

/** Why a target cannot be picked; null = it can. */
function blockedBy(target: PushTargetPlan): "upToDate" | "draft" | "nothing" | null {
  if (target.upToDate) return "upToDate";
  if (target.hasDraft) return "draft";
  if (target.size === 0) return "nothing";
  return null;
}

/**
 * "An Märkte weitergeben…" (ADR 0025, UX concept §4: side sheet). The Grundvorlage or a Typvorlage hands its
 * published version down one level: the Typvorlagen and markets copied from the Grundvorlage, or the markets of a
 * Typvorlage. Deliberate by design: nothing is pre-selected; a ticked target shows its preview (new, changed,
 * "Im Markt geändert, bleibt") and every offered removal as its own unticked box. "auch auf kommende Termine
 * anwenden" (off) runs the date propagation for the picked markets afterwards. Pushing to a Typvorlage does not
 * reach its markets: that is a second push from the Typvorlage. Like "Auf Veranstaltungen anwenden", the list
 * can be searched and "Alle … wählen" ticks every pickable target that is shown (a deliberate click).
 */
export function PushSheet({ preview, closeHref }: { preview: PushPreview; closeHref: string }) {
  const t = useTranslations("taskTemplates.push");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const locale = useLocale();
  const { showToast } = useShell();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [removals, setRemovals] = useState<Map<string, Set<string>>>(() => new Map());
  const [applyToDates, setApplyToDates] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const close = () => router.replace(closeHref as never, { scroll: false });
  const chosen = preview.targets.filter((x) => selected.has(x.templateId) && !blockedBy(x));
  const chosenMarkets = chosen.filter((x) => x.level === "market").length;
  /** New tasks of the picked markets' upcoming dates that are created due today (UX-D17). */
  const dueNow = applyToDates ? chosen.reduce((n, x) => n + x.dueNowOnDates, 0) : 0;

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleRemoval(id: string, key: string) {
    setRemovals((current) => {
      const next = new Map(current);
      const keys = new Set(next.get(id));
      if (keys.has(key)) keys.delete(key);
      else keys.add(key);
      next.set(id, keys);
      return next;
    });
  }

  function push() {
    if (chosen.length === 0) return;
    setError(null);
    startTransition(async () => {
      const result = await callAction(() =>
        pushTemplateAction(
          preview.templateId,
          chosen.map((x) => ({
            templateId: x.templateId,
            removeKeys: [...(removals.get(x.templateId) ?? [])],
          })),
          applyToDates && chosenMarkets > 0,
        ),
      );
      if (!result.ok) {
        setError(
          result.error === NETWORK_ERROR
            ? tErrors("network")
            : t.has(`errors.${result.error}` as never)
              ? t(`errors.${result.error}` as never)
              : t("errors.generic"),
        );
        return;
      }
      close();
      const names =
        chosen.length <= 2
          ? chosen.map((x) => x.ownerName).join(", ")
          : t("doneNames", { first: chosen[0]?.ownerName ?? "", more: chosen.length - 1 });
      showToast({
        message: result.data.dates
          ? t("doneWithDates", { names, events: result.data.dates.events })
          : t("done", { names }),
      });
    });
  }

  const targetRow = (x: PushTargetPlan) => {
    const blocked = blockedBy(x);
    const isChosen = selected.has(x.templateId) && !blocked;
    const ticked = removals.get(x.templateId) ?? new Set<string>();
    return (
      <li key={x.templateId} className={cn("rounded-lg border", isChosen && "border-primary")}>
        <label
          className={cn(
            "flex items-start gap-3 px-3 py-2",
            blocked ? "cursor-default text-muted-foreground" : "cursor-pointer hover:bg-hover",
            isChosen && "bg-selected",
          )}
        >
          <input
            type="checkbox"
            className="mt-1 size-4 accent-(--primary)"
            checked={isChosen}
            disabled={blocked !== null || pending}
            onChange={() => toggle(x.templateId)}
          />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold">{x.ownerName}</span>
              <span className="text-muted-foreground text-small">
                {x.level === "market" ? t("levelMarket") : t("levelType")}
              </span>
            </span>
            <span className="text-muted-foreground text-tiny">
              {x.baseVersion === null
                ? t("baseUnknown", { version: x.targetVersion })
                : t("base", { base: x.baseVersion, version: x.targetVersion })}
            </span>
            {blocked === "upToDate" && <span className="text-small">{t("upToDate")}</span>}
            {blocked === "draft" && (
              <StatusBadge tone="warn" icon={FilePen} outline>
                {t("hasDraft")}
              </StatusBadge>
            )}
            {blocked === "nothing" && <span className="text-small">{t("nothing")}</span>}
            {!blocked && (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small">
                {x.add.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-status-ok">
                    <Plus aria-hidden className="size-3.5" />
                    {t("summary.add", { count: x.add.length })}
                  </span>
                )}
                {x.update.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-status-info">
                    <RefreshCw aria-hidden className="size-3.5" />
                    {t("summary.update", { count: x.update.length })}
                  </span>
                )}
                {x.remove.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-status-warn">
                    <Minus aria-hidden className="size-3.5" />
                    {t("summary.remove", { count: x.remove.length })}
                  </span>
                )}
                {x.conflict.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Lock aria-hidden className="size-3.5" />
                    {t("summary.keep", { count: x.conflict.length })}
                  </span>
                )}
                {applyToDates && x.dueNowOnDates > 0 && (
                  <span className="inline-flex items-center gap-1 text-status-warn">
                    <Clock aria-hidden className="size-3.5" />
                    {t("summary.dueNow", { count: x.dueNowOnDates })}
                  </span>
                )}
              </span>
            )}
          </span>
        </label>
        {isChosen && (
          <ul
            aria-label={t("previewOf", { name: x.ownerName })}
            className="flex flex-col gap-1 border-border-subtle border-t px-3 py-2 text-small"
          >
            {x.add.map((a) => (
              <li key={`a-${a.key}`} className="flex items-start gap-2">
                <Plus aria-hidden className="mt-0.5 size-3.5 shrink-0 text-status-ok" />
                <span>
                  <span className="sr-only">{t("summary.addLabel")}: </span>
                  {a.title}
                </span>
              </li>
            ))}
            {x.update.map((u) => (
              <li key={`u-${u.key}`} className="flex items-start gap-2">
                <RefreshCw aria-hidden className="mt-0.5 size-3.5 shrink-0 text-status-info" />
                <span>
                  <span className="sr-only">{t("summary.updateLabel")}: </span>
                  {u.title}{" "}
                  <span className="text-muted-foreground">
                    ({u.fields.map((f) => t(`fields.${f}` as never)).join(", ")})
                  </span>
                </span>
              </li>
            ))}
            {x.conflict.map((c) => (
              <li key={`c-${c.key}`} className="flex items-start gap-2 text-muted-foreground">
                <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  {c.title} ({t(`conflict.${c.reason}` as never)})
                </span>
              </li>
            ))}
            {x.remove.map((r) => (
              <li key={`r-${r.key}`}>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-(--primary)"
                    checked={ticked.has(r.key)}
                    disabled={pending}
                    onChange={() => toggleRemoval(x.templateId, r.key)}
                  />
                  <span>
                    {t("removeItem", { title: r.title })}
                    {r.parentKey === null && x.remove.some((c) => c.parentKey === r.key) && (
                      <span className="text-muted-foreground"> ({t("removeWithChildren")})</span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const needle = query.trim().toLocaleLowerCase(locale);
  const shown = preview.targets.filter(
    (x) =>
      needle === "" ||
      [x.ownerName, x.level === "market" ? t("levelMarket") : t("levelType")]
        .join(" ")
        .toLocaleLowerCase(locale)
        .includes(needle),
  );
  const selectable = shown.filter((x) => !blockedBy(x));
  const types = shown.filter((x) => x.level === "type_template");
  const markets = shown.filter((x) => x.level === "market");
  const anyMarkets = preview.targets.some((x) => x.level === "market");

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !pending && close()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim" />
        <Dialog.Popup className="fixed inset-y-0 right-0 z-40 flex w-[min(720px,100%)] flex-col border-l bg-card shadow-overlay outline-hidden">
          <header className="flex items-start justify-between gap-3 border-border-subtle border-b px-5 pt-4 pb-3">
            <div className="min-w-0">
              <Dialog.Title className="font-semibold text-lg">{t("title")}</Dialog.Title>
              <Dialog.Description className="mt-0.5 text-muted-foreground text-small">
                {t("subtitle", { name: preview.templateName, version: preview.version.version })}
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label={t("close")}
              className="grid size-8 cursor-pointer place-items-center rounded-lg hover:bg-hover"
            >
              <X aria-hidden className="size-4" />
            </Dialog.Close>
          </header>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
            {error && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg bg-status-critical-bg px-3 py-2 text-small text-status-critical"
              >
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {error}
              </p>
            )}
            <p className="rounded-lg bg-status-info-bg px-3 py-2 text-small text-status-info">
              {preview.level === "master" ? t("introMaster") : t("introType")}
            </p>
            {preview.version.changeNote && (
              <p className="text-small">
                <span className="font-semibold">{t("changeNote")}</span>{" "}
                {preview.version.changeNote}
              </p>
            )}
            {preview.targets.length === 0 ? (
              <p className="py-6 text-center text-muted-foreground">
                {preview.level === "master" ? t("emptyMaster") : t("emptyType")}
              </p>
            ) : (
              <>
                <div className="relative">
                  <Search
                    aria-hidden
                    className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
                  />
                  <Input
                    type="search"
                    value={query}
                    aria-label={t("search")}
                    placeholder={t("search")}
                    className="pl-9"
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-col">
                    <strong>{t("selected", { count: chosen.length })}</strong>
                    <span className="text-muted-foreground text-tiny">
                      {t("listCount", { shown: shown.length, total: preview.targets.length })}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={pending || selectable.length === 0}
                      onClick={() =>
                        setSelected(
                          (current) =>
                            new Set([...current, ...selectable.map((x) => x.templateId)]),
                        )
                      }
                    >
                      {t("selectAll", { count: selectable.length })}
                    </Button>
                    <Button
                      size="sm"
                      disabled={pending || chosen.length === 0}
                      onClick={() => setSelected(new Set())}
                    >
                      {t("clear")}
                    </Button>
                  </span>
                </div>
                {shown.length === 0 && (
                  <p className="py-6 text-center text-muted-foreground">{t("noMatch")}</p>
                )}
                {types.length > 0 && (
                  <section aria-label={t("typesHeading")} className="flex flex-col gap-2">
                    <h3 className="font-semibold text-small">{t("typesHeading")}</h3>
                    <ul className="flex flex-col gap-2">{types.map(targetRow)}</ul>
                  </section>
                )}
                {markets.length > 0 && (
                  <section aria-label={t("marketsHeading")} className="flex flex-col gap-2">
                    <h3 className="font-semibold text-small">{t("marketsHeading")}</h3>
                    <ul className="flex flex-col gap-2">{markets.map(targetRow)}</ul>
                  </section>
                )}
                <p className="flex items-start gap-2 text-muted-foreground text-small">
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {t("rules")}
                </p>
              </>
            )}
          </div>

          <footer className="flex flex-col gap-3 border-border-subtle border-t px-5 py-3">
            {anyMarkets && (
              <label className="flex cursor-pointer items-start gap-2 text-small">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-(--primary)"
                  checked={applyToDates}
                  disabled={pending}
                  onChange={(e) => setApplyToDates(e.target.checked)}
                />
                <span>
                  <span className="font-medium">{t("applyToDates")}</span>
                  <span className="block text-muted-foreground">{t("applyToDatesHint")}</span>
                </span>
              </label>
            )}
            {dueNow > 0 && (
              <p className="flex items-start gap-2 rounded-lg bg-status-warn-bg px-3 py-2 text-small text-status-warn">
                <Clock aria-hidden className="mt-0.5 size-4 shrink-0" />
                {t("dueNowTotal", { count: dueNow })}
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <Button disabled={pending} onClick={close}>
                {t("cancel")}
              </Button>
              <Button
                variant="default"
                aria-busy={pending}
                disabled={pending || chosen.length === 0}
                onClick={push}
              >
                {t("confirm", { count: chosen.length })}
              </Button>
            </div>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
