"use client";

import { XCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { previewBasics, saveBasics, undoBasics } from "@/app/(app)/veranstaltungen/[id]/actions";
import { HolidayNote } from "@/components/events/candidate-notes";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { SELECT_CLASS } from "@/components/ui/native-select";
import { VenuePicker } from "@/components/venues/venue-picker";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
import { formatDateWithWeekday } from "@/lib/format";
import type { VenueOption } from "@/server/queries/venues";
import type { EventBasics, EventSchedulePreview } from "@/server/services/event-details";

/** An event type to pick in "Bearbeiten" (name in the UI language). */
export type TypeChoice = { id: string; name: string };

/**
 * "Bearbeiten" (item of the event's "…" menu): name, type, length (days) and venue of this event only. A new
 * type relabels the event; its tasks and permits stay (decision 2026-11-03). Always
 * confirmed before saving (decided 2026-10-21), with the same hints as the generation for a new venue or
 * length. Controlled by the menu (`open`).
 */
export function BasicsDialog({
  eventId,
  startsOn,
  basics,
  venues,
  types,
  open,
  onOpenChange,
}: {
  eventId: string;
  startsOn: string;
  basics: EventBasics;
  venues: VenueOption[];
  types: TypeChoice[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("eventDetail.basics");
  const tWarn = useTranslations("generate.warn");
  const locale = useLocale();
  const { showToast, showError } = useShell();
  const { confirm, dialog } = useConfirm();
  const [name, setName] = useState(basics.name);
  const [days, setDays] = useState(String(basics.durationDays));
  const [venueId, setVenueId] = useState(basics.venueId);
  const [typeId, setTypeId] = useState(basics.eventTypeId);
  const [preview, setPreview] = useState<EventSchedulePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const latest = useRef("");

  const tErrors = useTranslations("errors");
  const errorText = (code: string) =>
    code === NETWORK_ERROR
      ? tErrors("network")
      : t.has(`errors.${code}` as never)
        ? t(`errors.${code}` as never)
        : t("errors.generic");
  const venueName = (id: string) => venues.find((v) => v.id === id)?.name ?? "?";
  const typeName = (id: string) => types.find((x) => x.id === id)?.name ?? "?";

  // Every time the dialog opens it starts from the saved values.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when opening
  useEffect(() => {
    if (!open) return;
    setName(basics.name);
    setDays(String(basics.durationDays));
    setVenueId(basics.venueId);
    setTypeId(basics.eventTypeId);
    setPreview(null);
    setError(null);
  }, [open]);

  async function refreshPreview(nextDays: string, nextVenue: string) {
    const durationDays = Number(nextDays);
    const key = `${nextDays}|${nextVenue}`;
    latest.current = key;
    if (
      !Number.isInteger(durationDays) ||
      (durationDays === basics.durationDays && nextVenue === basics.venueId)
    ) {
      setPreview(null);
      return;
    }
    const result = await callAction(() =>
      previewBasics(eventId, { durationDays, venueId: nextVenue }),
    );
    if (latest.current !== key) return;
    setPreview(result.ok ? result.data : null);
  }

  function changes(next: EventBasics) {
    const list: string[] = [];
    if (next.name !== basics.name)
      list.push(t("change.name", { from: basics.name, to: next.name }));
    if (next.durationDays !== basics.durationDays)
      list.push(t("change.days", { from: basics.durationDays, to: next.durationDays }));
    if (next.eventTypeId !== basics.eventTypeId)
      list.push(
        t("change.type", { from: typeName(basics.eventTypeId), to: typeName(next.eventTypeId) }),
      );
    if (next.venueId !== basics.venueId)
      list.push(
        t("change.venue", { from: venueName(basics.venueId), to: venueName(next.venueId) }),
      );
    return list;
  }

  async function submit() {
    const durationDays = Number(days);
    if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 14)
      return setError(errorText("invalid_duration"));
    if (name.trim() === "") return setError(errorText("invalid_name"));
    const next: EventBasics = {
      name: name.trim().replace(/\s+/g, " "),
      durationDays,
      venueId,
      eventTypeId: typeId,
    };
    const list = changes(next);
    if (list.length === 0) {
      onOpenChange(false);
      showToast({ message: t("unchanged") });
      return;
    }
    setError(null);
    const ok = await confirm({
      title: t("confirm.title"),
      description: `${list.join(" · ")}. ${t("confirm.description")}`,
      confirmLabel: t("confirm.ok"),
      cancelLabel: t("cancel"),
    });
    if (!ok) return;
    startTransition(async () => {
      const result = await callAction(() => saveBasics(eventId, next));
      if (!result.ok) {
        setError(errorText(result.error));
        return;
      }
      onOpenChange(false);
      const { previous } = result.data;
      showToast({
        message:
          t("saved") +
          (result.data.tasksShifted > 0
            ? ` · ${t("movedTasks", { count: result.data.tasksShifted })}`
            : ""),
        actionLabel: t("undo"),
        onAction: async () => {
          const undone = await callAction(() => undoBasics(eventId, previous, next));
          if (undone.ok) showToast({ message: t("reverted") });
          else showError(errorText(undone.error));
        },
      });
    });
  }

  const check = preview?.check;
  const hints = check ? check.holidays.length + check.venueConflicts.length : 0;

  return (
    <>
      <Modal
        open={open}
        onOpenChange={(next) => !pending && onOpenChange(next)}
        title={t("title")}
        description={t("presetHint")}
        closeLabel={t("cancel")}
      >
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="basics-name">{t("name")}</Label>
            <Input
              id="basics-name"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="basics-type">{t("type")}</Label>
            <select
              id="basics-type"
              value={typeId}
              aria-describedby="basics-type-hint"
              className={SELECT_CLASS}
              onChange={(e) => setTypeId(e.target.value)}
            >
              {types.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            {typeId !== basics.eventTypeId && (
              <p id="basics-type-hint" className="text-muted-foreground text-small">
                {t("typeHint")}
              </p>
            )}
          </div>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="basics-venue">{t("venue")}</Label>
              <VenuePicker
                id="basics-venue"
                venues={
                  venues.some((v) => v.id === basics.venueId)
                    ? venues
                    : [{ id: basics.venueId, name: t("archivedVenue"), city: null }, ...venues]
                }
                value={venueId}
                canCreate
                onChange={(next) => {
                  setVenueId(next);
                  refreshPreview(days, next);
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="basics-days">{t("days")}</Label>
              <Input
                id="basics-days"
                type="number"
                min={1}
                max={14}
                value={days}
                className="tabular"
                onChange={(e) => {
                  setDays(e.target.value);
                  refreshPreview(e.target.value, venueId);
                }}
              />
            </div>
          </div>
          {preview && (
            <div aria-live="polite" className="flex flex-col gap-1 text-small">
              <p>
                {t("newDays", {
                  from: formatDateWithWeekday(startsOn, locale),
                  to: formatDateWithWeekday(preview.to.endsOn, locale),
                })}
              </p>
              <p>
                <span className="font-semibold">
                  {t("tasksShifting", { count: preview.tasksShifting })}
                </span>{" "}
                <span className="text-muted-foreground">{t("tasksShiftingNote")}</span>
              </p>
              <ul className="flex flex-col gap-1">
                {check?.holidays.map((h) => (
                  <HolidayNote key={h.key} holiday={h} className="gap-1.5" />
                ))}
                {check?.venueConflicts.map((v) => (
                  <li key={v.id} className="flex items-center gap-1.5 text-status-critical">
                    <XCircle aria-hidden className="size-3.5 shrink-0" />
                    <span>
                      {tWarn.rich("venue", {
                        name: v.name,
                        date: formatDateWithWeekday(v.startsOn, locale),
                        link: (chunks) => (
                          <a
                            href={`/veranstaltungen/${v.id}`}
                            target="_blank"
                            rel="noopener"
                            className="underline underline-offset-2 hover:text-foreground"
                          >
                            {chunks}
                          </a>
                        ),
                      })}
                    </span>
                  </li>
                ))}
                {hints === 0 && <li className="text-status-ok">✓ {tWarn("none")}</li>}
              </ul>
            </div>
          )}
          {error && (
            <p role="alert" className="text-small text-status-critical">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button disabled={pending} onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="default" aria-busy={pending} disabled={pending}>
              {t("save")}
            </Button>
          </div>
        </form>
      </Modal>
      {dialog}
    </>
  );
}
