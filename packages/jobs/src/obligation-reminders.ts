import { businessDate, obligationDedupeKey, obligationReminderPlan } from "@marktwerk/core";
import { type Database, escalationLog, obligation, vehicle } from "@marktwerk/db";
import { and, eq, isNull } from "drizzle-orm";
import { escalationRecipients } from "./shared";

/**
 * Escalation record for recurring obligations (Firma tab): once an obligation has stayed overdue
 * (`obligationReminderPlan` in @marktwerk/core, "+1 day -> manager"), an `escalation_log` row per escalation
 * recipient (`escalationRecipients`: the managers, else the owners), except the responsible person.
 *
 * No `notification` rows (SIM3): the bell and the notification center were retired on 2026-12-08, so nothing
 * would show them. The responsible person sees due and overdue Pflichten on the Übersicht and in the daily
 * digest (`daily-digest.ts`).
 *
 * Idempotent: every row carries a deterministic dedupe key per obligation, due date/km and recipient, so running
 * it hourly or twice a day records once; moving the due date (or completing, which rolls it forward) re-arms it.
 */
export async function obligationReminders(
  db: Database,
  now: Date = new Date(),
): Promise<{ escalated: number }> {
  const today = businessDate(now);

  const rows = await db
    .select({
      id: obligation.id,
      nextDueOn: obligation.nextDueOn,
      nextDueKm: obligation.nextDueKm,
      leadDays: obligation.leadDays,
      responsibleId: obligation.responsibleStaffMemberId,
      currentKm: vehicle.odometerKm,
    })
    .from(obligation)
    .leftJoin(vehicle, eq(vehicle.id, obligation.vehicleId))
    // The vehicle join is optional (company/venue obligations), but a retired vehicle's duties stay quiet.
    .where(and(isNull(obligation.archivedAt), isNull(vehicle.archivedAt)));

  let recipients: { id: string }[] | null = null;
  const logRows: (typeof escalationLog.$inferInsert)[] = [];
  for (const row of rows) {
    const plan = obligationReminderPlan({
      nextDueOn: row.nextDueOn,
      nextDueKm: row.nextDueKm,
      leadDays: row.leadDays,
      today,
      currentKm: row.currentKm,
    });
    if (!plan.stage || !plan.escalate) continue;
    recipients ??= await escalationRecipients(db);
    const dedupeKey = obligationDedupeKey(row.id, "escalated", plan.dueKey);
    for (const recipient of recipients) {
      if (recipient.id === row.responsibleId) continue; // their own obligation: no escalation to themselves
      logRows.push({
        subjectType: "obligation",
        subjectId: row.id,
        level: 2,
        escalatedToStaffMemberId: recipient.id,
        reason: "overdue",
        dedupeKey: `${dedupeKey}:${recipient.id}`,
      });
    }
  }

  if (logRows.length === 0) return { escalated: 0 };
  const inserted = await db
    .insert(escalationLog)
    .values(logRows)
    .onConflictDoNothing({ target: escalationLog.dedupeKey })
    .returning({ id: escalationLog.id });
  return { escalated: inserted.length };
}
