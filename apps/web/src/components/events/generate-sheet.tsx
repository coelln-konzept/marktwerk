"use client";

import { Dialog } from "@base-ui/react/dialog";
import type { MarketColor } from "@marktwerk/core";
import {
  ALL_MONTHS,
  addDays,
  businessDate,
  type CandidateCheck,
  checkCandidates,
  daysInMonth,
  endsOnFor,
  expandPlanRule,
  groupConsecutiveDates,
  type Holiday,
  type HolidayWeekend,
  holidaysBetween,
  holidayWeekendsBetween,
  isoDate,
  isoWeek,
  mondayOf,
  type PlanRule,
  planRuleFollowing,
  planRuleFromRRule,
  planRuleMonthRange,
  planRuleMonths,
  planRuleStart,
  rruleDatesInYear,
  shiftClickDays,
  suggestPlanRule,
  weekday,
} from "@marktwerk/core";
import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CopyCheck,
  Plus,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  createEvents,
  previewGeneratedEvents,
  undoCreateEvents,
} from "@/app/(app)/veranstaltungen/actions";
import { CandidateNotes, candidateWarningCount } from "@/components/events/candidate-notes";
import { NewMarketForm } from "@/components/events/new-market-form";
import { useScheduleContextState } from "@/components/events/schedule-hints";
import { GenerateNextTimeNotes } from "@/components/next-time-notes/generate-next-time-notes";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { EventTypeTag } from "@/components/ui/event-type-tag";
import { Kbd } from "@/components/ui/kbd";
import { MarketMarker } from "@/components/ui/market-marker";
import { callAction, NETWORK_ERROR, SERVER_ERROR } from "@/lib/call-action";
import { formatDate, formatDateWithWeekday, formatMonth, formatWeek } from "@/lib/format";
import { quietHoursValues } from "@/lib/holidays";
import { cn } from "@/lib/utils";
import type { EventTypeOption } from "@/server/queries/event-form";
import type { DatePreview, GenerationPreview } from "@/server/queries/generation-preview";
import type { GenerationPreset } from "@/server/queries/presets";
import type { VenueOption } from "@/server/queries/venues";
import type { CatchUpPick } from "@/server/services/template-carry-forward";
import { GenerateCatchUp } from "./generate-catch-up";

/** "jeden", "jeden 1." … "jeden 5.", "jeden letzten" (null = every week). */
const POSITIONS = [null, 1, 2, 3, 4, 5, -1] as const;
/** "1. Sonntag, April bis Oktober": the plain start without a rule of the market's own. */
const DEFAULT_MONTHS = [4, 5, 6, 7, 8, 9, 10];
/** Monday first, the German week (weekday 0 = Sunday). */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;

const CHIP =
  "inline-flex min-h-7 cursor-pointer items-center rounded-full border border-input bg-card px-3 font-medium text-small hover:bg-hover touch:min-h-10";

function monthKey(date: string) {
  return date.slice(0, 7);
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const index = y * 12 + (m - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** The same day number `by` months later (the last day of a shorter month). */
function shiftDayByMonths(day: string, by: number): string {
  const month = shiftMonth(monthKey(day), by);
  const [y, m] = month.split("-").map(Number) as [number, number];
  return isoDate(y, m, Math.min(Number(day.slice(8, 10)), daysInMonth(y, m)));
}

type RuleSource =
  /** `exact`: the rule fields mean the stored rhythm's dates (see core `planRuleFromRRule`). */
  | { kind: "rhythm"; exact: boolean }
  | { kind: "past"; season: number; dates: number; regular: boolean }
  | { kind: "default" };

/**
 * Where step 2 starts for a market (UX-015): its stored rhythm, else the rule read from its own past dates
 * (weekday, position, months), else a plain "1. Sonntag, April bis Oktober". A rule of the market's own is put
 * into the calendar at once (future days only); the plain default only prefills the rule. A stored rhythm puts
 * exactly its own dates in (the ones the Vorlage preview shows), and only when the rule fields mean the same
 * dates; past dates only when they follow a real rhythm.
 */
function startFor(preset: GenerationPreset | undefined, year: number, today: string) {
  const stored = planRuleFromRRule(preset?.rrule ?? null, year);
  const past = preset ? suggestPlanRule(preset.pastDates, preset.durationDays, today) : null;
  const { rule, source }: { rule: PlanRule; source: RuleSource } =
    stored && stored.weekdays.length > 0
      ? {
          rule: {
            weekdays: stored.weekdays,
            setPos: stored.setPos,
            months: stored.months,
            year,
          },
          source: { kind: "rhythm", exact: stored.exact },
        }
      : past
        ? {
            rule: { weekdays: past.weekdays, setPos: past.setPos, months: past.months, year },
            source: { kind: "past", ...past.basedOn, regular: past.regular },
          }
        : {
            rule: { weekdays: [0], setPos: 1, months: DEFAULT_MONTHS, year },
            source: { kind: "default" },
          };
  // Past dates without a clear rhythm (twice a year) only prefill the rule; nothing is picked for the office.
  const dates =
    source.kind === "rhythm"
      ? source.exact && preset?.rrule
        ? rruleDatesInYear(preset.rrule, year)
        : []
      : source.kind === "past" && source.regular
        ? expandPlanRule(rule)
        : [];
  const selected = dates.filter((d) => d > today);
  return {
    rule,
    source,
    selected,
    pastLeftOut: dates.length - selected.length,
    firstMonth: selected[0]
      ? monthKey(selected[0])
      : `${year}-${String(rule.months[0] ?? DEFAULT_MONTHS[0]).padStart(2, "0")}`,
  };
}

type PreviewState =
  | { state: "idle" | "loading" | "error" }
  | { state: "ready"; data: GenerationPreview };

/**
 * "Markt planen" (UX concept, wireframe W5): 3 steps in a side sheet: (1) market, searchable, with
 * "Neuen Markt anlegen" on top, (2) dates in a 3-month calendar or by rule, with NRW holidays and conflict
 * markers, (3) preview with warnings, tasks and permits per date, then one call to the
 * `createEventsFromPreset` service. A market that was just created continues straight at step 2.
 * Warnings never block; the office decides. A date the market already has is "Gibt es schon" and is left
 * out unless the office adds it anyway ("Doch anlegen").
 */
export function GenerateSheet({
  presets,
  initialPresetId,
  closeHref,
  canCreateMarket = false,
  marketOptions,
  openNewMarket = false,
}: {
  presets: GenerationPreset[];
  initialPresetId?: string;
  closeHref: string;
  /** template:write: shows "Neuen Markt anlegen"; `marketOptions` then holds the form's choices. */
  canCreateMarket?: boolean;
  marketOptions?: {
    types: EventTypeOption[];
    venues: VenueOption[];
    colors: { usage: Record<string, string[]>; suggested: MarketColor };
  };
  /** Open with the new-market form (`?neu=1`). */
  openNewMarket?: boolean;
}) {
  const t = useTranslations("generate");
  const tNotes = useTranslations("holidayNotes");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const router = useRouter();
  const { showToast, showError } = useShell();
  const today = businessDate();
  const thisYear = Number(today.slice(0, 4));
  const nextYear = thisYear + 1;

  // Markets created in this sheet show up at once; the server list catches up after the refresh.
  const [created, setCreated] = useState<GenerationPreset[]>([]);
  const all = useMemo(
    () => [...created.filter((c) => !presets.some((p) => p.id === c.id)), ...presets],
    [created, presets],
  );
  const [step, setStep] = useState<1 | 2 | 3>(
    initialPresetId && presets.some((p) => p.id === initialPresetId) ? 2 : 1,
  );
  const [presetId, setPresetId] = useState(
    presets.some((p) => p.id === initialPresetId) ? (initialPresetId as string) : "",
  );
  const [query, setQuery] = useState("");
  const [plannedYear, setPlannedYear] = useState(nextYear);
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [creatingMarket, setCreatingMarket] = useState(canCreateMarket && openNewMarket);
  const [noTasksFor, setNoTasksFor] = useState<string | null>(null);
  const preset = all.find((p) => p.id === presetId);
  const needle = query.trim().toLocaleLowerCase(locale);
  const marketTypes = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of all) {
      if (!map.has(p.typeKey)) map.set(p.typeKey, locale === "en" ? p.typeNameEn : p.typeNameDe);
    }
    return [...map.entries()];
  }, [all, locale]);
  const shown = all.filter((p) => {
    if (typeFilter && p.typeKey !== typeFilter) return false;
    if (!needle) return true;
    return (
      p.name.toLocaleLowerCase(locale).includes(needle) ||
      p.venueName.toLocaleLowerCase(locale).includes(needle)
    );
  });
  const [mode, setMode] = useState<"click" | "rule">("click");
  const [start] = useState(() => startFor(preset, nextYear, today));
  const [rule, setRule] = useState<PlanRule>(start.rule);
  const [ruleSource, setRuleSource] = useState<RuleSource>(start.source);
  /** Dates of the applied rule that lie in the past and were left out ("2 vergangene ausgelassen"). */
  const [pastLeftOut, setPastLeftOut] = useState(start.pastLeftOut);
  const [firstMonth, setFirstMonth] = useState(start.firstMonth);
  const [selected, setSelected] = useState<string[]>(start.selected);
  /** Consecutive picked days become one event (HN-12, UT-16); on by default, a switch in step 2. */
  const [merge, setMerge] = useState(true);
  /** Dates that exist already but are created anyway ("Doch anlegen"). */
  const [readded, setReaded] = useState<string[]>([]);
  const [lastClicked, setLastClicked] = useState<string | null>(null);
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const months = [firstMonth, shiftMonth(firstMonth, 1), shiftMonth(firstMonth, 2)];
  const windowFrom = `${months[0]}-01`;
  const lastMonth = months[2] as string;
  const windowTo = `${lastMonth}-${daysInMonth(Number(lastMonth.slice(0, 4)), Number(lastMonth.slice(5, 7)))}`;
  const rangeFrom = selected[0] && selected[0] < windowFrom ? selected[0] : windowFrom;
  const rangeTo =
    selected.at(-1) && (selected.at(-1) as string) > windowTo
      ? (selected.at(-1) as string)
      : windowTo;

  // Existing events for markers and warnings (refetched when the visible range or selection grows).
  const {
    existing,
    state: contextState,
    retry: retryContext,
  } = useScheduleContextState(rangeFrom, rangeTo);
  const notesState =
    contextState === "ready" ? "ready" : contextState === "error" ? "error" : "loading";

  // Holidays incl. the stille Tage (Volkstrauertag, Totensonntag, Heiligabend) and the Easter/Whitsun weekends.
  const holidays = useMemo(
    () =>
      holidaysBetween(addDays(windowFrom, -7), addDays(windowTo, 7), "NW", { observances: true }),
    [windowFrom, windowTo],
  );
  const holidayWeekends = useMemo(
    () => holidayWeekendsBetween(addDays(windowFrom, -7), addDays(windowTo, 7)),
    [windowFrom, windowTo],
  );

  // The market's own existing dates, and everyone else's (only those make the Ort "belegt", UX-042).
  const ownEvents = useMemo(
    () => (preset ? existing.filter((e) => e.presetId === preset.id) : []),
    [existing, preset],
  );
  const otherEvents = useMemo(
    () => (preset ? existing.filter((e) => e.presetId !== preset.id) : existing),
    [existing, preset],
  );
  // Dates this market already has (same market, same first day): "Gibt es schon".
  const existingOfMarket = useMemo(() => {
    const byDate = new Map<string, { id: string; name: string }>();
    for (const e of ownEvents) byDate.set(e.startsOn, { id: e.id, name: e.name });
    return byDate;
  }, [ownEvents]);
  /** Every day the market already has a date on (Kalender marker "schon geplant"). */
  const ownDays = useMemo(() => {
    const days = new Set<string>();
    for (const e of ownEvents)
      for (let d = e.startsOn; d <= e.endsOn; d = addDays(d, 1)) days.add(d);
    return days;
  }, [ownEvents]);
  const skippedDays = useMemo(
    () => new Set(selected.filter((d) => existingOfMarket.has(d) && !readded.includes(d))),
    [selected, readded, existingOfMarket],
  );
  const isSkipped = (day: string) => skippedDays.has(day);
  const toCreate = useMemo(
    () => selected.filter((d) => !skippedDays.has(d)),
    [selected, skippedDays],
  );
  // Step 3 catch-up (ADR 0025): the previous date is the one before the first planned date; its ticked changes
  // go with "Erzeugen". Nothing is ticked by default, and a new first date or market starts over.
  const firstDate = useMemo(() => [...toCreate].sort()[0] ?? null, [toCreate]);
  const [carry, setCarry] = useState<CatchUpPick[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the picks belong to that market and previous date
  useEffect(() => setCarry([]), [presetId, firstDate]);
  const skipped = skippedDays.size;

  // What will be created: one event per day, or with `merge` one per run of consecutive days (same rule as
  // the server). `lengthOf` holds each event's length by its first day; `mergedIn` the days that join one.
  const plan = useMemo(() => {
    if (!preset) return [];
    return merge
      ? groupConsecutiveDates(toCreate, preset.durationDays)
      : toCreate.map((startsOn) => ({ startsOn, durationDays: preset.durationDays }));
  }, [toCreate, preset, merge]);
  const lengthOf = useMemo(() => new Map(plan.map((p) => [p.startsOn, p.durationDays])), [plan]);
  const mergedIn = useMemo(
    () => new Set(toCreate.filter((d) => !lengthOf.has(d))),
    [toCreate, lengthOf],
  );
  /** Merging changes something: two picked days follow each other (or fall into one event). */
  const canMerge = useMemo(
    () => !!preset && groupConsecutiveDates(toCreate, preset.durationDays).length < toCreate.length,
    [toCreate, preset],
  );

  /** Days after the first one of each new event: shaded in the Kalender, so a Fr–So market shows Fr–So. */
  const spanDays = useMemo(() => {
    const days = new Set<string>();
    for (const p of plan)
      for (
        let d = addDays(p.startsOn, 1);
        d <= endsOnFor(p.startsOn, p.durationDays);
        d = addDays(d, 1)
      )
        days.add(d);
    return days;
  }, [plan]);

  const checks: CandidateCheck[] = useMemo(() => {
    if (!preset) return [];
    return checkCandidates(
      plan.map((p) => ({
        venueId: preset.venueId,
        startsOn: p.startsOn,
        endsOn: endsOnFor(p.startsOn, p.durationDays),
      })),
      otherEvents,
    );
  }, [plan, otherEvents, preset]);
  const checkOf = useMemo(() => new Map(checks.map((c) => [c.startsOn, c])), [checks]);
  /**
   * The market's own dates a new event would overlap (UX-028): a warning, nothing is blocked. The date with the
   * same first day is not one of them: that is "Gibt es schon".
   */
  const sameMarketOf = useMemo(() => {
    const byStart = new Map<string, { id: string; startsOn: string; endsOn: string }[]>();
    for (const p of plan) {
      const endsOn = endsOnFor(p.startsOn, p.durationDays);
      const hits = ownEvents
        .filter((e) => e.startsOn !== p.startsOn && e.startsOn <= endsOn && p.startsOn <= e.endsOn)
        .map(({ id, startsOn, endsOn: end }) => ({ id, startsOn, endsOn: end }));
      if (hits.length > 0) byStart.set(p.startsOn, hits);
    }
    return byStart;
  }, [plan, ownEvents]);
  const totalWarnings = checks.reduce(
    (sum, c) => sum + candidateWarningCount(c) + (sameMarketOf.get(c.startsOn)?.length ?? 0),
    0,
  );

  const venueBusy = useMemo(() => {
    const days = new Set<string>();
    for (const e of otherEvents) {
      if (e.venueId !== preset?.venueId) continue;
      for (let d = e.startsOn; d <= e.endsOn; d = addDays(d, 1)) days.add(d);
    }
    return days;
  }, [otherEvents, preset]);

  // Step 3: what the dates bring along (tasks, tasks due on day one, permits), worked out on the server.
  const [preview, setPreview] = useState<PreviewState>({ state: "idle" });
  /** Step 3: the folded group of dates the market has already. */
  /** null = the default: open only when every date exists already (nothing else to show). */
  const [dupsOpen, setDupsOpen] = useState<boolean | null>(null);
  const createKey = toCreate.join(",");
  useEffect(() => {
    if (step !== 3 || !presetId || createKey === "") {
      setPreview({ state: "idle" });
      return;
    }
    let cancelled = false;
    setPreview({ state: "loading" });
    callAction(() => previewGeneratedEvents(presetId, createKey.split(","), merge)).then(
      (result) => {
        if (!cancelled)
          setPreview(result.ok ? { state: "ready", data: result.data } : { state: "error" });
      },
      () => {
        if (!cancelled) setPreview({ state: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [step, presetId, createKey, merge]);
  const previewOf = useMemo(
    () =>
      new Map<string, DatePreview>(
        preview.state === "ready" ? preview.data.dates.map((d) => [d.startsOn, d]) : [],
      ),
    [preview],
  );
  const totals = useMemo(() => {
    const sum = { tasks: 0, dueNow: 0, covered: 0, fresh: 0 };
    for (const d of previewOf.values()) {
      sum.tasks += d.tasks;
      sum.dueNow += d.dueNow;
      sum.covered += d.permitsCovered;
      sum.fresh += d.permitsNew;
    }
    return sum;
  }, [previewOf]);

  // Calendar keyboard: one tab stop (roving), arrows move by day / week, Page keys by month.
  const gridRef = useRef<HTMLFieldSetElement>(null);
  const pendingFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingFocus.current) return;
    gridRef.current?.querySelector<HTMLElement>(`[data-day="${pendingFocus.current}"]`)?.focus();
    pendingFocus.current = null;
  });
  const firstFree = (() => {
    let d = windowFrom;
    while (d <= today && d <= windowTo) d = addDays(d, 1);
    return d;
  })();
  const tabDay =
    focusDay && focusDay >= windowFrom && focusDay <= windowTo && focusDay > today
      ? focusDay
      : (selected.find((d) => d >= windowFrom && d <= windowTo && d > today) ?? firstFree);

  function onGridKeyDown(event: React.KeyboardEvent<HTMLFieldSetElement>) {
    const day = (event.target as HTMLElement).closest<HTMLElement>("[data-day]")?.dataset.day;
    if (!day || event.altKey || event.ctrlKey || event.metaKey) return;
    const next =
      event.key === "ArrowLeft"
        ? addDays(day, -1)
        : event.key === "ArrowRight"
          ? addDays(day, 1)
          : event.key === "ArrowUp"
            ? addDays(day, -7)
            : event.key === "ArrowDown"
              ? addDays(day, 7)
              : event.key === "Home"
                ? mondayOf(day)
                : event.key === "End"
                  ? addDays(mondayOf(day), 6)
                  : event.key === "PageUp"
                    ? shiftDayByMonths(day, -1)
                    : event.key === "PageDown"
                      ? shiftDayByMonths(day, 1)
                      : null;
    if (!next) return;
    event.preventDefault();
    // Past days are disabled: the move stops at today.
    if (next <= today || next === day) return;
    setFocusDay(next);
    if (next < windowFrom) setFirstMonth(monthKey(next));
    else if (next > windowTo) setFirstMonth(shiftMonth(monthKey(next), -2));
    pendingFocus.current = next;
  }

  function close() {
    router.replace(closeHref as never, { scroll: false });
  }

  // The URL carries the market once its dates are being chosen (`?vorlage=`), so a reload or a shared link
  // lands on step 2 instead of the market list; `?neu=1` only while the new-market form is open.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("erzeugen") !== "1") return;
    const before = url.search;
    if (step > 1 && presetId) url.searchParams.set("vorlage", presetId);
    else url.searchParams.delete("vorlage");
    if (step === 1 && creatingMarket) url.searchParams.set("neu", "1");
    else url.searchParams.delete("neu");
    if (url.search !== before)
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [step, presetId, creatingMarket]);

  /**
   * Choosing the market starts its dates from its own rule. Choosing the same market again (back from step 2,
   * Enter in the search) keeps everything already picked.
   */
  function choosePreset(id: string, market?: GenerationPreset) {
    if (id === presetId) return;
    setPresetId(id);
    seedFrom(market ?? all.find((p) => p.id === id), plannedYear);
  }

  /** Starts the dates of `market` from its own rule for `year` (dropping what was picked before). */
  function seedFrom(market: GenerationPreset | undefined, year: number) {
    const s = startFor(market, year, today);
    setRule(s.rule);
    setRuleSource(s.source);
    setPastLeftOut(s.pastLeftOut);
    setFirstMonth(s.firstMonth);
    setSelected(s.selected);
    setReaded([]);
    setLastClicked(null);
    setFocusDay(null);
    setDupsOpen(null);
  }

  /** A market made in this sheet: select it and go on to its dates. */
  function marketCreated(market: GenerationPreset, template: { items: number } | null) {
    setCreated((list) => [market, ...list]);
    choosePreset(market.id, market);
    setNoTasksFor(template === null ? market.id : null);
    setCreatingMarket(false);
    setStep(2);
    showToast({
      message: template
        ? t("market.created", { name: market.name, count: template.items })
        : t("market.createdNoTasks", { name: market.name }),
    });
  }

  function toggle(day: string, shift: boolean) {
    setSelected((current) => {
      const set = new Set(current);
      if (shift && lastClicked && lastClicked !== day) {
        // Shift-click: the weekdays of both clicks, every week between them (Sa to a later So: every weekend).
        for (const d of shiftClickDays(lastClicked, day)) set.add(d);
      } else if (set.has(day)) {
        set.delete(day);
      } else {
        set.add(day);
      }
      return [...set].sort();
    });
    setLastClicked(day);
  }

  function applyRule(replace = true) {
    const all = expandPlanRule(rule);
    const dates = all.filter((d) => d > today);
    setSelected((prev) => (replace ? dates : [...new Set([...prev, ...dates])].sort()));
    if (replace) setReaded([]);
    setPastLeftOut(all.length - dates.length);
    if (dates[0]) setFirstMonth(monthKey(dates[0]));
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      const result = await callAction(() => createEvents(presetId, toCreate, merge, carry));
      if (!result.ok) {
        // Offline or a 500: the selection stays, the person can try again (AU23).
        setError(
          result.error === NETWORK_ERROR
            ? tErrors("network")
            : result.error === SERVER_ERROR
              ? tErrors("server")
              : t(`errors.${result.error}` as "errors.no_dates"),
        );
        return;
      }
      const ids = result.data;
      // One date: its page (Überblick with tasks and permits). Several: the list, narrowed to the new ones.
      const first = ids[0];
      if (ids.length > 1) router.push(`/veranstaltungen?angelegt=${ids.join(",")}` as never);
      else if (first) router.push(`/veranstaltungen/${first}` as never);
      else close();
      showToast({
        message: t("created", { count: ids.length }),
        actionLabel: t("undo"),
        onAction: async () => {
          const undone = await callAction(() => undoCreateEvents(ids));
          if (!undone.ok) {
            showError(
              undone.error === NETWORK_ERROR
                ? tErrors("network")
                : t.has(`errors.${undone.error}` as never)
                  ? t(`errors.${undone.error}` as never)
                  : t("single.errors.generic"),
            );
            return;
          }
          // Nothing undone (every date was worked on since) is no success; stay on the page (AU21).
          if (undone.data === 0) {
            showError(t("undoTooLate"));
            return;
          }
          // The page we moved to belonged to one of the undone events.
          router.push("/veranstaltungen" as never);
        },
      });
    });
  }

  const weekdayNames = t("weekdaysShort").split(",");
  const weekdaysLong = t("weekdaysLong").split(",");
  /** Weekday 0 = Sunday: long names are Sunday first, short ones Monday first. */
  const longName = (d: number) => weekdaysLong[d] ?? "";
  const shortName = (d: number) => weekdayNames[(d + 6) % 7] ?? "";
  const joinNames = (names: string[]) =>
    names.length <= 1
      ? names.join("")
      : `${names.slice(0, -1).join(", ")} ${t("rule.and")} ${names.at(-1)}`;
  const monthFormat = (m: number, month: "long" | "short") =>
    new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "de-DE", {
      month,
      timeZone: "UTC",
    }).format(new Date(Date.UTC(2026, m - 1, 15)));
  const monthName = (m: number) => monthFormat(m, "long");
  const monthShort = (m: number) => monthFormat(m, "short");
  const ruleStart = planRuleStart(rule.weekdays);
  /** The rule in words: "jedes 1. Wochenende im Monat (Samstag und Sonntag), April bis Oktober 2027". */
  const ruleWords = (() => {
    const ruleMonths = planRuleMonths(rule.months);
    if (ruleStart === null || ruleMonths.length === 0) return null;
    const pos = rule.setPos === null ? null : rule.setPos === -1 ? "last" : String(rule.setPos);
    const following = planRuleFollowing(rule.weekdays);
    let base: string;
    if (ruleStart === 6 && following.length === 1 && following[0] === 0) {
      base = pos === null ? t("rule.words.weekendEvery") : t("rule.words.weekendNth", { pos });
    } else {
      base =
        pos === null
          ? t("rule.words.every", { day: longName(ruleStart) })
          : t("rule.words.nth", { pos, day: longName(ruleStart) });
      if (following.length > 0)
        base = t("rule.words.following", { base, days: joinNames(following.map(longName)) });
    }
    // "April bis Oktober" for months that follow each other, else the list: "Mai und Oktober".
    const range = planRuleMonthRange(ruleMonths);
    return range && range.from !== range.to
      ? t("rule.words.months", {
          rule: base,
          from: monthName(range.from),
          to: monthName(range.to),
          year: rule.year,
        })
      : t("rule.words.monthList", {
          rule: base,
          months: joinNames(ruleMonths.map(monthName)),
          year: rule.year,
        });
  })();
  const ruleDays = useMemo(
    () => expandPlanRule(rule).filter((d) => d > today).length,
    [rule, today],
  );
  /** The past dates began on other weekdays than the rule's Beginn: "Bisher begann der Markt am Freitag." */
  const pastStarts = WEEK.filter((d) => preset?.pastDates.some((p) => weekday(p.startsOn) === d));
  const otherStart =
    ruleStart !== null && pastStarts.length > 0 && !(pastStarts as number[]).includes(ruleStart);
  const typeName = (p: Pick<GenerationPreset, "typeNameEn" | "typeNameDe">) =>
    locale === "en" ? p.typeNameEn : p.typeNameDe;
  // An Ort without requirements is "noch nicht geklärt", never "keine Genehmigungen nötig" (UX-011).
  const noRequirements = preview.state === "ready" && preview.data.noRequirements;
  const permitText = (p: Pick<DatePreview, "permitsCovered" | "permitsNew">) =>
    p.permitsCovered + p.permitsNew === 0
      ? noRequirements
        ? t("preview.permitsUnknown")
        : t("preview.permitsNone")
      : t("preview.permits", { covered: p.permitsCovered, fresh: p.permitsNew });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim" />
        <Dialog.Popup className="fixed inset-y-0 right-0 z-40 flex w-[min(760px,100%)] flex-col border-l bg-card shadow-overlay outline-hidden">
          <header className="flex flex-col gap-3 border-border-subtle border-b px-5 pt-4 pb-3">
            <div className="flex items-start justify-between gap-3">
              <Dialog.Title className="font-semibold text-lg">{t("title")}</Dialog.Title>
              <Dialog.Close
                aria-label={t("close")}
                className="grid size-8 place-items-center rounded-lg hover:bg-hover touch:size-10"
              >
                <X className="size-4" />
              </Dialog.Close>
            </div>
            <ol className="flex flex-wrap items-center gap-2" aria-label={t("steps")}>
              {([1, 2, 3] as const).map((n) => (
                <li key={n} className="flex items-center gap-2">
                  {n < step ? (
                    <button
                      type="button"
                      onClick={() => setStep(n)}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-full pr-2 hover:bg-hover"
                    >
                      <span className="grid size-6 place-items-center rounded-full bg-status-ok-dot font-semibold text-tiny text-on-ok">
                        {n}
                      </span>
                      <span className="font-medium text-foreground-2">{t(`step${n}`)}</span>
                    </button>
                  ) : (
                    <>
                      <span
                        aria-current={step === n ? "step" : undefined}
                        className={cn(
                          "grid size-6 place-items-center rounded-full font-semibold text-tiny",
                          n === step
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
                    </>
                  )}
                  {n < 3 && <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />}
                </li>
              ))}
            </ol>
          </header>

          <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
            {step === 1 && creatingMarket && marketOptions && (
              <NewMarketForm
                types={marketOptions.types}
                venues={marketOptions.venues}
                colorUsage={marketOptions.colors.usage}
                suggestedColor={marketOptions.colors.suggested}
                initialName={query.trim()}
                onCreated={marketCreated}
                onCancel={() => setCreatingMarket(false)}
              />
            )}

            {step === 1 && !creatingMarket && (
              <div className="flex flex-col gap-3">
                <div className="relative">
                  <Search
                    aria-hidden
                    className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
                  />
                  <input
                    type="search"
                    // biome-ignore lint/a11y/noAutofocus: the sheet was opened to pick a market, typing starts the search
                    autoFocus
                    value={query}
                    aria-label={t("searchLabel")}
                    placeholder={t("search")}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      const first = shown[0];
                      if (first) {
                        choosePreset(first.id);
                        setStep(2);
                      } else if (canCreateMarket && marketOptions && query.trim() !== "") {
                        setCreatingMarket(true);
                      }
                    }}
                    className="min-h-(--control-h) w-full rounded-lg border border-input bg-card pr-3 pl-9"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {marketTypes.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={typeFilter === ""}
                        onClick={() => setTypeFilter("")}
                        className={cn(
                          CHIP,
                          typeFilter === "" && "border-primary bg-selected font-semibold",
                        )}
                      >
                        {t("allTypes")}
                      </button>
                      {marketTypes.map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={typeFilter === key}
                          onClick={() => setTypeFilter(typeFilter === key ? "" : key)}
                          className={cn(
                            CHIP,
                            typeFilter === key && "border-primary bg-selected font-semibold",
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="inline-flex gap-0.5 rounded-lg border border-input bg-sunken p-0.5">
                    {[thisYear, nextYear].map((y) => (
                      <button
                        key={y}
                        type="button"
                        aria-pressed={plannedYear === y}
                        onClick={() => {
                          if (y === plannedYear) return;
                          setPlannedYear(y);
                          // A market already chosen gets its dates for the newly planned year.
                          if (presetId)
                            seedFrom(
                              all.find((p) => p.id === presetId),
                              y,
                            );
                        }}
                        className="tabular min-h-7 cursor-pointer rounded-md px-2.5 text-small font-medium text-foreground-2 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-card"
                      >
                        {y}
                      </button>
                    ))}
                  </div>
                </div>
                <fieldset className="flex min-w-0 flex-col gap-2">
                  <legend className="mb-2 font-semibold">{t("choosePreset")}</legend>
                  {canCreateMarket && marketOptions && (
                    <button
                      type="button"
                      onClick={() => setCreatingMarket(true)}
                      className="flex items-center gap-3 rounded-lg border border-primary border-dashed px-3 py-2 text-left hover:bg-hover"
                    >
                      <Plus aria-hidden className="size-4 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{t("market.new")}</span>
                        <span className="block text-muted-foreground text-small">
                          {t("market.newHint")}
                        </span>
                      </span>
                    </button>
                  )}
                  <Link
                    href={"/veranstaltungen/neu" as never}
                    className="flex items-center gap-3 rounded-lg border border-dashed px-3 py-2 text-left text-foreground-2 hover:bg-hover hover:text-foreground"
                  >
                    <CalendarPlus aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{t("singleWithoutMarket")}</span>
                    </span>
                  </Link>
                  {shown.length === 0 && (
                    <p className="px-1 py-2 text-muted-foreground">
                      {all.length === 0 ? t("noMarkets") : t("noMatch", { query: query.trim() })}
                    </p>
                  )}
                  {shown.map((p) => (
                    <label
                      key={p.id}
                      className={cn(
                        "flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 hover:bg-hover",
                        presetId === p.id && "border-primary bg-selected",
                      )}
                    >
                      <input
                        type="radio"
                        name="preset"
                        value={p.id}
                        checked={presetId === p.id}
                        onChange={() => {
                          choosePreset(p.id);
                          setStep(2);
                        }}
                        className="mt-1 size-4 shrink-0 accent-(--primary)"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 font-semibold">
                          <MarketMarker color={p.color} typeKey={p.typeKey} />
                          <span className="min-w-0 break-words">{p.name}</span>
                        </span>
                        <span className="block text-muted-foreground text-small">
                          {p.venueName} ·{" "}
                          {p.lastHeldOn
                            ? t("lastHeld", { date: formatDate(p.lastHeldOn, locale) })
                            : t("neverHeld")}
                        </span>
                        <span
                          className={cn(
                            "block text-small",
                            (p.plannedBySeason[plannedYear] ?? 0) > 0
                              ? "text-foreground-2"
                              : "text-muted-foreground",
                          )}
                        >
                          {t("plannedIn", {
                            year: plannedYear,
                            count: p.plannedBySeason[plannedYear] ?? 0,
                          })}
                        </span>
                        <EventTypeTag typeKey={p.typeKey} className="mt-1 sm:hidden">
                          {typeName(p)}
                        </EventTypeTag>
                      </span>
                      <EventTypeTag typeKey={p.typeKey} className="max-sm:hidden">
                        {typeName(p)}
                      </EventTypeTag>
                    </label>
                  ))}
                </fieldset>
              </div>
            )}

            {step === 2 && preset && (
              <>
                {noTasksFor === preset.id && (
                  <p role="status" className="text-muted-foreground text-small">
                    {t("market.noMasterNote")}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {/* biome-ignore lint/a11y/useSemanticElements: a labelled group of toggle buttons */}
                  <div
                    role="group"
                    aria-label={t("mode")}
                    className="inline-flex gap-0.5 rounded-lg border border-input bg-sunken p-0.5"
                  >
                    {(["click", "rule"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={mode === m}
                        onClick={() => setMode(m)}
                        className="min-h-7 cursor-pointer rounded-md px-3 font-medium text-foreground-2 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-card touch:min-h-10"
                      >
                        {t(`modes.${m}`)}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setFirstMonth(monthKey(today))}
                    >
                      {t("today")}
                    </Button>
                    <select
                      aria-label={t("rule.year")}
                      value={firstMonth.slice(0, 4)}
                      onChange={(e) => setFirstMonth(`${e.target.value}-${firstMonth.slice(5, 7)}`)}
                      className="min-h-(--control-h) rounded-lg border border-input bg-card px-2 text-small tabular"
                    >
                      {[thisYear - 1, thisYear, nextYear, nextYear + 1, nextYear + 2].map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="icon"
                      aria-label={t("prevMonths")}
                      onClick={() => setFirstMonth(shiftMonth(firstMonth, -1))}
                    >
                      <ChevronLeft />
                    </Button>
                    <span className="min-w-36 text-center font-semibold">
                      {formatMonth(`${months[0]}-01`, locale)} –{" "}
                      {formatMonth(`${months[2]}-01`, locale)}
                    </span>
                    <Button
                      size="icon"
                      aria-label={t("nextMonths")}
                      onClick={() => setFirstMonth(shiftMonth(firstMonth, 1))}
                    >
                      <ChevronRight />
                    </Button>
                  </div>
                </div>

                {mode === "rule" && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-surface-2 p-3">
                    {ruleSource.kind !== "default" && (
                      <p className="basis-full text-muted-foreground text-small">
                        {ruleSource.kind === "past"
                          ? t("rule.fromPast", {
                              count: ruleSource.dates,
                              season: ruleSource.season,
                            })
                          : t("rule.fromRhythm")}
                        {ruleSource.kind === "rhythm" &&
                          !ruleSource.exact &&
                          ` · ${t("rule.rhythmLoose")}`}
                        {ruleSource.kind === "past" &&
                          !ruleSource.regular &&
                          ` · ${t("rule.irregular", { season: ruleSource.season })}`}
                      </p>
                    )}
                    <select
                      aria-label={t("rule.position")}
                      value={rule.setPos === null ? "every" : rule.setPos}
                      onChange={(e) =>
                        setRule({
                          ...rule,
                          setPos: e.target.value === "every" ? null : Number(e.target.value),
                        })
                      }
                      className="min-h-(--control-h) rounded-lg border border-input bg-card px-2"
                    >
                      {POSITIONS.map((pos) => (
                        <option key={pos ?? "every"} value={pos ?? "every"}>
                          {pos === null
                            ? t("rule.every")
                            : pos === -1
                              ? t("rule.last")
                              : t("rule.nth", { pos: String(pos) })}
                        </option>
                      ))}
                    </select>
                    {/* biome-ignore lint/a11y/useSemanticElements: a labelled group of toggle buttons */}
                    <div
                      role="group"
                      aria-label={t("rule.weekdays")}
                      className="flex flex-wrap gap-1"
                    >
                      {WEEK.map((d) => (
                        <button
                          key={d}
                          type="button"
                          aria-pressed={rule.weekdays.includes(d)}
                          aria-label={longName(d)}
                          onClick={() =>
                            setRule({
                              ...rule,
                              weekdays: rule.weekdays.includes(d)
                                ? rule.weekdays.filter((x) => x !== d)
                                : [...rule.weekdays, d],
                            })
                          }
                          className="grid min-h-(--control-h) min-w-9 cursor-pointer place-items-center rounded-lg border border-input bg-card px-2 font-medium hover:bg-hover aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                        >
                          {shortName(d)}
                        </button>
                      ))}
                    </div>
                    {/* biome-ignore lint/a11y/useSemanticElements: a labelled group of toggle buttons */}
                    <div
                      role="group"
                      aria-label={t("rule.months")}
                      className="flex basis-full flex-wrap gap-1"
                    >
                      {ALL_MONTHS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={rule.months.includes(m)}
                          aria-label={monthName(m)}
                          onClick={() =>
                            setRule({
                              ...rule,
                              months: planRuleMonths(
                                rule.months.includes(m)
                                  ? rule.months.filter((x) => x !== m)
                                  : [...rule.months, m],
                              ),
                            })
                          }
                          className="grid min-h-(--control-h) min-w-11 cursor-pointer place-items-center rounded-lg border border-input bg-card px-2 font-medium hover:bg-hover aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                        >
                          {monthShort(m)}
                        </button>
                      ))}
                    </div>
                    <select
                      aria-label={t("rule.year")}
                      value={rule.year}
                      onChange={(e) => setRule({ ...rule, year: Number(e.target.value) })}
                      className="min-h-(--control-h) rounded-lg border border-input bg-card px-2"
                    >
                      {[nextYear - 1, nextYear, nextYear + 1].map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                    {selected.length > 0 ? (
                      <>
                        <Button
                          variant="outline"
                          onClick={() => applyRule(false)}
                          disabled={rule.months.length === 0 || ruleStart === null}
                        >
                          {t("rule.add")}
                        </Button>
                        <Button
                          variant="default"
                          onClick={() => applyRule(true)}
                          disabled={rule.months.length === 0 || ruleStart === null}
                        >
                          {t("rule.replace")}
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="default"
                        onClick={() => applyRule(true)}
                        disabled={rule.months.length === 0 || ruleStart === null}
                      >
                        {t("rule.apply")}
                      </Button>
                    )}
                    <div className="flex basis-full flex-col gap-0.5 text-small" aria-live="polite">
                      {ruleWords ? (
                        <p className="text-foreground-2">
                          {ruleWords} · {t("rule.yields", { count: ruleDays })}
                        </p>
                      ) : (
                        <p className="text-status-warn">
                          {ruleStart === null ? t("rule.noWeekday") : t("rule.noMonth")}
                        </p>
                      )}
                      {ruleStart !== null && preset.durationDays > 1 && preset.durationDays < 7 && (
                        <p className="text-muted-foreground">
                          {t("rule.duration", {
                            day: longName(ruleStart),
                            count: preset.durationDays,
                            span: `${shortName(ruleStart)}–${shortName((ruleStart + preset.durationDays - 1) % 7)}`,
                          })}
                        </p>
                      )}
                      {otherStart && (
                        <p className="flex items-center gap-1 text-status-warn">
                          <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
                          {t("rule.otherStart", {
                            days: joinNames(pastStarts.map(longName)),
                          })}
                        </p>
                      )}
                      {pastLeftOut > 0 && (
                        <p className="text-muted-foreground">
                          {t("rule.pastLeftOut", { count: pastLeftOut })}
                        </p>
                      )}
                      {selected.length > 0 ? (
                        <p className="text-muted-foreground">
                          {t("rule.replaces", { count: selected.length })}
                        </p>
                      ) : (
                        ruleWords && <p className="text-muted-foreground">{t("rule.notApplied")}</p>
                      )}
                    </div>
                  </div>
                )}

                <fieldset
                  ref={gridRef}
                  onKeyDown={onGridKeyDown}
                  className="m-0 grid min-w-0 gap-x-3 gap-y-4 border-0 p-0 sm:grid-cols-3"
                >
                  <legend className="sr-only">{t("calendarLabel")}</legend>
                  {months.map((month) => (
                    <MonthPicker
                      key={month}
                      month={month}
                      locale={locale}
                      weekdayNames={weekdayNames}
                      weekLabel={t("weekShort")}
                      today={today}
                      selected={selected}
                      holidays={holidays}
                      holidayWeekends={holidayWeekends}
                      venueBusy={venueBusy}
                      spanDays={spanDays}
                      ownDays={ownDays}
                      tabDay={tabDay}
                      onFocusDay={setFocusDay}
                      onToggle={toggle}
                      chosenLabel={(n) => t("chosen", { n })}
                      labels={{
                        busy: t("day.busy"),
                        span: t("day.span"),
                        own: t("day.own"),
                        quiet: (h) =>
                          h.quiet ? tNotes("quiet", quietHoursValues(h.quiet)) : undefined,
                      }}
                    />
                  ))}
                </fieldset>

                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-small">
                  <li className="flex items-center gap-1.5">
                    <span className="grid size-5 place-items-center rounded-md bg-primary font-semibold text-[11px] text-primary-foreground">
                      4
                    </span>
                    {t("legend.selected")}
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="grid size-5 place-items-center rounded-md bg-selected font-semibold text-[11px] text-foreground">
                      5
                    </span>
                    {t("legend.span")}
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="grid size-5 place-items-center rounded-md border-2 border-foreground-2 border-dashed text-[11px]">
                      7
                    </span>
                    {t("legend.own")}
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="font-semibold text-status-critical">3</span>
                    {t("legend.holiday")}
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="relative grid size-5 place-items-center text-[11px]">
                      2
                      <QuietBadge />
                    </span>
                    {tNotes("legendQuiet")}
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="relative grid size-5 place-items-center text-[11px]">
                      5
                      <WeekendBar />
                    </span>
                    {tNotes("legendWeekend")}
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="grid size-5 place-items-center rounded-full border-2 border-status-critical-dot font-semibold text-[11px]">
                      6
                    </span>
                    {t("legend.venueBusy")}
                  </li>
                </ul>
                <p className="touch:hidden text-muted-foreground text-tiny">
                  <Kbd>Shift</Kbd> {t("shiftHint")} · {t("keysHint")}
                </p>
                <div
                  className="flex flex-col gap-1 rounded-lg bg-status-info-bg px-3 py-2 text-status-info"
                  aria-live="polite"
                >
                  <p className="flex flex-wrap items-center gap-x-2">
                    <CalendarDays aria-hidden className="size-4" />
                    <strong>{t("summary", { count: selected.length })}</strong>
                    {selected.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelected([]);
                          setReaded([]);
                          setPastLeftOut(0);
                          setLastClicked(null);
                        }}
                        className={CHIP}
                      >
                        {t("clearAll")}
                      </button>
                    )}
                    {skipped > 0 && <span>· {t("skippedCount", { count: skipped })}</span>}
                    {totalWarnings > 0 && (
                      <span>· {t("warningsCount", { count: totalWarnings })}</span>
                    )}
                    {contextState === "loading" && <span>· {t("context.loading")}</span>}
                  </p>
                  {canMerge && (
                    <label className="flex cursor-pointer items-center gap-2 text-foreground text-small">
                      <input
                        type="checkbox"
                        checked={merge}
                        onChange={(e) => setMerge(e.target.checked)}
                        className="size-4 accent-primary"
                      />
                      {t("merge.label")}
                      {merge && (
                        <span className="text-muted-foreground">
                          · {t("merge.result", { count: plan.length })}
                        </span>
                      )}
                    </label>
                  )}
                  {contextState === "error" && (
                    <p role="alert" className="flex flex-wrap items-center gap-2 text-status-warn">
                      {t("context.failed")}
                      <button type="button" onClick={retryContext} className={CHIP}>
                        {t("context.retry")}
                      </button>
                    </p>
                  )}
                </div>
              </>
            )}

            {step === 3 && preset && (
              <div className="flex flex-col gap-3">
                <p className="text-foreground-2">
                  {t("previewIntro", { name: preset.name, venue: preset.venueName })}
                </p>
                <GenerateNextTimeNotes presetId={preset.id} />
                {firstDate && (
                  <GenerateCatchUp
                    presetId={preset.id}
                    firstDate={firstDate}
                    picked={carry}
                    onChange={setCarry}
                  />
                )}
                {preview.state === "ready" && preview.data.noTemplate && (
                  <p role="status" className="text-muted-foreground text-small">
                    {t("preview.noTemplate")}
                  </p>
                )}
                {noRequirements && (
                  <p
                    role="status"
                    className="flex items-start gap-1.5 rounded-lg bg-status-warn-bg px-3 py-2 text-small text-status-warn"
                  >
                    <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                    <span>
                      {t.rich("preview.noRequirements", {
                        venue: preset.venueName,
                        link: (chunks) => (
                          <a
                            href={`/orte/${preset.venueId}`}
                            target="_blank"
                            rel="noopener"
                            className="font-medium underline underline-offset-2"
                          >
                            {chunks}
                            <span className="sr-only"> {t("warn.newTab")}</span>
                          </a>
                        ),
                      })}
                    </span>
                  </p>
                )}
                {preview.state === "error" && (
                  <p role="alert" className="text-small text-status-warn">
                    {t("preview.failed")}
                  </p>
                )}
                {contextState === "error" && (
                  <p
                    role="alert"
                    className="flex flex-wrap items-center gap-2 text-small text-status-warn"
                  >
                    {t("context.failed")}
                    <button type="button" onClick={retryContext} className={CHIP}>
                      {t("context.retry")}
                    </button>
                  </p>
                )}
                {toCreate.length === 0 && (
                  <p
                    role="status"
                    className="rounded-lg bg-status-info-bg px-3 py-2 text-status-info"
                  >
                    {t("allExist")}
                  </p>
                )}
                {(() => {
                  const previewRow = (day: string) => {
                    const endsOn = endsOnFor(day, lengthOf.get(day) ?? preset.durationDays);
                    const dup = existingOfMarket.get(day);
                    const skippedRow = isSkipped(day);
                    const check = checkOf.get(day);
                    const rowPreview = previewOf.get(day);
                    const dayLabel = formatDateWithWeekday(day, locale);
                    return (
                      <li
                        key={day}
                        className={cn(
                          "grid grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1 border-border-subtle border-b px-3 py-2 last:border-b-0 sm:grid-cols-[11rem_1fr_auto]",
                          skippedRow && "bg-sunken text-muted-foreground",
                        )}
                      >
                        <div className="tabular">
                          <div className={cn("font-semibold", !skippedRow && "text-foreground")}>
                            {dayLabel}
                            {endsOn !== day && ` – ${formatDateWithWeekday(endsOn, locale)}`}
                          </div>
                          <div className="text-muted-foreground text-small">
                            {formatWeek(day, locale)}
                          </div>
                        </div>
                        <div className="col-span-2 row-start-2 flex min-w-0 flex-col gap-1 sm:col-span-1 sm:col-start-2 sm:row-start-1">
                          {dup && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1.5 font-medium text-small",
                                  skippedRow ? "text-foreground-2" : "text-status-warn",
                                )}
                              >
                                <CopyCheck aria-hidden className="size-4 shrink-0" />
                                {skippedRow ? t("dup.exists") : t("dup.addedAgain")}
                              </span>
                              <button
                                type="button"
                                className={CHIP}
                                onClick={() =>
                                  setReaded((list) =>
                                    skippedRow ? [...list, day] : list.filter((d) => d !== day),
                                  )
                                }
                              >
                                {skippedRow ? t("dup.addAnyway") : t("dup.skip")}
                              </button>
                            </div>
                          )}
                          {skippedRow && dup && (
                            <p className="text-small">{t("dup.detail", { name: dup.name })}</p>
                          )}
                          {!skippedRow && (
                            <>
                              <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-small">
                                {rowPreview ? (
                                  <>
                                    <span className="tabular">
                                      {t("preview.tasks", { count: rowPreview.tasks })}
                                    </span>
                                    {rowPreview.dueNow > 0 && (
                                      <span className="inline-flex items-center gap-1 text-status-critical">
                                        <CircleAlert aria-hidden className="size-3.5 shrink-0" />
                                        {t("preview.dueNow", { count: rowPreview.dueNow })}
                                      </span>
                                    )}
                                    <span className="text-foreground-2">
                                      {permitText(rowPreview)}
                                    </span>
                                  </>
                                ) : preview.state === "loading" ? (
                                  <span className="text-muted-foreground">
                                    {t("preview.loading")}
                                  </span>
                                ) : null}
                              </p>
                              {check && (
                                <CandidateNotes
                                  check={check}
                                  state={notesState}
                                  sameMarket={sameMarketOf.get(day)}
                                />
                              )}
                            </>
                          )}
                        </div>
                        <div className="col-start-2 row-start-1 sm:col-start-3">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="touch:size-10"
                            aria-label={t("remove", { date: dayLabel })}
                            onClick={() => {
                              // A merged row stands for every picked day up to its end: remove them all.
                              const gone = (d: string) =>
                                d === day || (mergedIn.has(d) && d > day && d <= endsOn);
                              setSelected((s) => s.filter((d) => !gone(d)));
                              setReaded((r) => r.filter((d) => !gone(d)));
                            }}
                          >
                            <X />
                          </Button>
                        </div>
                      </li>
                    );
                  };
                  // New dates first (UX-042); the ones the market has already are folded away below (also
                  // when added anyway, so the row does not jump). A day that joins the event before it has
                  // no row of its own.
                  const newRows = selected.filter(
                    (d) => !existingOfMarket.has(d) && !mergedIn.has(d),
                  );
                  const dupRows = selected.filter(
                    (d) => existingOfMarket.has(d) && !mergedIn.has(d),
                  );
                  return (
                    <>
                      {newRows.length > 0 && (
                        <ul
                          aria-label={t("preview.newList")}
                          className="overflow-hidden rounded-lg border"
                        >
                          {newRows.map(previewRow)}
                        </ul>
                      )}
                      {dupRows.length > 0 && (
                        <details
                          open={dupsOpen ?? newRows.length === 0}
                          onToggle={(e) => setDupsOpen(e.currentTarget.open)}
                          className="overflow-hidden rounded-lg border"
                        >
                          <summary className="flex cursor-pointer items-center gap-1.5 bg-sunken px-3 py-2 font-medium text-foreground-2 text-small">
                            <CopyCheck aria-hidden className="size-4 shrink-0" />
                            {t("dup.group", { count: dupRows.length })}
                          </summary>
                          <ul aria-label={t("dup.groupLabel")} className="border-t">
                            {dupRows.map(previewRow)}
                          </ul>
                        </details>
                      )}
                    </>
                  );
                })()}
                <p className="text-muted-foreground text-small">{t("previewNote")}</p>
                {error && (
                  <p role="alert" className="text-status-critical">
                    {error}
                  </p>
                )}
              </div>
            )}
          </div>

          <footer className="flex flex-col gap-2 border-border-subtle border-t bg-surface-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div
              className="min-w-0 text-muted-foreground text-small"
              aria-live={step === 3 ? "polite" : undefined}
            >
              {step === 3 && toCreate.length > 0 ? (
                preview.state === "ready" ? (
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <strong className="font-semibold text-foreground">
                      {t("preview.tasks", { count: totals.tasks })}
                    </strong>
                    {totals.dueNow > 0 && (
                      <span className="inline-flex items-center gap-1 text-status-critical">
                        · <CircleAlert aria-hidden className="size-3.5 shrink-0" />
                        {t("preview.dueNow", { count: totals.dueNow })}
                      </span>
                    )}
                    <span>
                      · {permitText({ permitsCovered: totals.covered, permitsNew: totals.fresh })}
                    </span>
                    {skipped > 0 && <span>· {t("skippedCount", { count: skipped })}</span>}
                  </span>
                ) : preview.state === "error" ? null : (
                  t("preview.loading")
                )
              ) : preset ? (
                <span className="block truncate">{`${preset.name} · ${preset.venueName}`}</span>
              ) : null}
            </div>
            <div
              className={cn(
                "flex w-full justify-end gap-2 sm:w-auto",
                step === 1 && creatingMarket && "hidden",
              )}
            >
              {step > 1 && (
                <Button
                  className="max-sm:flex-1"
                  onClick={() => setStep((s) => (s - 1) as 1 | 2)}
                  disabled={pending}
                >
                  {t("back")}
                </Button>
              )}
              {step < 3 ? (
                <Button
                  variant="default"
                  className="max-sm:flex-1"
                  onClick={() => setStep((s) => (s + 1) as 2 | 3)}
                  disabled={!preset || (step === 2 && selected.length === 0)}
                >
                  {t("next")}
                </Button>
              ) : (
                <Button
                  variant="default"
                  className="max-sm:flex-1"
                  onClick={submit}
                  // Not while the existing events load: "Gibt es schon" is only known afterwards.
                  disabled={pending || toCreate.length === 0 || contextState === "loading"}
                  aria-busy={pending}
                >
                  {pending
                    ? t("creating")
                    : plan.length === 0
                      ? t("createNone")
                      : t("create", { count: plan.length })}
                </Button>
              )}
            </div>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Stiller Feiertag marker (FeiertG NW §6): an amber warning badge on the day's top right corner. */
function QuietBadge({ selected = false }: { selected?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -top-1 -right-1 grid size-3.5 place-items-center rounded-full bg-status-warn-bg text-status-warn ring-1 ring-card",
        selected && "ring-primary-foreground",
      )}
    >
      <TriangleAlert className="size-2.5" strokeWidth={2.75} />
    </span>
  );
}

/** Easter or Whitsun weekend (Sa–Mo): a quiet short bar under the day number. */
function WeekendBar({ selected = false }: { selected?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute bottom-0.5 left-1/2 h-0.5 w-3 -translate-x-1/2 rounded-full bg-status-info-dot",
        selected && "bg-primary-foreground/70",
      )}
    />
  );
}

function MonthPicker({
  month,
  locale,
  weekdayNames,
  weekLabel,
  today,
  selected,
  holidays,
  holidayWeekends,
  venueBusy,
  spanDays,
  ownDays,
  tabDay,
  onFocusDay,
  onToggle,
  chosenLabel,
  labels,
}: {
  month: string;
  locale: string;
  weekdayNames: string[];
  weekLabel: string;
  today: string;
  selected: string[];
  holidays: Map<string, Holiday>;
  holidayWeekends: Map<string, HolidayWeekend>;
  /** Days another market or event uses the Ort on. */
  venueBusy: Set<string>;
  /** Later days of a new event (shaded, so the whole span shows). */
  spanDays: Set<string>;
  /** Days this market already has a date on. */
  ownDays: Set<string>;
  /** The one day that is a tab stop (roving tabindex). */
  tabDay: string;
  onFocusDay: (day: string) => void;
  onToggle: (day: string, shift: boolean) => void;
  chosenLabel: (n: number) => string;
  labels: {
    busy: string;
    span: string;
    own: string;
    quiet: (holiday: Holiday) => string | undefined;
  };
}) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = isoDate(y, m, 1);
  const last = isoDate(y, m, daysInMonth(y, m));
  const weeks: string[][] = [];
  for (let d = mondayOf(first); d <= last; d = addDays(d, 7))
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  const chosen = selected.filter((d) => d.startsWith(month)).length;
  return (
    <div className="min-w-0">
      <h3 className="mb-1 font-semibold">
        {formatMonth(first, locale)}{" "}
        <span className="font-normal text-muted-foreground text-tiny">· {chosenLabel(chosen)}</span>
      </h3>
      <table className="w-full table-fixed border-collapse text-center">
        <thead>
          <tr className="text-muted-foreground text-[11px]">
            <th scope="col" className="w-6 font-semibold text-[10px]">
              {weekLabel}
            </th>
            {weekdayNames.map((n) => (
              <th key={n} scope="col" className="font-semibold">
                {n}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              <th scope="row" className="w-6 font-normal text-[10px] text-faint-foreground">
                {isoWeek(week[0] as string).week}
              </th>
              {week.map((day) => {
                if (day < first || day > last) return <td key={day} />;
                const holiday = holidays.get(day);
                const weekend = holidayWeekends.get(day);
                const isSelected = selected.includes(day);
                const busy = venueBusy.has(day);
                const inSpan = !isSelected && spanDays.has(day);
                const own = ownDays.has(day);
                const dow = weekday(day);
                const past = day <= today;
                const name = holiday
                  ? locale === "en"
                    ? holiday.nameEn
                    : holiday.nameDe
                  : undefined;
                // A real holiday is red; the stille Tage that are no holiday (Volkstrauertag, Totensonntag,
                // Heiligabend) only get the warning badge. Warnings never block the selection.
                const dayOff = holiday && !holiday.observance;
                const quiet = holiday ? labels.quiet(holiday) : undefined;
                // Tooltip and screen reader text carry what the markers show (colour alone is not enough).
                const notes = [
                  name,
                  quiet,
                  weekend ? (locale === "en" ? weekend.nameEn : weekend.nameDe) : undefined,
                  busy ? labels.busy : undefined,
                  own ? labels.own : undefined,
                  inSpan ? labels.span : undefined,
                ].filter(Boolean);
                return (
                  <td key={day} className="p-0">
                    <button
                      type="button"
                      disabled={past}
                      data-day={day}
                      tabIndex={day === tabDay ? 0 : -1}
                      aria-pressed={isSelected}
                      title={notes.length > 0 ? notes.join(" · ") : undefined}
                      aria-label={`${formatDateWithWeekday(day, locale)}${notes.length > 0 ? `, ${notes.join(", ")}` : ""}`}
                      onFocus={() => onFocusDay(day)}
                      onClick={(e) => onToggle(day, e.shiftKey)}
                      className={cn(
                        "tabular relative mx-auto grid size-7 cursor-pointer place-items-center rounded-lg text-small hover:bg-hover disabled:cursor-not-allowed disabled:opacity-35 max-sm:size-10",
                        (dow === 6 || dow === 0) && "font-semibold",
                        dayOff && "text-status-critical",
                        inSpan && "bg-selected text-foreground",
                        own && "border-2 border-foreground-2 border-dashed",
                        busy && "rounded-full border-2 border-status-critical-dot border-solid",
                        isSelected &&
                          "bg-primary font-semibold text-primary-foreground hover:bg-primary-hover",
                      )}
                    >
                      {Number(day.slice(8, 10))}
                      {dayOff && (
                        <span
                          aria-hidden
                          className="absolute top-0.5 size-1 rounded-full bg-status-critical-dot"
                        />
                      )}
                      {quiet && <QuietBadge selected={isSelected} />}
                      {weekend && <WeekendBar selected={isSelected} />}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
