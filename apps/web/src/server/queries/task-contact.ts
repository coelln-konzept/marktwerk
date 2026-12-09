import "server-only";
import {
  type ContactSuggestionReason,
  can,
  isTaskContactRole,
  suggestTaskContact,
} from "@marktwerk/core";
import { contact, event, type task, templateItem } from "@marktwerk/db/schema";
import { eq, inArray } from "drizzle-orm";
import type { Actor } from "../actor";
import { db } from "../db";
import { contactContextKey, loadContactContexts } from "../services/task-instantiation";

/** The contact a task is about, as the drawer shows it (Fahrplan R24). */
export type TaskContact = {
  id: string;
  name: string;
  kind: "authority" | "landowner" | "supplier" | "service" | "other";
  person: string | null;
  phone: string | null;
  email: string | null;
  archived: boolean;
};

export type TaskContactInfo = {
  visible: boolean;
  contact: TaskContact | null;
  suggestion: (TaskContact & { reason: ContactSuggestionReason }) | null;
};

type TaskRow = typeof task.$inferSelect;

const HIDDEN: TaskContactInfo = { visible: false, contact: null, suggestion: null };

async function loadContacts(ids: string[]): Promise<Map<string, TaskContact>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      id: contact.id,
      name: contact.name,
      kind: contact.kind,
      person: contact.contactPerson,
      phone: contact.phoneE164,
      email: contact.email,
      archivedAt: contact.archivedAt,
    })
    .from(contact)
    .where(inArray(contact.id, [...new Set(ids)]));
  return new Map(
    rows.map(({ archivedAt, ...r }) => [r.id, { ...r, archived: archivedAt !== null }]),
  );
}

export async function taskContactInfo(actor: Actor, t: TaskRow): Promise<TaskContactInfo> {
  if (!can(actor.role, "contact", "read")) return HIDDEN;
  if (t.contactId) {
    const linked = await loadContacts([t.contactId]);
    return { visible: true, contact: linked.get(t.contactId) ?? null, suggestion: null };
  }
  const [ofEvent] = t.eventId
    ? await db
        .select({ venueId: event.venueId, presetId: event.presetId })
        .from(event)
        .where(eq(event.id, t.eventId))
    : [];
  const [item] = t.templateItemId
    ? await db
        .select({ role: templateItem.contactRole })
        .from(templateItem)
        .where(eq(templateItem.id, t.templateItemId))
    : [];

  const venueId = ofEvent?.venueId ?? null;
  const presetId = ofEvent?.presetId ?? null;
  const contexts = venueId ? await loadContactContexts(db, [{ venueId, presetId }]) : null;

  const suggestion = suggestTaskContact({
    category: t.category,
    role: isTaskContactRole(item?.role) ? item.role : null,
    context: venueId ? (contexts?.get(contactContextKey(venueId, presetId)) ?? null) : null,
  });
  if (!suggestion) return { visible: true, contact: null, suggestion: null };
  const found = (await loadContacts([suggestion.contactId])).get(suggestion.contactId);
  return {
    visible: true,
    contact: null,
    suggestion: found && !found.archived ? { ...found, reason: suggestion.reason } : null,
  };
}
