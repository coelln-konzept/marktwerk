"use client";

import type { PermitCategory, PermitScope } from "@marktwerk/core";
import { Plus } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { createPermitAction } from "@/app/(app)/genehmigungen/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { callAction } from "@/lib/call-action";
import { formatDateShortYear } from "@/lib/format";
import { usePermitErrorText } from "./use-permit-error";

export function NewPermitDialog({
  markets,
  contacts,
  events = [],
  defaultSeason,
  defaultPresetId,
  forEvent,
  defaultScope = "market_season",
  label,
}: {
  markets: { id: string; name: string }[];
  contacts: { id: string; name: string }[];
  events?: { id: string; name: string; startsOn: string; presetId: string | null }[];
  defaultSeason: number;
  defaultPresetId?: string;
  /** When opened on a Termin page: locks to `event` scope for that Termin. */
  forEvent?: { id: string; name: string };
  defaultScope?: PermitScope;
  label?: string;
}) {
  const t = useTranslations("newPermit");
  const tCat = useTranslations("permitCategories");
  const tScope = useTranslations("permitScopes");
  const { showToast } = useShell();
  const errorText = usePermitErrorText();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const [scope, setScope] = useState<PermitScope>(forEvent ? "event" : defaultScope);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<PermitCategory>(
    defaultScope === "season_bundle" ? "external" : "city",
  );
  const [presetId, setPresetId] = useState(defaultPresetId ?? markets[0]?.id ?? "");
  const [eventId, setEventId] = useState(events[0]?.id ?? "");
  const [season, setSeason] = useState(String(defaultSeason));
  const [bundleMarkets, setBundleMarkets] = useState<string[]>(markets.map((m) => m.id));
  const [authorityContactId, setAuthorityContactId] = useState("");
  const [applyBy, setApplyBy] = useState("");
  const [notes, setNotes] = useState("");

  // Fresh defaults each time the dialog opens (the page's market and season may have changed since), but
  // never while it is open: a background refresh hands in new arrays and must not wipe the input.
  function openDialog() {
    setSeason(String(defaultSeason));
    setPresetId(defaultPresetId ?? markets[0]?.id ?? "");
    const matchingEvents = defaultPresetId
      ? events.filter((ev) => ev.presetId === defaultPresetId)
      : events;
    setEventId((matchingEvents[0] ?? events[0])?.id ?? "");
    setErrorCode(null);
    setOpen(true);
  }

  function toggleMarket(id: string) {
    setBundleMarkets((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorCode(null);
    startTransition(async () => {
      const res = await callAction(() =>
        createPermitAction({
          scope: forEvent ? "event" : scope,
          title,
          category,
          presetId: !forEvent && scope === "market_season" ? presetId : null,
          eventId: forEvent ? forEvent.id : scope === "event" ? eventId : null,
          // An event-scope permit belongs to its Termin's year.
          season:
            scope === "event" && !forEvent
              ? Number(events.find((ev) => ev.id === eventId)?.startsOn.slice(0, 4)) ||
                defaultSeason
              : Number(season) || defaultSeason,
          presetIds: !forEvent && scope === "season_bundle" ? bundleMarkets : undefined,
          authorityContactId: authorityContactId || null,
          applyBy: applyBy || null,
          notes: notes || null,
        }),
      );
      if (!res.ok) {
        setErrorCode(errorText(res));
        return;
      }
      setOpen(false);
      setTitle("");
      setApplyBy("");
      setNotes("");
      // The new permit opens in the drawer right away (decided 2026-12-08).
      const next = new URLSearchParams(searchParams.toString());
      next.set("genehmigung", res.data.id);
      router.push(`${pathname}?${next.toString()}` as never, { scroll: false });
      showToast({ message: t("createdToast") });
    });
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={forEvent ? "outline" : "default"}
        onClick={openDialog}
      >
        <Plus className="size-4" aria-hidden />
        {label ?? t("button")}
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={forEvent ? t("titleForEvent") : t("title")}
        description={forEvent ? t("descriptionForEvent", { event: forEvent.name }) : undefined}
        closeLabel={t("cancel")}
        className="max-w-lg"
      >
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          {!forEvent && (
            <label className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("scope")}</span>
              <select
                value={scope}
                onChange={(e) => {
                  const next = e.target.value as PermitScope;
                  setScope(next);
                  if (next === "season_bundle") setCategory("external");
                }}
                className="h-9 rounded-md border bg-card px-2.5 text-small"
              >
                <option value="market_season">{tScope("market_season")}</option>
                <option value="season_bundle">{tScope("season_bundle")}</option>
                {events.length > 0 && <option value="event">{tScope("event")}</option>}
              </select>
            </label>
          )}

          <label htmlFor="new-permit-title" className="flex flex-col gap-1 text-tiny">
            <span className="font-medium text-foreground-2">{t("permitTitle")}</span>
            <Input
              id="new-permit-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                scope === "season_bundle"
                  ? t("titlePlaceholderBundle")
                  : t("titlePlaceholderMarket")
              }
              required
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("category")}</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as PermitCategory)}
                className="h-9 rounded-md border bg-card px-2.5 text-small"
              >
                <option value="city">{tCat("city")}</option>
                <option value="external">{tCat("external")}</option>
              </select>
            </label>
            {!forEvent && scope !== "event" && (
              <label htmlFor="new-permit-season" className="flex flex-col gap-1 text-tiny">
                <span className="font-medium text-foreground-2">{t("season")}</span>
                <Input
                  id="new-permit-season"
                  type="number"
                  min={2020}
                  max={2040}
                  value={season}
                  onChange={(e) => setSeason(e.target.value)}
                  required
                />
              </label>
            )}
          </div>

          {!forEvent && scope === "market_season" && (
            <label className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("market")}</span>
              <select
                value={presetId}
                onChange={(e) => setPresetId(e.target.value)}
                required
                className="h-9 rounded-md border bg-card px-2.5 text-small"
              >
                {markets.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {!forEvent && scope === "event" && events.length > 0 && (
            <label className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("event")}</span>
              <select
                value={eventId}
                onChange={(e) => setEventId(e.target.value)}
                required
                className="h-9 rounded-md border bg-card px-2.5 text-small"
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {formatDateShortYear(ev.startsOn, locale)} · {ev.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {!forEvent && scope === "season_bundle" && markets.length > 0 && (
            <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
              <div className="mb-1 flex items-center justify-between gap-2">
                <legend className="font-medium text-foreground-2 text-tiny">
                  {t("coveredMarkets")}
                </legend>
                <button
                  type="button"
                  onClick={() =>
                    setBundleMarkets(
                      bundleMarkets.length === markets.length ? [] : markets.map((m) => m.id),
                    )
                  }
                  className="cursor-pointer text-accent-soft-foreground text-tiny hover:underline"
                >
                  {bundleMarkets.length === markets.length ? t("selectNone") : t("selectAll")}
                </button>
              </div>
              <div className="grid max-h-36 grid-cols-2 gap-1.5 overflow-y-auto rounded-md border bg-surface-2 p-2">
                {markets.map((m) => (
                  <label key={m.id} className="flex cursor-pointer items-center gap-2 text-tiny">
                    <input
                      type="checkbox"
                      checked={bundleMarkets.includes(m.id)}
                      onChange={() => toggleMarket(m.id)}
                    />
                    <span className="truncate">{m.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("contact")}</span>
              <select
                value={authorityContactId}
                onChange={(e) => setAuthorityContactId(e.target.value)}
                className="h-9 rounded-md border bg-card px-2.5 text-small"
              >
                <option value="">–</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="new-permit-apply-by" className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("applyBy")}</span>
              <Input
                id="new-permit-apply-by"
                type="date"
                value={applyBy}
                onChange={(e) => setApplyBy(e.target.value)}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-tiny">
            <span className="font-medium text-foreground-2">{t("notes")}</span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="rounded-md border bg-card px-2.5 py-1.5 text-small"
            />
          </label>

          {errorCode && <p className="m-0 text-critical-foreground text-tiny">{errorCode}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              {t("submit")}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
