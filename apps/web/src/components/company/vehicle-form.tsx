"use client";

import { businessDate, parseWholeNumber } from "@marktwerk/core";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { createVehicleAction, updateVehicleAction } from "@/app/(app)/firma/actions";
import { TEXTAREA_CLASS } from "@/components/event-detail/textarea-class";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { FORM_SECTION, FORM_SECTION_TITLE } from "@/components/ui/form-section";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DiscardBar, useBeforeUnload } from "@/components/ui/leave-guard";
import { Panel, PanelBody, PanelFooter } from "@/components/ui/panel";
import { callAction } from "@/lib/call-action";
import { cn } from "@/lib/utils";
import { FieldError, FormErrorSummary, useFieldErrors } from "./field-errors";
import { useErrorText } from "./shared";

export type VehicleFormValues = {
  name: string;
  plate: string;
  make: string | null;
  model: string | null;
  vin: string | null;
  firstRegistrationOn: string | null;
  grossWeightKg: number | null;
  odometerKm: number | null;
  odometerRecordedOn: string | null;
  insurer: string | null;
  policyNumber: string | null;
  notes: string | null;
};

export const EMPTY_VEHICLE: VehicleFormValues = {
  name: "",
  plate: "",
  make: null,
  model: null,
  vin: null,
  firstRegistrationOn: null,
  grossWeightKg: null,
  odometerKm: null,
  odometerRecordedOn: null,
  insurer: null,
  policyNumber: null,
  notes: null,
};

const FIELD_OF: Record<string, string> = {
  invalid_name: "name",
  invalid_plate: "plate",
  plate_required: "plate",
  plate_taken: "plate",
  invalid_vin: "vin",
  vin_taken: "vin",
  invalid_date: "firstRegistration",
  future_date: "firstRegistration",
  invalid_weight: "weight",
  invalid_odometer: "odometer",
  invalid_text: "notes",
};

/** Field order of the form: the first field with an error gets the focus. */
const ORDER = [
  "name",
  "plate",
  "vin",
  "firstRegistration",
  "weight",
  "odometer",
  "odometerOn",
  "notes",
] as const;

/** The plate as the server stores it ("k - mw 123" → "K-MW 123"), for the check before sending. */
const normalizePlate = (value: string) =>
  value
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase()
    .replace(/\s*-\s*/g, "-");
const PLATE = /^[A-ZÄÖÜ0-9][A-ZÄÖÜ0-9 -]{1,14}$/;
const VIN = /^[A-HJ-NPR-Z0-9]{11,17}$/;

/**
 * "Fahrzeug anlegen" and "Fahrzeug bearbeiten": a page (more than eight fields). Weight and kilometres are
 * typed as whole numbers; the odometer date defaults to today on the server when only the km are given.
 */
export function VehicleForm({
  vehicleId,
  initial,
}: {
  /** Set when editing; without it the form creates a vehicle. */
  vehicleId?: string;
  initial: VehicleFormValues;
}) {
  const t = useTranslations("company");
  const tf = useTranslations("company.vehicleForm");
  const router = useRouter();
  const { showToast } = useShell();
  const errorText = useErrorText();
  const [pending, startTransition] = useTransition();
  const uid = useId();
  const editing = vehicleId !== undefined;

  const [name, setName] = useState(initial.name);
  const [plate, setPlate] = useState(initial.plate);
  const [make, setMake] = useState(initial.make ?? "");
  const [model, setModel] = useState(initial.model ?? "");
  const [vin, setVin] = useState(initial.vin ?? "");
  const [firstRegistration, setFirstRegistration] = useState(initial.firstRegistrationOn ?? "");
  const [weight, setWeight] = useState(initial.grossWeightKg?.toString() ?? "");
  const [odometer, setOdometer] = useState(initial.odometerKm?.toString() ?? "");
  const [odometerOn, setOdometerOn] = useState(initial.odometerRecordedOn ?? "");
  const [insurer, setInsurer] = useState(initial.insurer ?? "");
  const [policy, setPolicy] = useState(initial.policyNumber ?? "");
  const [notes, setNotes] = useState(initial.notes ?? "");
  const [leaving, setLeaving] = useState(false);

  // Unsaved changes (UX-002): the browser asks on close/reload, "Abbrechen" asks inline.
  const dirty =
    name !== initial.name ||
    plate !== initial.plate ||
    make !== (initial.make ?? "") ||
    model !== (initial.model ?? "") ||
    vin !== (initial.vin ?? "") ||
    firstRegistration !== (initial.firstRegistrationOn ?? "") ||
    weight !== (initial.grossWeightKg?.toString() ?? "") ||
    odometer !== (initial.odometerKm?.toString() ?? "") ||
    odometerOn !== (initial.odometerRecordedOn ?? "") ||
    insurer !== (initial.insurer ?? "") ||
    policy !== (initial.policyNumber ?? "") ||
    notes !== (initial.notes ?? "");
  useBeforeUnload(dirty && !pending);

  const f = (key: string) => `${uid}-${key}`;
  const { errors, show, clear, invalid } = useFieldErrors(f);

  function whole(text: string): number | null | undefined {
    const value = text.trim();
    if (value === "") return null;
    return parseWholeNumber(value) ?? undefined;
  }

  function cancel() {
    if (dirty) setLeaving(true);
    else router.push(backHref as never);
  }

  function submit() {
    clear();
    setLeaving(false);
    // Every wrong field is answered on the spot, at the field (no round trip); the first one gets the focus.
    const today = businessDate();
    const found: Record<string, string> = {};
    if (name.trim() === "") found.name = errorText("invalid_name");
    if (plate.trim() === "") found.plate = errorText("plate_required");
    else if (!PLATE.test(normalizePlate(plate))) found.plate = errorText("invalid_plate");
    const vinText = vin.replace(/\s+/g, "").toUpperCase();
    if (vinText !== "" && !VIN.test(vinText)) found.vin = errorText("invalid_vin");
    if (firstRegistration && firstRegistration > today)
      found.firstRegistration = errorText("future_date");
    const grossWeightKg = whole(weight);
    if (grossWeightKg === undefined || grossWeightKg === 0)
      found.weight = errorText("invalid_weight");
    const odometerKm = whole(odometer);
    if (odometerKm === undefined) found.odometer = errorText("invalid_odometer");
    if (odometerOn && odometerOn > today) found.odometerOn = errorText("future_date");
    if (Object.keys(found).length > 0) return show(found, ORDER);

    const input = {
      name,
      plate,
      make: make || null,
      model: model || null,
      vin: vin || null,
      firstRegistrationOn: firstRegistration || null,
      grossWeightKg: grossWeightKg ?? null,
      odometerKm: odometerKm ?? null,
      odometerRecordedOn: odometerOn || null,
      insurer: insurer || null,
      policyNumber: policy || null,
      notes: notes || null,
    };
    startTransition(async () => {
      const result = await callAction(async () =>
        editing ? await updateVehicleAction(vehicleId, input) : await createVehicleAction(input),
      );
      if (!result.ok) {
        const field = FIELD_OF[result.error] ?? "form";
        show({ [field]: errorText(result.error) }, ORDER);
        if (result.error === "not_found" && editing) router.push("/firma/fahrzeuge" as never);
        return;
      }
      const id = "id" in result.data ? result.data.id : vehicleId;
      if (editing && "changed" in result.data && !result.data.changed) {
        showToast({ message: tf("unchanged") });
      } else {
        showToast({ message: tf(editing ? "saved" : "created", { name: name.trim() }) });
      }
      router.push(`/firma/fahrzeuge/${id}` as never);
    });
  }

  const cell = "flex flex-col gap-1.5";
  const hint = "text-faint-foreground text-small";
  const backHref = editing ? `/firma/fahrzeuge/${vehicleId}` : "/firma/fahrzeuge";

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Panel>
        <PanelBody className="flex flex-col gap-6">
          <fieldset className={FORM_SECTION}>
            <legend className={FORM_SECTION_TITLE}>{tf("basics")}</legend>
            <div className="grid gap-4 sm:grid-cols-6">
              <div className={cn(cell, "sm:col-span-3")}>
                <Label htmlFor={f("name")}>{tf("name")}</Label>
                <Input
                  id={f("name")}
                  value={name}
                  maxLength={120}
                  required
                  autoComplete="off"
                  placeholder={tf("nameHint")}
                  onChange={(e) => setName(e.target.value)}
                  {...invalid("name")}
                />
                <FieldError id={f("name")} text={errors.name} />
              </div>
              <div className={cn(cell, "sm:col-span-3")}>
                <Label htmlFor={f("plate")}>{tf("plate")}</Label>
                <Input
                  id={f("plate")}
                  value={plate}
                  maxLength={15}
                  required
                  autoComplete="off"
                  className="uppercase"
                  onChange={(e) => setPlate(e.target.value)}
                  onBlur={() => plate.trim() && setPlate(normalizePlate(plate))}
                  {...invalid("plate")}
                />
                <FieldError id={f("plate")} text={errors.plate} />
              </div>
              <div className={cn(cell, "sm:col-span-3")}>
                <Label htmlFor={f("make")} optional>
                  {tf("make")}
                </Label>
                <Input
                  id={f("make")}
                  value={make}
                  maxLength={120}
                  autoComplete="off"
                  onChange={(e) => setMake(e.target.value)}
                />
              </div>
              <div className={cn(cell, "sm:col-span-3")}>
                <Label htmlFor={f("model")} optional>
                  {tf("model")}
                </Label>
                <Input
                  id={f("model")}
                  value={model}
                  maxLength={120}
                  autoComplete="off"
                  onChange={(e) => setModel(e.target.value)}
                />
              </div>
              <div className={cn(cell, "sm:col-span-3")}>
                <Label htmlFor={f("vin")} optional>
                  {tf("vin")}
                </Label>
                <Input
                  id={f("vin")}
                  value={vin}
                  maxLength={20}
                  autoComplete="off"
                  className="tabular uppercase"
                  onChange={(e) => setVin(e.target.value)}
                  {...invalid("vin")}
                />
                <FieldError id={f("vin")} text={errors.vin} />
              </div>
              <div className={cn(cell, "sm:col-span-3")}>
                <Label htmlFor={f("firstRegistration")} optional>
                  {tf("firstRegistration")}
                </Label>
                <Input
                  id={f("firstRegistration")}
                  type="date"
                  value={firstRegistration}
                  className="tabular"
                  onChange={(e) => setFirstRegistration(e.target.value)}
                  {...invalid("firstRegistration")}
                />
                <FieldError id={f("firstRegistration")} text={errors.firstRegistration} />
              </div>
              <div className={cn(cell, "sm:col-span-3")}>
                <Label htmlFor={f("weight")} optional>
                  {tf("weight")}
                </Label>
                <Input
                  id={f("weight")}
                  value={weight}
                  inputMode="numeric"
                  autoComplete="off"
                  className="tabular"
                  onChange={(e) => setWeight(e.target.value)}
                  {...invalid("weight", f("weight-hint"))}
                />
                <p id={f("weight-hint")} className={hint}>
                  {tf("weightHint")}
                </p>
                <FieldError id={f("weight")} text={errors.weight} />
              </div>
            </div>
          </fieldset>

          <fieldset className={FORM_SECTION}>
            <legend className={FORM_SECTION_TITLE}>{tf("odometerSection")}</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className={cell}>
                <Label htmlFor={f("odometer")} optional>
                  {tf("odometer")}
                </Label>
                <div className="relative">
                  <Input
                    id={f("odometer")}
                    value={odometer}
                    inputMode="numeric"
                    autoComplete="off"
                    className="tabular pr-10"
                    onChange={(e) => setOdometer(e.target.value)}
                    {...invalid("odometer")}
                  />
                  <span className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-small">
                    km
                  </span>
                </div>
                <FieldError id={f("odometer")} text={errors.odometer} />
              </div>
              <div className={cell}>
                <Label htmlFor={f("odometerOn")} optional>
                  {tf("odometerOn")}
                </Label>
                <Input
                  id={f("odometerOn")}
                  type="date"
                  value={odometerOn}
                  className="tabular"
                  onChange={(e) => setOdometerOn(e.target.value)}
                  {...invalid("odometerOn")}
                />
                <FieldError id={f("odometerOn")} text={errors.odometerOn} />
              </div>
            </div>
          </fieldset>

          <fieldset className={FORM_SECTION}>
            <legend className={FORM_SECTION_TITLE}>{tf("insuranceSection")}</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className={cell}>
                <Label htmlFor={f("insurer")} optional>
                  {tf("insurer")}
                </Label>
                <Input
                  id={f("insurer")}
                  value={insurer}
                  maxLength={120}
                  autoComplete="off"
                  onChange={(e) => setInsurer(e.target.value)}
                />
              </div>
              <div className={cell}>
                <Label htmlFor={f("policy")} optional>
                  {tf("policy")}
                </Label>
                <Input
                  id={f("policy")}
                  value={policy}
                  maxLength={120}
                  autoComplete="off"
                  className="tabular"
                  onChange={(e) => setPolicy(e.target.value)}
                />
              </div>
              <div className={cn(cell, "sm:col-span-2")}>
                <Label htmlFor={f("notes")} optional>
                  {tf("notes")}
                </Label>
                <textarea
                  id={f("notes")}
                  value={notes}
                  rows={3}
                  maxLength={2000}
                  className={TEXTAREA_CLASS}
                  onChange={(e) => setNotes(e.target.value)}
                  {...invalid("notes")}
                />
                <FieldError id={f("notes")} text={errors.notes} />
              </div>
            </div>
          </fieldset>
        </PanelBody>
        {leaving && (
          <div className="px-4 pb-3">
            <DiscardBar
              message={t("unsaved")}
              discardLabel={t("discard")}
              keepLabel={t("keepEditing")}
              onDiscard={() => router.push(backHref as never)}
              onKeep={() => setLeaving(false)}
            />
          </div>
        )}
        <PanelFooter className="justify-between">
          <FormErrorSummary errors={errors} />
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={cancel}>
              {t("cancel")}
            </Button>
            <Button type="submit" variant="default" aria-busy={pending} disabled={pending}>
              {tf(editing ? "save" : "create")}
            </Button>
          </div>
        </PanelFooter>
      </Panel>
    </form>
  );
}
