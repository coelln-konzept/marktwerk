import {
  businessDate,
  type DigestItem,
  digestUrgency,
  flaggedDueAt,
  isUnfiled,
  OPEN_PERMIT_STATUSES,
  obligationDigestUrgency,
  obligationStatus,
  renderDigest,
  resolveRelativeDue,
} from "@marktwerk/core";
import {
  type Database,
  event,
  eventPermit,
  isOwnWorkItem,
  obligation,
  outboundMessage,
  parentIsOpen,
  permit,
  staffMember,
  task,
  user,
  vehicle,
  venue,
} from "@marktwerk/db";
import { and, eq, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import {
  appUrl,
  emailSettings,
  escalationRecipients,
  isEmailDisabled,
  notOfPastEvent,
  OPEN_TASK_STATUSES,
  openSubtaskDues,
} from "./shared";

/** Logins that work in the office get the morning mail; the field crew does not (decision: office users). */
const OFFICE_ROLES = ["owner", "manager", "staff"];

export type DigestResult = { people: number; queued: number };

/**
 * 07:00 Europe/Berlin: one email per office user with their open items that are overdue, due today or due
 * in the next seven days (tasks assigned to them, permits they are responsible for, and Pflichten, SAI9). Nothing to report →
 * no email. Written as an `outbound_message` that the sender job delivers; keyed by person and day, so
 * running the job twice sends nothing twice. Does nothing unless `settings.email_enabled` and
 * `settings.daily_digest_enabled` are both on.
 */
export async function dailyDigest(db: Database, now: Date = new Date()): Promise<DigestResult> {
  // Master switch and digest switch: while either is off nothing is queued (no backlog builds up).
  const config = await emailSettings(db);
  if (!config.emailEnabled || !config.dailyDigestEnabled) return { people: 0, queued: 0 };
  const today = businessDate(now);
  const people = await db
    .select({
      id: staffMember.id,
      firstName: staffMember.firstName,
      email: sql<string | null>`coalesce(nullif(trim(${staffMember.email}), ''), ${user.email})`,
    })
    .from(staffMember)
    .innerJoin(user, eq(user.id, staffMember.userId))
    .where(
      and(
        inArray(user.role, OFFICE_ROLES),
        eq(staffMember.active, true),
        isNull(staffMember.archivedAt),
      ),
    );
  const obligations = await obligationItems(
    db,
    today,
    new Set(people.filter((p) => p.email).map((p) => p.id)),
  );
  let queued = 0;
  for (const person of people) {
    if (!person.email) continue;
    // Both reasons switched off for email → no digest either (preferences default to on).
    if (await isEmailDisabled(db, person.id, ["overdue", "due_soon"])) continue;
    const items = [...(await itemsOf(db, person.id, today)), ...(obligations.get(person.id) ?? [])];
    const mail = renderDigest({ firstName: person.firstName, today, items, baseUrl: appUrl() });
    if (!mail) continue;
    const inserted = await db
      .insert(outboundMessage)
      .values({
        channel: "email",
        recipientStaffMemberId: person.id,
        recipientAddress: person.email,
        templateKey: "digest.daily",
        subject: mail.subject,
        renderedText: mail.text,
        sendAfter: now,
        dedupeKey: `digest:${person.id}:${today}`,
      })
      .onConflictDoNothing({ target: outboundMessage.dedupeKey })
      .returning({ id: outboundMessage.id });
    queued += inserted.length;
  }
  return { people: people.length, queued };
}

/**
 * Open tasks of the person's own list (top-level tasks assigned to them and subtasks assigned to them of somebody
 * else's task, ADR 0021; an overdue subtask makes its parent overdue) and unfiled / undecided permits (they are
 * responsible for), plus their granted permits that end before an upcoming date they are required for (AU14).
 */
async function itemsOf(db: Database, staffMemberId: string, today: string): Promise<DigestItem[]> {
  const items: DigestItem[] = [];

  const tasks = await db
    .select({
      id: task.id,
      title: task.title,
      status: task.status,
      dueAt: task.dueAt,
      eventId: task.eventId,
      eventName: event.name,
      parentTaskId: task.parentTaskId,
    })
    .from(task)
    .leftJoin(event, eq(event.id, task.eventId))
    .where(
      and(
        eq(task.assigneeId, staffMemberId),
        isOwnWorkItem(),
        parentIsOpen(),
        inArray(task.status, [...OPEN_TASK_STATUSES]),
        // Snoozed tasks stay out until their snooze date.
        or(isNull(task.snoozedUntil), lte(task.snoozedUntil, today)),
        // The permit's own line covers "beantragen".
        ne(task.source, "permit"),
        or(isNull(task.eventId), and(isNull(event.archivedAt), ne(event.status, "cancelled"))),
        // Open tasks of markets that are long over are left to the cleanup on the Übersicht.
        notOfPastEvent(today),
      ),
    );
  const subDues = await openSubtaskDues(
    db,
    tasks.filter((t) => t.parentTaskId === null).map((t) => t.id),
    today,
  );
  const todayStart = resolveRelativeDue(today, 0, "00:00");
  for (const t of tasks) {
    const { dueAt } = flaggedDueAt(t.dueAt, subDues.get(t.id) ?? [], todayStart);
    if (!dueAt) continue;
    const dueOn = businessDate(dueAt);
    const urgency = digestUrgency(dueOn, today);
    if (!urgency) continue;
    // A task that waits for somebody else is never overdue (the lists show "wartet seit …", AU17).
    if (urgency === "overdue" && t.status === "waiting_external") continue;
    items.push({
      kind: "task",
      title: t.title,
      dueOn,
      urgency,
      href: t.eventId
        ? `/veranstaltungen/${t.eventId}/board?detail=task:${t.id}`
        : // A task without an event opens on the Übersicht: the global board is hidden (UX-052).
          `/?aufgabe=${t.id}`,
      context: t.eventName,
    });
  }

  const upcoming = sql<number>`(select count(*) from ${eventPermit} ep join ${event} e on e.id = ep.event_id
    where ep.permit_id = ${permit.id} and ep.required and e.archived_at is null and e.status <> 'cancelled' and e.ends_on >= ${today})`;
  const linked = sql<number>`(select count(*) from ${eventPermit} ep where ep.permit_id = ${permit.id})`;
  const permits = await db
    .select({
      id: permit.id,
      title: permit.title,
      status: permit.status,
      applyBy: permit.applyBy,
      expectedDecisionOn: permit.expectedDecisionOn,
      venueName: venue.name,
    })
    .from(permit)
    .leftJoin(venue, eq(venue.id, permit.venueId))
    .where(
      and(
        eq(permit.responsibleStaffMemberId, staffMemberId),
        isNull(permit.archivedAt),
        inArray(permit.status, [...OPEN_PERMIT_STATUSES]),
        sql`(${linked} = 0 or ${upcoming} > 0)`,
      ),
    );
  for (const p of permits) {
    const unfiled = isUnfiled(p.status);
    const dueOn = unfiled ? p.applyBy : p.expectedDecisionOn;
    if (!dueOn) continue;
    const urgency = digestUrgency(dueOn, today);
    if (!urgency) continue;
    items.push({
      kind: "permit",
      title: unfiled ? p.title : `${p.title} (Entscheidung erwartet)`,
      dueOn,
      urgency,
      href: `/genehmigungen?genehmigung=${p.id}`,
      // The Ort tells the many "Standrohr" of a season apart (SAI8).
      context: p.venueName,
    });
  }

  // Granted, but ending before an upcoming date it is required for (AU14): missing for that date. Listed by the
  // first such date's first day.
  const uncoveredFrom = sql<
    string | null
  >`(select min(e.starts_on) from ${eventPermit} ep join ${event} e on e.id = ep.event_id
    where ep.permit_id = ${permit.id} and ep.required and e.archived_at is null and e.status <> 'cancelled'
      and e.ends_on >= ${today} and e.starts_on > ${permit.validUntil})`;
  const ending = await db
    .select({
      id: permit.id,
      title: permit.title,
      venueName: venue.name,
      uncoveredFrom,
    })
    .from(permit)
    .leftJoin(venue, eq(venue.id, permit.venueId))
    .where(
      and(
        eq(permit.responsibleStaffMemberId, staffMemberId),
        isNull(permit.archivedAt),
        eq(permit.status, "granted"),
        isNotNull(permit.validUntil),
      ),
    );
  for (const p of ending) {
    if (!p.uncoveredFrom) continue;
    const urgency = digestUrgency(p.uncoveredFrom, today);
    if (!urgency) continue;
    items.push({
      kind: "permit",
      title: `${p.title} (endet vor dem Termin)`,
      dueOn: p.uncoveredFrom,
      urgency,
      href: `/genehmigungen?genehmigung=${p.id}`,
      context: p.venueName,
    });
  }
  return items;
}

/**
 * Pflichten (company obligations of the Firma tab, SAI5) for the digest (SAI9), per recipient. Same rule as the
 * Übersicht (`obligationDigestUrgency`): from the "Erinnerung ab" day on (or near the km target), overdue ones too,
 * with the vehicle or Ort, or "Ganze Firma". Recipient is the responsible person; when they get no digest (no
 * active office login with an address) the managers instead (the owners if there is no manager), like escalations,
 * so yearly company work never goes unmentioned. Archived Pflichten and those of retired vehicles stay out.
 */
async function obligationItems(
  db: Database,
  today: string,
  digestPeople: ReadonlySet<string>,
): Promise<Map<string, DigestItem[]>> {
  const rows = await db
    .select({
      id: obligation.id,
      title: obligation.title,
      scope: obligation.scope,
      nextDueOn: obligation.nextDueOn,
      nextDueKm: obligation.nextDueKm,
      leadDays: obligation.leadDays,
      responsibleId: obligation.responsibleStaffMemberId,
      vehicleName: vehicle.name,
      vehiclePlate: vehicle.plate,
      currentKm: vehicle.odometerKm,
      venueName: venue.name,
    })
    .from(obligation)
    .leftJoin(vehicle, eq(vehicle.id, obligation.vehicleId))
    .leftJoin(venue, eq(venue.id, obligation.venueId))
    .where(and(isNull(obligation.archivedAt), isNull(vehicle.archivedAt)));
  const result = new Map<string, DigestItem[]>();
  let fallback: string[] | null = null;
  for (const o of rows) {
    const status = obligationStatus({
      nextDueOn: o.nextDueOn,
      nextDueKm: o.nextDueKm,
      leadDays: o.leadDays,
      today,
      currentKm: o.currentKm,
    });
    const urgency = obligationDigestUrgency(status);
    if (!urgency) continue;
    // A km target has no date of its own: it counts from today (as on the Übersicht).
    const dueOn = status.trigger === "km" || !o.nextDueOn ? today : o.nextDueOn;
    const item: DigestItem = {
      kind: "obligation",
      title: o.vehiclePlate ? `${o.title} · ${o.vehiclePlate}` : o.title,
      dueOn,
      urgency,
      href: `/firma/pflichten/${o.id}`,
      context: o.vehicleName ?? o.venueName ?? (o.scope === "company" ? "Ganze Firma" : null),
    };
    if (!digestPeople.has(o.responsibleId))
      fallback ??= (await escalationRecipients(db)).map((m) => m.id);
    const recipients = digestPeople.has(o.responsibleId) ? [o.responsibleId] : (fallback ?? []);
    for (const id of recipients) result.set(id, [...(result.get(id) ?? []), item]);
  }
  return result;
}
