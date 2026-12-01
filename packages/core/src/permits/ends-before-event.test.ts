import { describe, expect, it } from "vitest";
import { shouldAutoConfirm } from "../events/auto-confirm";
import { eventPermitLine, missingPermits, permitCoversEvent } from "../events/overview";
import { countMissingPermits } from "../tasks/readiness";
import { permitActionTier, permitNeedsActionForEvent } from "./action";
import {
  type EventPermitInput,
  eventPermitHealth,
  permitEndsBeforeEvent,
  permitStateForEvent,
} from "./status";

/**
 * AU14 (product owner 2026-12-01): a granted permit whose `validUntil` ends before a date starts is MISSING
 * (critical) for that date, in every place that judges a permit for a date. Before, `eventPermitHealth` read it
 * as ok until 60 days before the permit's end ("Läuft ab"), while the missing counts and the permit line said
 * "fehlt".
 */
describe("AU14: granted but ending before the date starts = missing for that date", () => {
  const today = "2026-12-01";
  // Far ahead: the permit runs out more than 60 days from today, so its own state is plain "Genehmigt".
  const date = { startsOn: "2027-09-05", endsOn: "2027-09-05" };
  const ending: EventPermitInput = {
    status: "granted",
    applyBy: null,
    validUntil: "2027-08-31",
    required: true,
  };
  const reaching: EventPermitInput = { ...ending, validUntil: "2027-09-05" };
  const overview = (p: EventPermitInput) => ({ ...p, id: "p", title: "Marktgenehmigung" });

  it("permitEndsBeforeEvent: granted only, the day before the first day is the last one that ends before", () => {
    expect(permitEndsBeforeEvent(ending, date.startsOn)).toBe(true);
    expect(permitEndsBeforeEvent(reaching, date.startsOn)).toBe(false);
    expect(permitEndsBeforeEvent({ status: "granted", validUntil: null }, date.startsOn)).toBe(
      false,
    );
    for (const status of ["applied", "not_started", "not_required", "superseded"] as const)
      expect(permitEndsBeforeEvent({ status, validUntil: "2027-08-31" }, date.startsOn)).toBe(
        false,
      );
  });

  it("every rule agrees: state, health, missing counts, Was fehlt, permit line, auto-confirm", () => {
    expect(permitStateForEvent(ending, date, today)).toBe("missing");
    expect(eventPermitHealth([ending], date.startsOn, today, date.endsOn)).toBe("critical");
    expect(countMissingPermits([ending], date.startsOn, today, date.endsOn)).toBe(1);
    expect(permitNeedsActionForEvent(ending, date, today)).toBe(true);
    expect(permitCoversEvent(ending, date.startsOn, today, date.endsOn)).toBe(false);
    expect(missingPermits([overview(ending)], date.startsOn, today, date.endsOn)).toHaveLength(1);
    expect(eventPermitLine([overview(ending)], date.startsOn, today, date.endsOn)).toEqual({
      line: "missing",
      missing: 1,
    });
    expect(shouldAutoConfirm({ status: "planned", ...date }, [ending], today)).toBe(false);
  });

  it("a permit valid on the first day is held everywhere", () => {
    expect(permitStateForEvent(reaching, date, today)).toBe("granted");
    expect(eventPermitHealth([reaching], date.startsOn, today, date.endsOn)).toBe("ok");
    expect(countMissingPermits([reaching], date.startsOn, today, date.endsOn)).toBe(0);
    expect(eventPermitLine([overview(reaching)], date.startsOn, today, date.endsOn).line).toBe(
      "ok",
    );
    expect(shouldAutoConfirm({ status: "planned", ...date }, [reaching], today)).toBe(true);
  });

  it("also while the permit is running out (Läuft ab) or already ran out", () => {
    const soon = { ...ending, validUntil: "2027-01-15" };
    const gone = { ...ending, validUntil: "2026-11-15" };
    for (const p of [soon, gone]) {
      expect(permitStateForEvent(p, date, today)).toBe("missing");
      expect(eventPermitHealth([p], date.startsOn, today)).toBe("critical");
      expect(countMissingPermits([p], date.startsOn, today)).toBe(1);
    }
  });

  it("a permit ending during a multi-day date keeps its own state (warns, not missing)", () => {
    const weekend = { startsOn: "2027-09-04", endsOn: "2027-09-05" };
    const p = { ...ending, validUntil: "2027-09-04" };
    expect(permitEndsBeforeEvent(p, weekend.startsOn)).toBe(false);
    expect(countMissingPermits([p], weekend.startsOn, today, weekend.endsOn)).toBe(0);
    expect(eventPermitLine([overview(p)], weekend.startsOn, today, weekend.endsOn).line).toBe(
      "ending",
    );
  });

  it("the badge tier: a granted permit ending before an upcoming date needs a new one now", () => {
    expect(
      permitActionTier({ state: "granted", applyBy: null, endsBeforeUpcoming: true }, today, 30),
    ).toBe("apply_now");
    expect(
      permitActionTier({ state: "expiring", applyBy: null, endsBeforeUpcoming: true }, today, 30),
    ).toBe("apply_now");
    expect(permitActionTier({ state: "granted", applyBy: null }, today, 30)).toBeNull();
    expect(
      permitActionTier({ state: "granted", applyBy: null, endsBeforeUpcoming: false }, today, 30),
    ).toBeNull();
  });
});
