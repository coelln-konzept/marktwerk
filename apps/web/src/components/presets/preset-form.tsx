"use client";

import {
  checkPresetFields,
  MAX_PRICE_CENTS,
  marketShortCodes,
  normalizeMarketShortCode,
  parseMoneyCents,
} from "@marktwerk/core";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { createPresetAction, updatePresetAction } from "@/app/(app)/vorlagen/actions";
import { TEXTAREA_CLASS } from "@/components/event-detail/textarea-class";
import {
  fromScheduleDraft,
  type ScheduleDraftRow,
  ScheduleEditor,
  scheduleDraftIssues,
  toScheduleDraft,
} from "@/components/schedule/schedule-editor";
import { UnsavedBar, useUnsavedGuard } from "@/components/settings/unsaved-guard";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { CollapsiblePanel } from "@/components/ui/collapsible-panel";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MarketColorPicker } from "@/components/ui/market-color-picker";
import { SELECT_CLASS } from "@/components/ui/native-select";
import { PanelBody } from "@/components/ui/panel";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
import { formatMoney } from "@/lib/format";
import { rruleText } from "@/lib/rrule-text";
import type { PresetFormOptions } from "@/server/queries/presets";
import type { PresetInput } from "@/server/services/presets";
import { NO_RHYTHM, type Rhythm, rhythmFromRule, rhythmToRule } from "./rhythm";
import { RhythmBuilder } from "./rhythm-builder";

/** 1250 → "12,50" (de) / "12.50" (en), the way it's typed back in. */
function centsToInput(cents: number, locale: string) {
  const text = (cents / 100).toFixed(2);
  return locale === "en" ? text : text.replace(".", ",");
}

/** Order the fields appear in; the first invalid one gets the focus. */
const FIELD_ORDER = [
  "name",
  "type",
  "venue",
  "duration",
  "shortCode",
  "color",
  "publicTitle",
  "publicText",
  "schedule",
  "price",
  "fee",
  "rrule",
];

/** The form's sections, top to bottom. */
const SECTIONS = ["basics", "public", "schedule", "prices", "rhythm", "team"] as const;
type Section = (typeof SECTIONS)[number];

/** The section a field (or error key) lives in. */
function sectionOf(field: string): Section {
  if (field === "publicTitle" || field === "publicText") return "public";
  if (field === "schedule") return "schedule";
  if (field === "price" || field === "fee") return "prices";
  if (field === "rrule") return "rhythm";
  if (field.startsWith("duty.")) return "team";
  return "basics";
}

/** The preset as the page loaded it (plain values, so the page can pass them to this client form). */
export type PresetFormValues = PresetInput;

type Errors = Record<string, string>;

type PresetFormProps = {
  /** Set when editing: the preset and its `updated_at` (ISO) as loaded, for the concurrency check. */
  edit?: { id: string; updatedAt: string };
  initial: PresetFormValues;
  options: PresetFormOptions;
  /** Colour key → names of the other active markets using it (legend of the colour picker). */
  colorUsage: Record<string, string[]>;
  /**
   * The other non-archived markets with their own Kürzel: for the derived code shown in the hint (the
   * same one the Kalender shows) and the "already taken" check among the active ones.
   */
  otherMarkets?: { id: string; name: string; shortCode: string | null; active: boolean }[];
  /**
   * Inside Einstellungen → Bibliothek (the market's Stammdaten tab): saving stays on the page (search,
   * Art filter and tab are kept) and "Verwerfen" puts the saved values back instead of leaving.
   */
  embedded?: boolean;
};

/**
 * "Neue Vorlage" / "Vorlage bearbeiten": one page (a preset has more than eight fields). Typed values
 * are checked here with the same rules the server uses; the server's answer is shown next to the field
 * it names. Nothing is cleared on errors. Standalone, saving goes to the market in the Bibliothek;
 * `embedded`, it saves in place. Leaving with unsaved changes (a link, another market in the list) asks
 * first (UX-002).
 */
export function PresetForm(props: PresetFormProps) {
  // "Verwerfen" in the embedded form starts the fields over from the values the page has now.
  const [resetCount, setResetCount] = useState(0);
  return (
    <PresetFormFields key={resetCount} {...props} onDiscard={() => setResetCount((n) => n + 1)} />
  );
}

function PresetFormFields({
  edit,
  initial,
  options,
  colorUsage,
  otherMarkets = [],
  embedded = false,
  onDiscard,
}: PresetFormProps & { onDiscard: () => void }) {
  const t = useTranslations("templates.form");
  const tTemplates = useTranslations("templates");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const router = useRouter();
  const { showToast } = useShell();
  const editing = edit !== undefined;
  const [pending, startTransition] = useTransition();

  const [name, setName] = useState(initial.name);
  const [typeId, setTypeId] = useState(initial.eventTypeId);
  const [venueId, setVenueId] = useState(initial.venueId);
  const [duration, setDuration] = useState(String(initial.durationDays));
  const [publicTitle, setPublicTitle] = useState(initial.publicTitle ?? "");
  const [publicText, setPublicText] = useState(initial.publicText ?? "");
  const [schedule, setSchedule] = useState<ScheduleDraftRow[]>(() =>
    toScheduleDraft(initial.schedule),
  );
  const [price, setPrice] = useState(centsToInput(initial.pricePerMCents, locale));
  const [fee, setFee] = useState(centsToInput(initial.bookingFeeCents, locale));
  const [rhythm, setRhythm] = useState<Rhythm>(editing ? rhythmFromRule(initial.rrule) : NO_RHYTHM);
  const [duties, setDuties] = useState<Record<string, string>>(initial.defaultDuties);
  const [active, setActive] = useState(initial.active);
  const [color, setColor] = useState<string | null>(initial.color ?? null);
  const [shortCode, setShortCode] = useState(initial.shortCode ?? "");
  const [errors, setErrors] = useState<Errors>({});
  /** Editing opens with Grunddaten open and the rest shut (summaries only); a new market opens them all. */
  const [openSections, setOpenSections] = useState<ReadonlySet<Section>>(
    () => new Set(editing ? ["basics"] : SECTIONS),
  );
  const sectionProps = (section: Section) => ({
    open: openSections.has(section),
    onOpenChange: (open: boolean) =>
      setOpenSections((prev) => {
        const next = new Set(prev);
        if (open) next.add(section);
        else next.delete(section);
        return next;
      }),
  });
  /** Opens the sections holding these fields (errors), so nothing invalid stays folded away. */
  function openSectionsOf(fields: string[]) {
    setOpenSections((prev) => new Set([...prev, ...fields.map(sectionOf)]));
  }
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  /** Prices follow the event type's defaults on a new preset until somebody types one. */
  const priceTouched = useRef(editing);
  /** The version the user may overwrite after a conflict: the newest the page has seen. */
  const latestUpdatedAt = useRef(edit?.updatedAt);
  latestUpdatedAt.current = edit?.updatedAt;
  const loadedUpdatedAt = useRef(edit?.updatedAt);

  /** Everything typed, to tell whether there is something to lose. */
  const snapshot = JSON.stringify([
    name,
    typeId,
    venueId,
    duration,
    publicTitle,
    publicText,
    fromScheduleDraft(schedule),
    price,
    fee,
    rhythm,
    Object.entries(duties).filter(([, id]) => id !== ""),
    active,
    color,
    shortCode,
  ]);
  /** The snapshot as loaded or last saved. */
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot);
  const dirty = snapshot !== savedSnapshot;
  const guard = useUnsavedGuard(dirty && !pending);

  /** The Kürzel the market gets from its name while the field is empty (as the Kalender would show it). */
  const selfId = edit?.id ?? "";
  const derivedCode =
    marketShortCodes([
      ...otherMarkets.filter((m) => m.id !== selfId),
      { id: selfId, name: name.trim(), shortCode: null },
    ]).get(selfId) ?? "";

  const message = (code: string) =>
    code === NETWORK_ERROR
      ? tErrors("network")
      : t.has(`errors.${code}` as never)
        ? t(`errors.${code}` as never)
        : t("errors.generic");

  function chooseType(id: string) {
    setTypeId(id);
    const type = options.types.find((x) => x.id === id);
    if (!priceTouched.current && type) {
      if (type.defaultPricePerMCents !== null)
        setPrice(centsToInput(type.defaultPricePerMCents, locale));
      if (type.defaultBookingFeeCents !== null)
        setFee(centsToInput(type.defaultBookingFeeCents, locale));
    }
  }

  /** Form state → service input, or the errors that keep it from being one. */
  function build(): { input: PresetInput } | { errors: Errors } {
    const found: Errors = {};
    const pricePerMCents = parseMoneyCents(price, MAX_PRICE_CENTS);
    if (pricePerMCents === null) found.price = "invalid_price";
    const bookingFeeCents = parseMoneyCents(fee, MAX_PRICE_CENTS);
    if (bookingFeeCents === null) found.fee = "invalid_fee";
    const durationDays = /^\d{1,2}$/.test(duration.trim()) ? Number(duration) : Number.NaN;
    if (!Number.isInteger(durationDays)) found.duration = "invalid_duration";
    const rrule = rhythmToRule(rhythm, initial.rrule);
    if (rrule === undefined) found.rrule = "rrule_empty";
    if (!typeId) found.type = "invalid_type";
    if (!venueId) found.venue = "invalid_venue";
    const code = normalizeMarketShortCode(shortCode);
    if (
      code !== null &&
      active &&
      otherMarkets.some((m) => m.id !== selfId && m.active && m.shortCode === code)
    )
      found.shortCode = "short_code_taken";

    const input: PresetInput = {
      name: name.trim(),
      eventTypeId: typeId,
      venueId,
      durationDays,
      publicTitle: publicTitle.trim() === "" ? null : publicTitle.trim(),
      publicText: publicText.trim() === "" ? null : publicText.trim(),
      schedule: fromScheduleDraft(schedule),
      pricePerMCents: pricePerMCents ?? 0,
      bookingFeeCents: bookingFeeCents ?? 0,
      rrule: rrule ?? null,
      defaultDuties: Object.fromEntries(Object.entries(duties).filter(([, id]) => id !== "")),
      active,
      color,
      shortCode: code,
    };
    // The same rules the server applies; parse problems found above come first.
    for (const issue of checkPresetFields({
      ...input,
      durationDays: Number.isInteger(durationDays) ? durationDays : 1,
    })) {
      if (!found[issue.field]) found[issue.field] = issue.code;
    }
    return Object.keys(found).length > 0 ? { errors: found } : { input };
  }

  function focusFirst(fields: string[]) {
    const first =
      FIELD_ORDER.find((f) => fields.includes(f)) ?? fields.find((f) => f.startsWith("duty."));
    if (!first) return;
    const id = first.startsWith("duty.")
      ? `preset-duty-${first.slice(5)}`
      : first === "schedule"
        ? scheduleFocusId()
        : `preset-${first}`;
    openSectionsOf(fields);
    // The section may have been shut: focus once it is rendered open.
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }

  /** The first Zeitplan row with an issue, or "Zeile hinzufügen" when a row is missing. */
  function scheduleFocusId() {
    const days = /^\d{1,2}$/.test(duration.trim()) ? Number(duration) : 1;
    const row = scheduleDraftIssues(schedule, days).find((issue) => issue.row !== null)?.row;
    const key = row != null ? schedule[row]?.key : undefined;
    return key ? `preset-schedule-${key}-audience` : "preset-schedule-add";
  }

  function submit(overwrite: boolean) {
    setFormError(null);
    const built = build();
    if ("errors" in built) {
      setErrors(built.errors);
      setConflict(false);
      openSectionsOf(Object.keys(built.errors));
      focusFirst(Object.keys(built.errors));
      return;
    }
    setErrors({});
    const sent = snapshot;
    startTransition(async () => {
      const expected = (overwrite ? latestUpdatedAt.current : loadedUpdatedAt.current) ?? "";
      const result = edit
        ? await callAction(() => updatePresetAction(edit.id, built.input, expected))
        : await callAction(() => createPresetAction(built.input));
      if (!result.ok) {
        if (result.error === "conflict") {
          setConflict(true);
          return;
        }
        setConflict(false);
        if ("field" in result && result.field && result.field !== "form") {
          setErrors({ [result.field]: result.error });
          focusFirst([result.field]);
        } else {
          setFormError(result.error);
        }
        return;
      }
      const id = edit ? edit.id : (result.data as { id: string }).id;
      const changed = edit ? (result.data as { changed: boolean }).changed : true;
      showToast({ message: changed ? t(edit ? "saved" : "created") : t("unchanged") });
      setConflict(false);
      setSavedSnapshot(sent);
      if (edit && embedded) {
        // Saved in place: the next save checks against this version (the action refreshed the page).
        const { updatedAt } = result.data as { updatedAt: string };
        loadedUpdatedAt.current = updatedAt;
        latestUpdatedAt.current = updatedAt;
        return;
      }
      router.push(`/einstellungen/bibliothek?markt=${id}` as never);
    });
  }

  const fieldProps = (field: string) =>
    errors[field]
      ? { "aria-invalid": true as const, "aria-describedby": `preset-${field}-error` }
      : {};
  const fieldError = (field: string) =>
    errors[field] ? (
      <p id={`preset-${field}-error`} className="text-small text-status-critical">
        {message(errors[field])}
      </p>
    ) : null;

  const errorCount = Object.keys(errors).length;

  const roleName = (role: { nameDe: string; nameEn: string }) =>
    locale === "en" ? role.nameEn : role.nameDe;
  const typeName = (type: { nameDe: string; nameEn: string }) =>
    locale === "en" ? type.nameEn : type.nameDe;

  // One-line summaries for shut sections.
  const chosenType = options.types.find((x) => x.id === typeId);
  const chosenVenue = options.venues.find((x) => x.id === venueId);
  const days = /^\d{1,2}$/.test(duration.trim()) ? Number(duration) : null;
  const priceCents = parseMoneyCents(price, MAX_PRICE_CENTS);
  const feeCents = parseMoneyCents(fee, MAX_PRICE_CENTS);
  const rule = rhythmToRule(rhythm, initial.rrule);
  const scheduleCount = fromScheduleDraft(schedule).length;
  const team = options.roles.flatMap((role) => {
    const person = options.staff.find((s) => s.id === duties[role.key]);
    return person ? [`${roleName(role)}: ${person.name}`] : [];
  });
  const summaries: Record<Section, string> = {
    basics: [
      chosenType ? typeName(chosenType) : null,
      chosenVenue?.name,
      days !== null ? tTemplates("duration", { days }) : null,
      shortCode || derivedCode || null,
    ]
      .filter(Boolean)
      .join(" · "),
    public: publicTitle.trim() || publicText.trim() || t("summary.none"),
    schedule:
      scheduleCount > 0 ? t("summary.scheduleRows", { count: scheduleCount }) : t("summary.none"),
    prices: [
      priceCents !== null
        ? tTemplates("perMeter", { price: formatMoney(priceCents, locale) })
        : price,
      t("summary.fee", { fee: feeCents !== null ? formatMoney(feeCents, locale) : fee }),
    ].join(" · "),
    rhythm: rule ? rruleText(rule, locale) : t("summary.noRule"),
    team: team.length > 0 ? team.join(" · ") : t("summary.noTeam"),
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit(false);
      }}
    >
      {editing && (
        <p className="rounded-lg border border-border-subtle bg-sunken px-3 py-2 text-small">
          {t("propagationHint")}
        </p>
      )}

      <CollapsiblePanel
        title={t("basics.title")}
        titleId="preset-basics-title"
        summary={summaries.basics}
        {...sectionProps("basics")}
      >
        <PanelBody className="grid gap-x-4 gap-y-3 sm:grid-cols-12">
          <div className="flex flex-col gap-1.5 sm:col-span-7">
            <Label htmlFor="preset-name">{t("basics.name")}</Label>
            <Input
              id="preset-name"
              autoComplete="off"
              required
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
              {...fieldProps("name")}
            />
            {fieldError("name")}
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-5">
            <Label htmlFor="preset-type">{t("basics.type")}</Label>
            <select
              id="preset-type"
              className={SELECT_CLASS}
              required
              value={typeId}
              onChange={(e) => chooseType(e.target.value)}
              {...fieldProps("type")}
            >
              {typeId === "" && <option value="">{t("basics.choose")}</option>}
              {options.types.map((type) => (
                <option key={type.id} value={type.id}>
                  {typeName(type)}
                  {type.retired ? ` ${t("basics.retired")}` : ""}
                </option>
              ))}
            </select>
            {fieldError("type")}
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-7">
            <Label htmlFor="preset-venue">{t("basics.venue")}</Label>
            <select
              id="preset-venue"
              className={SELECT_CLASS}
              required
              value={venueId}
              onChange={(e) => setVenueId(e.target.value)}
              {...fieldProps("venue")}
            >
              {venueId === "" && <option value="">{t("basics.choose")}</option>}
              {options.venues.map((place) => (
                <option key={place.id} value={place.id}>
                  {place.name}, {place.city}
                  {place.retired ? ` ${t("basics.retired")}` : ""}
                </option>
              ))}
            </select>
            {fieldError("venue")}
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="preset-duration">{t("basics.duration")}</Label>
            <Input
              id="preset-duration"
              inputMode="numeric"
              autoComplete="off"
              maxLength={2}
              required
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="tabular"
              {...fieldProps("duration")}
            />
            {fieldError("duration")}
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-3">
            <Label htmlFor="preset-shortCode" optional>
              {t("basics.shortCode")}
            </Label>
            <Input
              id="preset-shortCode"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={4}
              placeholder={derivedCode}
              value={shortCode}
              onChange={(e) =>
                setShortCode(e.target.value.replace(/\s+/g, "").toLocaleUpperCase("de-DE"))
              }
              aria-describedby={
                errors.shortCode
                  ? "preset-shortCode-error preset-shortCode-hint"
                  : "preset-shortCode-hint"
              }
              aria-invalid={errors.shortCode ? true : undefined}
              className="font-semibold tracking-wide"
            />
            <p id="preset-shortCode-hint" className="text-faint-foreground text-small">
              {shortCode === ""
                ? t("basics.shortCodeHint", { code: derivedCode })
                : t("basics.shortCodeHintOwn")}
            </p>
            {fieldError("shortCode")}
          </div>
          <div className="sm:col-span-5">
            <MarketColorPicker
              name="preset-color"
              value={color}
              onChange={setColor}
              usage={colorUsage}
              error={fieldError("color")}
            />
          </div>
          <div className="flex flex-col justify-end gap-1.5 sm:col-span-7">
            <label
              htmlFor="preset-active"
              className="flex min-h-(--control-h) cursor-pointer items-center gap-2 text-small"
            >
              <input
                id="preset-active"
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                aria-describedby="preset-active-hint"
                className="size-4 shrink-0 accent-primary"
              />
              <span className="font-medium">{t("basics.active")}</span>
              <span id="preset-active-hint" className="text-faint-foreground">
                {t("basics.activeHint")}
              </span>
            </label>
          </div>
        </PanelBody>
      </CollapsiblePanel>

      <CollapsiblePanel
        title={t("public.title")}
        titleId="preset-public-title-heading"
        summary={summaries.public}
        {...sectionProps("public")}
      >
        <PanelBody className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="preset-publicTitle" optional>
              {t("public.publicTitle")}
            </Label>
            <Input
              id="preset-publicTitle"
              autoComplete="off"
              value={publicTitle}
              onChange={(e) => setPublicTitle(e.target.value)}
              {...fieldProps("publicTitle")}
            />
            {fieldError("publicTitle")}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="preset-publicText" optional>
              {t("public.publicText")}
            </Label>
            <textarea
              id="preset-publicText"
              rows={3}
              value={publicText}
              onChange={(e) => setPublicText(e.target.value)}
              className={TEXTAREA_CLASS}
              {...fieldProps("publicText")}
            />
            {fieldError("publicText")}
          </div>
        </PanelBody>
      </CollapsiblePanel>

      <CollapsiblePanel
        title={t("schedule.title")}
        titleId="preset-schedule-title"
        summary={summaries.schedule}
        {...sectionProps("schedule")}
      >
        <PanelBody className="flex flex-col gap-3">
          <ScheduleEditor
            value={schedule}
            onChange={setSchedule}
            durationDays={/^\d{1,2}$/.test(duration.trim()) ? Number(duration) : 1}
            showErrors={Boolean(errors.schedule)}
            idPrefix="preset-schedule"
          />
          {fieldError("schedule")}
        </PanelBody>
      </CollapsiblePanel>

      <CollapsiblePanel
        title={t("prices.title")}
        titleId="preset-prices-title"
        summary={summaries.prices}
        {...sectionProps("prices")}
      >
        <PanelBody className="flex flex-wrap gap-x-4 gap-y-3">
          <div className="flex w-44 flex-col gap-1.5">
            <Label htmlFor="preset-price">{t("prices.price")}</Label>
            <div className="relative">
              <Input
                id="preset-price"
                inputMode="decimal"
                autoComplete="off"
                value={price}
                onChange={(e) => {
                  priceTouched.current = true;
                  setPrice(e.target.value);
                }}
                className="tabular pr-14"
                {...fieldProps("price")}
              />
              <span className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-small">
                {t("prices.perMeter")}
              </span>
            </div>
            {fieldError("price")}
          </div>
          <div className="flex w-36 flex-col gap-1.5">
            <Label htmlFor="preset-fee">{t("prices.fee")}</Label>
            <div className="relative">
              <Input
                id="preset-fee"
                inputMode="decimal"
                autoComplete="off"
                value={fee}
                onChange={(e) => {
                  priceTouched.current = true;
                  setFee(e.target.value);
                }}
                className="tabular pr-8"
                {...fieldProps("fee")}
              />
              <span className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-small">
                €
              </span>
            </div>
            {fieldError("fee")}
          </div>
          {!editing && (
            <p className="basis-full text-faint-foreground text-small">{t("prices.hint")}</p>
          )}
        </PanelBody>
      </CollapsiblePanel>

      <CollapsiblePanel
        title={t("rhythm.title")}
        titleId="preset-rhythm-title"
        summary={summaries.rhythm}
        {...sectionProps("rhythm")}
      >
        <PanelBody>
          <RhythmBuilder
            rhythm={rhythm}
            onChange={setRhythm}
            storedRule={initial.rrule}
            durationDays={Number(duration)}
            error={errors.rrule ? message(errors.rrule) : undefined}
          />
        </PanelBody>
      </CollapsiblePanel>

      <CollapsiblePanel
        title={t("team.title")}
        titleId="preset-team-title"
        summary={summaries.team}
        {...sectionProps("team")}
      >
        <PanelBody className="flex flex-col gap-3">
          <p className="text-faint-foreground text-small">{t("team.hint")}</p>
          {options.roles.length === 0 ? (
            <p className="text-muted-foreground text-small">{t("team.noRoles")}</p>
          ) : (
            <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
              {options.roles.map((role) => (
                <div key={role.key} className="flex flex-col gap-1.5">
                  <Label htmlFor={`preset-duty-${role.key}`} optional>
                    {roleName(role)}
                  </Label>
                  <select
                    id={`preset-duty-${role.key}`}
                    className={SELECT_CLASS}
                    value={duties[role.key] ?? ""}
                    onChange={(e) => setDuties({ ...duties, [role.key]: e.target.value })}
                    {...fieldProps(`duty.${role.key}`)}
                  >
                    <option value="">{t("team.nobody")}</option>
                    {options.staff.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                        {person.retired ? ` ${t("team.retired")}` : ""}
                      </option>
                    ))}
                  </select>
                  {fieldError(`duty.${role.key}`)}
                </div>
              ))}
            </div>
          )}
        </PanelBody>
      </CollapsiblePanel>

      {formError && (
        <p role="alert" className="text-small text-status-critical">
          {message(formError)}
        </p>
      )}
      {conflict && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-lg border border-status-warn bg-status-warn-bg px-3 py-2.5 text-small"
        >
          <p>{t("conflict.text")}</p>
          <div>
            <Button size="sm" disabled={pending} onClick={() => submit(true)}>
              {t("conflict.overwrite")}
            </Button>
          </div>
        </div>
      )}

      {/* Sticky: the form is about 2500 px long, Speichern and the error count stay in reach. */}
      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="m-0 text-small text-status-critical">
            {errorCount > 0 ? t("errors.summary", { count: errorCount }) : null}
          </p>
          {dirty && errorCount === 0 && (
            <span className="text-small text-status-warn">{t("unsaved.notice")}</span>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {embedded ? (
            <Button disabled={pending || !dirty} onClick={onDiscard}>
              {t("discard")}
            </Button>
          ) : (
            <Button
              disabled={pending}
              onClick={() =>
                router.push(
                  (edit
                    ? `/einstellungen/bibliothek?markt=${edit.id}`
                    : "/einstellungen/bibliothek") as never,
                )
              }
            >
              {t("cancel")}
            </Button>
          )}
          <Button type="submit" variant="default" aria-busy={pending} disabled={pending}>
            {t(editing ? "save" : "create")}
          </Button>
        </div>
      </div>
      {guard.pendingHref && (
        <UnsavedBar
          href={guard.pendingHref}
          message={t("unsaved.leave")}
          discardLabel={t("unsaved.discard")}
          keepLabel={t("unsaved.keepEditing")}
          onKeep={guard.clear}
        />
      )}
    </form>
  );
}
