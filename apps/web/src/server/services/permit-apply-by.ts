import "server-only";
import {
  movedApplyBy,
  type PermitDate,
  permitApplyDueAt,
  UNFILED_PERMIT_STATUSES,
} from "@marktwerk/core";
import { event, eventPermit, permit, permitRequirement, task } from "@marktwerk/db/schema";
import { and, asc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import type { db } from "../db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;

/** Tasks that are still to be done (the statuses before done / skipped / cancelled). */
const OPEN_TASK = ["todo", "in_progress", "waiting_external", "blocked"] as const;

/** One permit whose "Antrag bis" follows a moved date. */
export type ApplyByShift = { id: string; title: string; from: string | null; to: string };

/** A permit of the date still to apply for whose "Antrag bis" stays: set by hand, or made by hand (no rule). */
export type ApplyByKept = { id: string; title: string; applyBy: string };

/** What the audit entry of a move keeps, so its undo can put the apply-by dates and task due dates back. */
export type ApplyByShiftRecord = ApplyByShift & {
  tasks: { id: string; from: string | null; to: string }[];
};

/**
 * UX-D3 (product owner 2026-12-01): the permits of a date that is moved to `moved.startsOn` whose "Antrag bis" follows
 * it (`movedApplyBy`: per-date permits always, a permit covering several dates only when its earliest date moved), and
 * those that stay because a person set the date (`apply_by_overridden`) or there is no requirement to follow. Only
 * permits still to apply for (Fehlt) with a requirement; archived permits and cancelled or archived dates are left out.
 * Nothing is written; the move preview and `moveEvent` share it.
 */
export async function planApplyByShift(
  reader: Reader,
  eventId: string,
  moved: { startsOn: string; season: number },
  today: string,
): Promise<{ moving: ApplyByShift[]; kept: ApplyByKept[] }> {
  const permits = await reader
    .select({
      id: permit.id,
      title: permit.title,
      applyBy: permit.applyBy,
      overridden: permit.applyByOverridden,
      requirementId: permit.requirementId,
      cadence: permitRequirement.cadence,
      leadTimeDays: permitRequirement.leadTimeDays,
      submissionWindowStartMd: permitRequirement.submissionWindowStartMd,
      submissionWindowEndMd: permitRequirement.submissionWindowEndMd,
    })
    .from(eventPermit)
    .innerJoin(permit, eq(permit.id, eventPermit.permitId))
    .leftJoin(permitRequirement, eq(permitRequirement.id, permit.requirementId))
    .where(
      and(
        eq(eventPermit.eventId, eventId),
        isNull(permit.archivedAt),
        inArray(permit.status, [...UNFILED_PERMIT_STATUSES]),
      ),
    )
    .orderBy(asc(permit.applyBy), asc(permit.title));
  if (permits.length === 0) return { moving: [], kept: [] };
  const links = await reader
    .select({
      permitId: eventPermit.permitId,
      id: event.id,
      startsOn: event.startsOn,
      season: event.season,
    })
    .from(eventPermit)
    .innerJoin(event, eq(event.id, eventPermit.eventId))
    .where(
      and(
        inArray(
          eventPermit.permitId,
          permits.map((p) => p.id),
        ),
        isNull(event.archivedAt),
        ne(event.status, "cancelled"),
      ),
    );
  const moving: ApplyByShift[] = [];
  const kept: ApplyByKept[] = [];
  for (const p of permits) {
    if (p.overridden || p.requirementId === null || p.cadence === null) {
      if (p.applyBy) kept.push({ id: p.id, title: p.title, applyBy: p.applyBy });
      continue;
    }
    const dates: PermitDate[] = links
      .filter((l) => l.permitId === p.id)
      .map((l) => ({ id: l.id, startsOn: l.startsOn, season: l.season }));
    const to = movedApplyBy({
      requirement: {
        cadence: p.cadence,
        leadTimeDays: p.leadTimeDays ?? 0,
        submissionWindowStartMd: p.submissionWindowStartMd,
        submissionWindowEndMd: p.submissionWindowEndMd,
      },
      applyBy: p.applyBy,
      dates,
      moved: { id: eventId, ...moved },
      today,
    });
    if (to !== null) moving.push({ id: p.id, title: p.title, from: p.applyBy, to });
  }
  return { moving, kept };
}

/**
 * Writes the planned "Antrag bis" dates and moves the open "… beantragen" tasks of those permits (`source = permit`,
 * due date not set by hand) to the end of the new day. Returns what the audit entry keeps for the undo.
 */
export async function applyApplyByShift(
  tx: Tx,
  moving: readonly ApplyByShift[],
): Promise<ApplyByShiftRecord[]> {
  const records: ApplyByShiftRecord[] = [];
  for (const shift of moving) {
    await tx.update(permit).set({ applyBy: shift.to }).where(eq(permit.id, shift.id));
    const own = await tx
      .select({ id: task.id, dueAt: task.dueAt })
      .from(task)
      .where(
        and(
          eq(task.permitId, shift.id),
          eq(task.source, "permit"),
          eq(task.dueOverridden, false),
          inArray(task.status, [...OPEN_TASK]),
        ),
      );
    const dueAt = permitApplyDueAt(shift.to);
    if (own.length > 0)
      await tx
        .update(task)
        .set({ dueAt })
        .where(
          inArray(
            task.id,
            own.map((t) => t.id),
          ),
        );
    records.push({
      ...shift,
      tasks: own.map((t) => ({
        id: t.id,
        from: t.dueAt?.toISOString() ?? null,
        to: dueAt.toISOString(),
      })),
    });
  }
  return records;
}

/**
 * Undo of a move: the apply-by dates the move changed go back (only those still on the moved value and not set by
 * hand since), and so do the due dates of their tasks (only those still on the moved instant). Returns the permits
 * put back.
 */
export async function restoreApplyByShift(
  tx: Tx,
  records: readonly ApplyByShiftRecord[],
): Promise<ApplyByShift[]> {
  const restored: ApplyByShift[] = [];
  for (const r of records) {
    const back = await tx
      .update(permit)
      .set({ applyBy: r.from })
      .where(
        and(eq(permit.id, r.id), eq(permit.applyBy, r.to), eq(permit.applyByOverridden, false)),
      )
      .returning({ id: permit.id });
    if (back.length === 0) continue;
    restored.push({ id: r.id, title: r.title, from: r.to, to: r.from as string });
    for (const t of r.tasks) {
      await tx
        .update(task)
        .set({ dueAt: t.from ? new Date(t.from) : null })
        .where(
          and(
            eq(task.id, t.id),
            eq(task.permitId, r.id),
            eq(task.dueAt, new Date(t.to)),
            isNotNull(task.dueAt),
          ),
        );
    }
  }
  return restored;
}

/** The `permits` list of an `event.move` audit diff, checked (entries written before UX-D3 have none). */
export function applyByShiftRecords(value: unknown): ApplyByShiftRecord[] {
  if (!Array.isArray(value)) return [];
  const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  return value.flatMap((item) => {
    const r = item as Partial<ApplyByShiftRecord> | null;
    if (!r || typeof r.id !== "string" || !isDay(r.to) || !(r.from === null || isDay(r.from)))
      return [];
    const tasks = Array.isArray(r.tasks)
      ? r.tasks.filter(
          (t): t is { id: string; from: string | null; to: string } =>
            !!t && typeof t.id === "string" && typeof t.to === "string",
        )
      : [];
    return [{ id: r.id, title: String(r.title ?? ""), from: r.from, to: r.to, tasks }];
  });
}
