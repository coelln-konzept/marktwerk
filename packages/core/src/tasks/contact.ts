/*
 * The contact a task is about (Fahrplan R24, gap G7): "Ordnungsamt anrufen", "Eigentümer fragen". A task links one
 * contact (`task.contact_id`, optional). These pure rules decide which contact the context points to: for a template
 * item's default role when the task is made, and for the drawer's "Vorschlag: …" while a task has none.
 */

/** Default contact roles of a template item: "Behörde", "Eigentümer" (database enum `task_contact_role`). */
export const TASK_CONTACT_ROLES = ["authority", "landowner"] as const;
export type TaskContactRole = (typeof TASK_CONTACT_ROLES)[number];

export function isTaskContactRole(value: unknown): value is TaskContactRole {
  return typeof value === "string" && (TASK_CONTACT_ROLES as readonly string[]).includes(value);
}

/**
 * What the Ort & Markt of a task say about its contacts. Only live (not archived) contacts belong in here; the loader
 * filters them.
 */
export type ContactContext = {
  /** The Ort's Eigentümer (`venue.landowner_contact_id`) and its kind: on municipal ground that is a Behörde. */
  venueOwner: { id: string; kind: string } | null;
  /** The Markt's permit blueprints' authority contact ids (distinct non-null ids). */
  authorityIds: readonly string[];
};

/**
 * The contact a role points to at an Ort/Markt, or null.
 *
 * - **Eigentümer**: the Ort's owner.
 * - **Behörde**: the one Behörde the market's permit blueprints name, if they name exactly one; else the
 *   Ort's owner when that is a Behörde (municipal ground). Never a guess between two authorities.
 */
export function contactForRole(role: TaskContactRole, context: ContactContext): string | null {
  const owner = context.venueOwner;
  if (role === "landowner") return owner?.id ?? null;
  const ownerIfAuthority = owner?.kind === "authority" ? owner.id : null;
  const named = [...new Set(context.authorityIds.filter(Boolean))];
  if (named.length === 1) return named[0] ?? null;
  return ownerIfAuthority;
}

/** Why the drawer suggests a contact ("Behörde des Markts", "Eigentümer des Orts"). */
export type ContactSuggestionReason = "authority" | "landowner";
export type ContactSuggestion = { contactId: string; reason: ContactSuggestionReason };

/** Task categories that concern the Ort itself (Aufbau, Strom, Wasser, Toiletten, Reinigung): its owner is asked. */
const ORT_CATEGORIES: readonly string[] = ["logistics"];

/**
 * The drawer's "Vorschlag: …" for a task without a contact (never saved by itself; one click sets it).
 */
export function suggestTaskContact(input: {
  category: string;
  role: TaskContactRole | null;
  context: ContactContext | null;
}): ContactSuggestion | null {
  const context = input.context;
  if (!context) return null;
  const owner = context.venueOwner;
  const found = (id: string | null): ContactSuggestion | null =>
    id ? { contactId: id, reason: id === owner?.id ? "landowner" : "authority" } : null;
  if (input.role) {
    const byRole = found(contactForRole(input.role, context));
    if (byRole) return byRole;
  }
  if (input.category === "permits")
    return found(contactForRole("authority", context) ?? owner?.id ?? null);
  if (ORT_CATEGORIES.includes(input.category)) return found(owner?.id ?? null);
  return null;
}
