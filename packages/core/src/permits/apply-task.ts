import type { PermitCadence } from "./status";

/**
 * Does a permit of this cadence cover several dates (season, year, multi-year, standing)? Such a permit is applied
 * for once per Ort and season (ADR 0024): it gets its own "… beantragen" task, and template tasks never apply for
 * it. Only `per_event` permits are applied for date by date (by a template task or their own task). A permit
 * without a requirement (cadence unknown) counts as a single-date one. Pure.
 */
export function permitCoversSeveralEvents(cadence: PermitCadence | null | undefined): boolean {
  return cadence != null && cadence !== "per_event";
}

/**
 * The permit types a date needs no further apply task for: every per-date permit of that type on the date already
 * has a task applying for it (`taken`, by permit id). One task applies for a permit, never two (ADR 0024), so an
 * item or task naming such a type counts as already there when tasks are imported into the date (TV15). Pure.
 */
export function permitTypesAppliedFor(
  permits: readonly { permitId: string; permitType: string }[],
  taken: ReadonlySet<string>,
): Set<string> {
  const free = new Set(permits.filter((p) => !taken.has(p.permitId)).map((p) => p.permitType));
  return new Set(permits.map((p) => p.permitType).filter((type) => !free.has(type)));
}
