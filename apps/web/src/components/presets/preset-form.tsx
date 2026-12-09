"use client";

import {
  checkPresetFields,
  MAX_HEADCOUNT,
  MAX_PRICE_CENTS,
  MAX_STAFFING_ROWS,
  marketShortCodes,
  normalizeMarketShortCode,
  parseMoneyCents,
  type ScheduleKind,
  type StaffingRow,
} from "@marktwerk/core";
import { Plus, Trash2 } from "lucide-react";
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
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MarketColorPicker } from "@/components/ui/market-color-picker";
import { SELECT_CLASS } from "@/components/ui/native-select";
import { Panel, PanelBody } from "@/components/ui/panel";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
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
  "staffing",
  "price",
  "fee",
  "rrule",
];

/** The preset as the page loaded it (plain values, so the page can pass them to this client form). */
export type PresetFormValues = PresetInput;

type Errors = Record<string, string>;

/** Zeitplan parts a Personalbedarf row belongs to (Aufbau / Markt / Abbau). */
const STAFFING_KINDS: readonly ScheduleKind[] = ["setup", "open", "teardown"];

/** One Personalbedarf row as typed (the count stays text until it is checked). */
type StaffingDraftRow = {
  key: string;
  dutyRoleKey: string;
  count: string;
  scheduleKind: ScheduleKind;
};

let staffingKeySeq = 0;
const staffingKey = () => `s${++staffingKeySeq}`;
const toStaffingDraft = (rows: StaffingRow[]): StaffingDraftRow[] =>
  rows.map((row) => ({ ...row, key: staffingKey(), count: String(row.count) }));

/**
 * "Neue Vorlage" / "Vorlage bearbeiten": one page (a preset has more than eight fields). Typed values
 * are checked here with the same rules the server uses; the server's answer is shown next to the field
 * it names. Nothing is cleared on errors. Saving goes back to the list with the Vorschau open.
 */
export function PresetForm({
  edit,
  initial,
  options,
  colorUsage,
  otherMarkets = [],
}: {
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
}) {
  const t = useTranslations("templates.form");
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
  const [staffing, setStaffing] = useState<StaffingDraftRow[]>(() =>
    toStaffingDraft(initial.staffing ?? []),
  );
  const [active, setActive] = useState(initial.active);
  const [color, setColor] = useState<string | null>(initial.color ?? null);
  const [shortCode, setShortCode] = useState(initial.shortCode ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  /** Prices follow the event type's defaults on a new preset until somebody types one. */
  const priceTouched = useRef(editing);
  /** The version the user may overwrite after a conflict: the newest the page has seen. */
  const latestUpdatedAt = useRef(edit?.updatedAt);
  latestUpdatedAt.current = edit?.updatedAt;
  const loadedUpdatedAt = useRef(edit?.updatedAt);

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
    const staffingRows: StaffingRow[] = staffing.map((row) => ({
      dutyRoleKey: row.dutyRoleKey,
      count: /^\d{1,2}$/.test(row.count.trim()) ? Number(row.count) : Number.NaN,
      scheduleKind: row.scheduleKind,
    }));
    if (staffingRows.some((row) => !(row.count >= 0 && row.count <= MAX_HEADCOUNT)))
      found.staffing = "staffing_count";
    else if (
      new Set(staffingRows.map((row) => `${row.dutyRoleKey}|${row.scheduleKind}`)).size !==
      staffingRows.length
    )
      found.staffing = "staffing_duplicate";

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
      staffing: found.staffing ? [] : staffingRows,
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
        : first === "staffing"
          ? staffing[0]
            ? `preset-staffing-${staffing[0].key}-count`
            : "preset-staffing-add"
          : `preset-${first}`;
    document.getElementById(id)?.focus();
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
      focusFirst(Object.keys(built.errors));
      return;
    }
    setErrors({});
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
      router.push(`/vorlagen?vorschau=${id}` as never);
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

  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        submit(false);
      }}
    >
      <p className="rounded-lg border border-border-subtle bg-sunken px-3 py-2 text-small">
        {t("propagationHint")}
      </p>

      <Panel title={t("basics.title")} titleId="preset-basics-title">
        <PanelBody className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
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
          <div className="flex flex-col gap-1.5">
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
          <div className="flex flex-col gap-1.5">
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
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="preset-duration">{t("basics.duration")}</Label>
            <Input
              id="preset-duration"
              inputMode="numeric"
              autoComplete="off"
              maxLength={2}
              required
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="tabular max-w-24"
              {...fieldProps("duration")}
            />
            {fieldError("duration")}
          </div>
          <div className="flex flex-col gap-1.5">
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
              className="max-w-24 font-semibold tracking-wide"
            />
            <p id="preset-shortCode-hint" className="text-faint-foreground text-small">
              {shortCode === ""
                ? t("basics.shortCodeHint", { code: derivedCode })
                : t("basics.shortCodeHintOwn")}
            </p>
            {fieldError("shortCode")}
          </div>
          <MarketColorPicker
            name="preset-color"
            value={color}
            onChange={setColor}
            usage={colorUsage}
            error={fieldError("color")}
          />
          <div className="flex flex-col justify-end gap-1.5">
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
            </label>
            <p id="preset-active-hint" className="text-faint-foreground text-small">
              {t("basics.activeHint")}
            </p>
          </div>
        </PanelBody>
      </Panel>

      <Panel title={t("public.title")} titleId="preset-public-title-heading">
        <PanelBody className="flex flex-col gap-4">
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
              rows={5}
              value={publicText}
              onChange={(e) => setPublicText(e.target.value)}
              className={TEXTAREA_CLASS}
              {...fieldProps("publicText")}
            />
            {fieldError("publicText")}
          </div>
        </PanelBody>
      </Panel>

      <Panel title={t("schedule.title")} titleId="preset-schedule-title">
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
      </Panel>

      <Panel title={t("prices.title")} titleId="preset-prices-title">
        <PanelBody className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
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
          <div className="flex flex-col gap-1.5">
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
            <p className="text-faint-foreground text-small sm:col-span-2">{t("prices.hint")}</p>
          )}
        </PanelBody>
      </Panel>

      <Panel title={t("rhythm.title")} titleId="preset-rhythm-title">
        <PanelBody>
          <RhythmBuilder
            rhythm={rhythm}
            onChange={setRhythm}
            storedRule={initial.rrule}
            durationDays={Number(duration)}
            error={errors.rrule ? message(errors.rrule) : undefined}
          />
        </PanelBody>
      </Panel>

      <Panel title={t("team.title")} titleId="preset-team-title">
        <PanelBody className="flex flex-col gap-4">
          <p className="text-faint-foreground text-small">{t("team.hint")}</p>
          {options.roles.length === 0 ? (
            <p className="text-muted-foreground text-small">{t("team.noRoles")}</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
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
      </Panel>

      <Panel title={t("staffing.title")} titleId="preset-staffing-title">
        <PanelBody className="flex flex-col gap-3">
          <p className="text-faint-foreground text-small">{t("staffing.help")}</p>
          {staffing.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {staffing.map((row, index) => {
                const update = (patch: Partial<StaffingDraftRow>) =>
                  setStaffing(staffing.map((r) => (r.key === row.key ? { ...r, ...patch } : r)));
                const id = `preset-staffing-${row.key}`;
                return (
                  <li key={row.key} className="flex flex-wrap items-end gap-2">
                    <div className="flex min-w-40 flex-1 flex-col gap-1.5">
                      <Label htmlFor={`${id}-role`} className={index > 0 ? "sr-only" : undefined}>
                        {t("staffing.role")}
                      </Label>
                      <select
                        id={`${id}-role`}
                        className={SELECT_CLASS}
                        value={row.dutyRoleKey}
                        onChange={(e) => update({ dutyRoleKey: e.target.value })}
                        {...fieldProps("staffing")}
                      >
                        {options.roles.map((role) => (
                          <option key={role.key} value={role.key}>
                            {roleName(role)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex w-24 flex-col gap-1.5">
                      <Label htmlFor={`${id}-count`} className={index > 0 ? "sr-only" : undefined}>
                        {t("staffing.count")}
                      </Label>
                      <Input
                        id={`${id}-count`}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={MAX_HEADCOUNT}
                        value={row.count}
                        onChange={(e) => update({ count: e.target.value })}
                        className="tabular"
                        {...fieldProps("staffing")}
                      />
                    </div>
                    <div className="flex min-w-32 flex-col gap-1.5">
                      <Label htmlFor={`${id}-kind`} className={index > 0 ? "sr-only" : undefined}>
                        {t("staffing.part")}
                      </Label>
                      <select
                        id={`${id}-kind`}
                        className={SELECT_CLASS}
                        value={row.scheduleKind}
                        onChange={(e) => update({ scheduleKind: e.target.value as ScheduleKind })}
                        {...fieldProps("staffing")}
                      >
                        {STAFFING_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {t(`staffing.kind.${kind}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("staffing.remove", { row: index + 1 })}
                      onClick={() => setStaffing(staffing.filter((r) => r.key !== row.key))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {fieldError("staffing")}
          {options.roles.length === 0 ? (
            <p className="text-muted-foreground text-small">{t("team.noRoles")}</p>
          ) : (
            <div>
              <Button
                id="preset-staffing-add"
                size="sm"
                disabled={staffing.length >= MAX_STAFFING_ROWS}
                onClick={() => {
                  const first = options.roles[0];
                  if (!first) return;
                  setStaffing([
                    ...staffing,
                    {
                      key: staffingKey(),
                      dutyRoleKey: first.key,
                      count: "1",
                      scheduleKind: "open",
                    },
                  ]);
                }}
              >
                <Plus aria-hidden />
                {t("staffing.add")}
              </Button>
            </div>
          )}
        </PanelBody>
      </Panel>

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
      <div className="sticky bottom-0 z-10 -mx-4 -mb-6 flex flex-wrap items-center justify-between gap-3 border-t bg-card px-4 py-3 lg:-mx-7 lg:px-7">
        <p role="alert" className="m-0 text-small text-status-critical">
          {errorCount > 0 ? t("errors.summary", { count: errorCount }) : null}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={pending} onClick={() => router.push("/vorlagen" as never)}>
            {t("cancel")}
          </Button>
          <Button type="submit" variant="default" aria-busy={pending} disabled={pending}>
            {t(editing ? "save" : "create")}
          </Button>
        </div>
      </div>
    </form>
  );
}
