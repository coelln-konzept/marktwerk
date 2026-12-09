"use client";

import { CircleAlert, Plus } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { makeTask } from "@/app/(app)/board/actions";
import { TEXTAREA_CLASS } from "@/components/event-detail/textarea-class";
import { useShell } from "@/components/shell/shell-context";
import { useSafeAction } from "@/components/shell/use-safe-action";
import { CarryForwardCheckbox, useCarryForward } from "@/components/task/carry-forward";
import { createdTaskHref, DUE_MAX, DUE_MIN, dueProblem } from "@/components/task/drawer-logic";
import { NotifyFields } from "@/components/task/notify-fields";
import {
  NO_NOTIFY,
  type NotifyFormValue,
  notifyInputOf,
  notifyProblemOf,
  RELATIVE_TIMINGS,
} from "@/components/task/notify-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { SELECT_CLASS } from "@/components/ui/native-select";
import { formatDateShortYear, formatMonth } from "@/lib/format";
import { isModuleVisible } from "@/lib/modules";
import { TASK_CATEGORIES } from "@/lib/task-ui";
import type { EventOption, NotifySelf, StaffOption } from "@/server/queries/tasks";

type Category = (typeof TASK_CATEGORIES)[number];

/** The one error shown in the form: its text and the field it is about (that field gets focus). */
type FormError = { text: string; field: "title" | "due" | "hours" | "notify" | null };

/**
 * "+ Aufgabe" (shortcut C): a manual task on an event or without one. Seven fields, so a modal
 * (UX concept §4); opens the new task in the drawer afterwards. The event defaults to the one in
 * context: `?veranstaltung=<id>` (the top bar's "+ Neu" on a market page) or the open market panel
 * (`?markt=<id>`). Required is the default, optional fields say so; one error, shown in one place.
 * `urlOnly` (the Übersicht, for "+ Neu › Aufgabe" outside an event page): no button and no C shortcut, the
 * dialog opens from `?neu=1` only, and the new task opens on its event's page.
 */
export function NewTaskButton({
  eventId,
  carryMarket = null,
  events,
  staff,
  notifySelf,
  canAssign,
  today,
  urlOnly = false,
  defaultCategory = "general",
  shortcut = true,
  openPath,
}: {
  /** Fixed event (event board). */
  eventId?: string;
  /**
   * The fixed event's market when the person may change templates: the form offers "Auch für künftige Termine von
   * <Markt>" (ADR 0025, off by default).
   */
  carryMarket?: string | null;
  /** Choice of events (board across events). */
  events?: EventOption[];
  staff: StaffOption[];
  /** The signed-in user as notification recipient (while Team is hidden). */
  notifySelf: NotifySelf;
  canAssign: boolean;
  today: string;
  urlOnly?: boolean;
  /** The category the form starts with (the Genehmigungen tab: "permits"). */
  defaultCategory?: Category;
  /** The C shortcut (and its key hint); off where the top bar's C ("+ Neu") must keep it. */
  shortcut?: boolean;
  /** The page whose task drawer shows the new task (`<path>?aufgabe=<id>`); default: this page. */
  openPath?: string;
}) {
  const t = useTranslations("tasks.create");
  const tCat = useTranslations("tasks.categories");
  const tNotify = useTranslations("board.notify");
  const tDue = useTranslations("tasks.dueField");
  const locale = useLocale();
  const { showToast, singleKeys } = useShell();
  const safe = useSafeAction();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<FormError | null>(null);
  const [title, setTitle] = useState("");
  const [forEvent, setForEvent] = useState(eventId ?? "");
  const [due, setDue] = useState("");
  const [hours, setHours] = useState("");
  const [category, setCategory] = useState<Category>(defaultCategory);
  const [assignee, setAssignee] = useState("");
  const [description, setDescription] = useState("");
  const [notify, setNotify] = useState<NotifyFormValue>(NO_NOTIFY);
  const [carry, setCarry] = useState(false);
  const carryForward = useCarryForward();
  const titleRef = useRef<HTMLInputElement>(null);
  const dueRef = useRef<HTMLInputElement>(null);
  const hoursRef = useRef<HTMLInputElement>(null);
  const whenRef = useRef<HTMLSelectElement>(null);
  const uid = useId();

  // Events grouped by month, in date order (the query sorts them), each labelled "Name · Sa 31.10.".
  const groups = useMemo(() => {
    const byMonth = new Map<string, { label: string; items: { id: string; label: string }[] }>();
    for (const e of events ?? []) {
      const key = e.startsOn.slice(0, 7);
      const group = byMonth.get(key) ?? { label: formatMonth(e.startsOn, locale), items: [] };
      group.items.push({
        id: e.id,
        label: `${e.name} · ${formatDateShortYear(e.startsOn, locale, today)}`,
      });
      byMonth.set(key, group);
    }
    return [...byMonth.values()];
  }, [events, locale, today]);

  /** The event the person is looking at, when it can take a task. */
  function contextEvent(search: URLSearchParams): string {
    const wanted = search.get("veranstaltung") ?? search.get("markt");
    return wanted && (events ?? []).some((e) => e.id === wanted) ? wanted : "";
  }

  function openDialog(search: URLSearchParams = params) {
    setForEvent(eventId ?? contextEvent(search));
    setOpen(true);
  }

  // "+ Neu › Aufgabe" in the top bar links here with ?neu=1 (and ?veranstaltung=<id>); both parameters are
  // dropped again so reload and back do not reopen it.
  const requested = params.get("neu") === "1";
  const withoutRequest = () => {
    const rest = new URLSearchParams(params);
    rest.delete("neu");
    rest.delete("veranstaltung");
    const query = rest.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the request itself should re-run this
  useEffect(() => {
    if (!requested) return;
    openDialog(params);
    // `urlOnly` lives only while `?neu=1` is set (the page renders it then): the URL is cleaned on close.
    if (!urlOnly) router.replace(withoutRequest() as never, { scroll: false });
  }, [requested]);

  // The "C" shortcut calls the latest `openDialog` (it reads the current events and URL).
  const openRef = useRef(openDialog);
  openRef.current = openDialog;
  useEffect(() => {
    if (urlOnly || !shortcut) return;
    function onKey(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "c" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      event.preventDefault();
      openRef.current(new URLSearchParams(window.location.search));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [urlOnly, shortcut]);

  function reset() {
    setTitle("");
    setDue("");
    setHours("");
    setCategory(defaultCategory);
    setAssignee("");
    setDescription("");
    setNotify(NO_NOTIFY);
    setCarry(false);
    setError(null);
  }

  function changeOpen(next: boolean) {
    setOpen(next);
    // Cancel or Esc: the next dialog starts clean.
    if (!next) reset();
    if (!next && urlOnly) router.replace(withoutRequest() as never, { scroll: false });
  }

  function fail(text: string, field: FormError["field"]) {
    setError({ text, field });
    (field === "title"
      ? titleRef
      : field === "due"
        ? dueRef
        : field === "hours"
          ? hoursRef
          : field === "notify"
            ? whenRef
            : null
    )?.current?.focus();
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const minutes = hours.trim() === "" ? 0 : Math.round(Number(hours.replace(",", ".")) * 60);
    if (!title.trim()) return fail(t("errors.title_required"), "title");
    // A half-typed date reads as empty: say so instead of saving the task without a date (UX-001).
    const dueField = dueRef.current;
    const dueWrong = dueField
      ? dueProblem({ value: dueField.value, badInput: dueField.validity.badInput })
      : null;
    if (dueWrong) return fail(tDue(dueWrong), "due");
    if (!Number.isFinite(minutes) || minutes < 0) return fail(t("errors.hours_invalid"), "hours");
    const problem = notifyProblemOf(notify, due !== "");
    if (problem) return fail(tNotify(`errors.${problem}`), "notify");
    setError(null);
    startTransition(async () => {
      const result = await safe(() =>
        makeTask({
          title,
          eventId: forEvent || null,
          dueOn: due || null,
          estimateMinutes: minutes,
          category,
          description: description || null,
          assigneeId: canAssign && assignee ? assignee : null,
          notify: notifyInputOf(notify),
        }),
      );
      // Offline or a server error: the toast says so, the dialog keeps what was typed (UX-007).
      if (!result) return;
      if (!result.ok) {
        setError({
          text: t.has(`errors.${result.error}` as never)
            ? t(`errors.${result.error}` as never)
            : t("errors.generic"),
          field: null,
        });
        return;
      }
      setOpen(false);
      reset();
      showToast({ message: t("created", { title: title.trim() }) });
      if (carry && carryMarket && eventId)
        void carryForward({ id: result.data.id, title: title.trim() }, "upsert");
      // The new task opens without the request that opened the dialog (`neu=1`), and a dialog opened by
      // "+ Neu" gives up its history entry: neither reload nor Back opens "Neue Aufgabe" again (UX-004).
      const target =
        urlOnly && forEvent && !openPath
          ? `/veranstaltungen/${forEvent}?aufgabe=${result.data.id}`
          : createdTaskHref({ pathname, search: params, taskId: result.data.id, openPath });
      if (urlOnly) router.replace(target as never, { scroll: false });
      else router.push(target as never);
    });
  }

  const recipient = canAssign ? staff.find((s) => s.id === assignee) : undefined;
  const pastDue = due !== "" && due < today;

  return (
    <>
      {!urlOnly && (
        <Button variant={shortcut ? "default" : "outline"} onClick={() => openDialog()}>
          <Plus aria-hidden />
          {t("button")}
          {shortcut && singleKeys && (
            <Kbd className="border-white/40 bg-transparent text-inherit">C</Kbd>
          )}
        </Button>
      )}
      <Modal open={open} onOpenChange={changeOpen} title={t("title")} closeLabel={t("cancel")}>
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${uid}-title`}>{t("fields.title")}</Label>
            <Input
              ref={titleRef}
              id={`${uid}-title`}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={200}
              required
              autoFocus
              aria-invalid={error?.field === "title" || undefined}
              aria-describedby={error?.field === "title" ? `${uid}-error` : undefined}
            />
          </div>
          {!eventId && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-event`} optional>
                {t("fields.event")}
              </Label>
              <select
                id={`${uid}-event`}
                value={forEvent}
                onChange={(e) => setForEvent(e.target.value)}
                className={SELECT_CLASS}
              >
                <option value="">{t("noEvent")}</option>
                {groups.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-due`} optional>
                {t("fields.due")}
              </Label>
              <Input
                ref={dueRef}
                id={`${uid}-due`}
                type="date"
                min={DUE_MIN}
                max={DUE_MAX}
                value={due}
                onChange={(e) => {
                  setDue(e.target.value);
                  if (error?.field === "due") setError(null);
                  // A relative timing needs a due date: clearing it resets the "Wann" choice.
                  if (
                    e.target.value === "" &&
                    notify.timing !== "" &&
                    RELATIVE_TIMINGS.includes(notify.timing)
                  )
                    setNotify({ ...notify, timing: "" });
                }}
                aria-invalid={error?.field === "due" || undefined}
                aria-describedby={
                  [error?.field === "due" && `${uid}-error`, pastDue && `${uid}-due-hint`]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
              />
              {pastDue && (
                <p
                  id={`${uid}-due-hint`}
                  className="flex items-start gap-1.5 text-status-warn text-tiny"
                >
                  <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
                  {t("duePast")}
                </p>
              )}
            </div>
            {isModuleVisible("estimates") && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${uid}-hours`} optional>
                  {t("fields.hours")}
                </Label>
                <Input
                  ref={hoursRef}
                  id={`${uid}-hours`}
                  inputMode="decimal"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                  placeholder="1,5"
                  aria-invalid={error?.field === "hours" || undefined}
                  aria-describedby={error?.field === "hours" ? `${uid}-error` : undefined}
                />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-cat`}>{t("fields.category")}</Label>
              <select
                id={`${uid}-cat`}
                value={category}
                onChange={(e) => setCategory(e.target.value as Category)}
                className={SELECT_CLASS}
              >
                {TASK_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {tCat(c)}
                  </option>
                ))}
              </select>
            </div>
            {canAssign && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${uid}-who`} optional>
                  {t("fields.assignee")}
                </Label>
                <select
                  id={`${uid}-who`}
                  value={assignee}
                  onChange={(e) => setAssignee(e.target.value)}
                  className={SELECT_CLASS}
                >
                  <option value="">{t("nobody")}</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.displayName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {isModuleVisible("notifications") && (
            <NotifyFields
              value={notify}
              onChange={(next) => {
                setNotify(next);
                if (error?.field === "notify") setError(null);
              }}
              recipient={
                isModuleVisible("team")
                  ? recipient
                    ? {
                        kind: "person",
                        name: recipient.displayName,
                        hasEmail: recipient.hasEmail,
                        hasPhone: recipient.hasPhone,
                      }
                    : null
                  : { kind: "self", email: notifySelf.email, hasPhone: notifySelf.hasPhone }
              }
              hasDue={due !== ""}
              whenRef={whenRef}
              invalid={error?.field === "notify"}
              describedBy={error?.field === "notify" ? `${uid}-error` : undefined}
            />
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${uid}-desc`} optional>
              {t("fields.description")}
            </Label>
            <textarea
              id={`${uid}-desc`}
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={4000}
              className={TEXTAREA_CLASS}
            />
          </div>
          {carryMarket && eventId && (
            <CarryForwardCheckbox market={carryMarket} checked={carry} onChange={setCarry} />
          )}
          {error && (
            <p id={`${uid}-error`} role="alert" className="text-small text-status-critical">
              {error.text}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => changeOpen(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="default" disabled={pending} aria-busy={pending}>
              {t("submit")}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
