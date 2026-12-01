/*
 * "An Märkte weitergeben…" (ADR 0025, spec 2026-12-01 A1): the three-way merge of template items between the
 * level above (source: Grundvorlage or Typvorlage, its new published version), the copy below (target: a Typvorlage
 * or a Markt-Vorlage, its current published version) and the version the copy was made from or last synced to
 * (base, `synced_from_version_id`). Items are joined by `stable_key`, which every copy keeps. Pure; the service reads
 * the three versions, calls `diffTemplateItems` for the preview and `applyItemDiff` for the real run, so the two
 * cannot disagree.
 *
 *  - item new in the source                               → add
 *  - changed in the source, unchanged in the target       → update
 *  - changed in both (or removed in the target)           → conflict: shown, not applied ("Im Markt geändert, bleibt")
 *  - removed from the source, unchanged in the target     → offered for removal (own tick box, unticked)
 *  - removed from the source, changed in the target       → conflict (stays)
 *  - changed only in the target, or only in the target    → nothing (the target's own work)
 *
 * Null base (the copy's origin is unknown): every item that differs between source and target counts as changed by
 * the target (conflict); items only in the source are added, items only in the target stay, nothing is offered for
 * removal.
 */

import type { TemplateItemFields } from "./template-items";

/** One item of a version as the merge sees it: its fields plus the key that joins it across copies. */
export type DiffItem = TemplateItemFields & { stableKey: string };

/** The item fields a push compares and copies (everything but the position in the list). */
export const DIFF_FIELDS = [
  "title",
  "description",
  "phase",
  "category",
  "anchorKey",
  "offsetDays",
  "dayMode",
  "dueTime",
  "dutyRoleId",
  "priority",
  "estimateMinutes",
  "requiresPhoto",
  "requiresNote",
  "requiresAttachment",
  "isKey",
  "permitType",
  "contactRole",
  "approverDutyRoleId",
  "parentKey",
  "ownDue",
  "condition",
] as const satisfies readonly (keyof TemplateItemFields)[];

export type DiffField = (typeof DIFF_FIELDS)[number];

/** JSON with sorted object keys and `undefined` as null, so two equal conditions compare equal. */
function canonical(value: unknown): string {
  if (value === undefined || value === null) return "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object")
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

/** The fields in which two items differ (empty = the same item). */
export function changedItemFields(a: TemplateItemFields, b: TemplateItemFields): DiffField[] {
  return DIFF_FIELDS.filter((field) => canonical(a[field]) !== canonical(b[field]));
}

export const sameItem = (a: TemplateItemFields, b: TemplateItemFields) =>
  changedItemFields(a, b).length === 0;

export type ConflictReason =
  /** Changed in the source and in the target since the base. */
  | "changed_both"
  /** Changed in the source, deleted in the target. */
  | "removed_in_target"
  /** Removed from the source, changed in the target. */
  | "changed_in_target"
  /** New or moved under a parent the target does not have. */
  | "parent_missing";

export type ItemDiff<T extends DiffItem = DiffItem> = {
  add: T[];
  update: { item: T; current: T; fields: DiffField[] }[];
  conflict: { key: string; title: string; reason: ConflictReason }[];
  /** Offered for removal (unticked); children go with their parent. */
  remove: T[];
  /** Items the source and the target agree on (or the target's own changes). */
  same: number;
};

export const itemDiffSize = (diff: ItemDiff) =>
  diff.add.length + diff.update.length + diff.remove.length;

/** The three-way diff of one target. `base` null = unknown origin (see the header). */
export function diffTemplateItems<T extends DiffItem>(
  base: readonly T[] | null,
  source: readonly T[],
  target: readonly T[],
): ItemDiff<T> {
  const baseBy = base ? new Map(base.map((i) => [i.stableKey, i])) : null;
  const sourceBy = new Map(source.map((i) => [i.stableKey, i]));
  const targetBy = new Map(target.map((i) => [i.stableKey, i]));
  const diff: ItemDiff<T> = { add: [], update: [], conflict: [], remove: [], same: 0 };

  for (const s of source) {
    const t = targetBy.get(s.stableKey);
    const b = baseBy?.get(s.stableKey);
    if (!t) {
      // Not in the target: new in the source, or deleted by the target since the base.
      if (b === undefined) diff.add.push(s);
      else if (sameItem(b, s)) diff.same += 1;
      else diff.conflict.push({ key: s.stableKey, title: s.title, reason: "removed_in_target" });
      continue;
    }
    if (sameItem(s, t)) {
      diff.same += 1;
      continue;
    }
    if (b === undefined) {
      // No base for this item (null base, or both added it on their own): the target's version stays.
      diff.conflict.push({ key: s.stableKey, title: s.title, reason: "changed_both" });
      continue;
    }
    const sourceChanged = !sameItem(b, s);
    const targetChanged = !sameItem(b, t);
    if (!sourceChanged) diff.same += 1;
    else if (!targetChanged)
      diff.update.push({ item: s, current: t, fields: changedItemFields(t, s) });
    else diff.conflict.push({ key: s.stableKey, title: t.title, reason: "changed_both" });
  }

  if (baseBy)
    for (const t of target) {
      if (sourceBy.has(t.stableKey)) continue;
      const b = baseBy.get(t.stableKey);
      // Only in the target: its own item, stays.
      if (b === undefined) continue;
      if (sameItem(b, t)) diff.remove.push(t);
      else diff.conflict.push({ key: t.stableKey, title: t.title, reason: "changed_in_target" });
    }

  // An added or moved child item needs its parent in the target (or among the added items).
  const available = new Set([...targetBy.keys(), ...diff.add.map((i) => i.stableKey)]);
  const orphan = (i: T) => i.parentKey !== null && !available.has(i.parentKey);
  for (let changed = true; changed; ) {
    changed = false;
    for (const i of diff.add.filter(orphan)) {
      diff.add.splice(diff.add.indexOf(i), 1);
      available.delete(i.stableKey);
      diff.conflict.push({ key: i.stableKey, title: i.title, reason: "parent_missing" });
      changed = true;
    }
  }
  for (const u of diff.update.filter((u) => orphan(u.item))) {
    diff.update.splice(diff.update.indexOf(u), 1);
    diff.conflict.push({ key: u.item.stableKey, title: u.current.title, reason: "parent_missing" });
  }
  return diff;
}

/**
 * The target's next item list: its items in their order with the updates applied, the picked removals taken out
 * (with their child items, like the database cascade), and the added items placed after the nearest item that
 * precedes them in the source. `removeKeys` outside `diff.remove` are ignored.
 */
export function applyItemDiff<T extends DiffItem>(
  source: readonly T[],
  target: readonly T[],
  diff: ItemDiff<T>,
  removeKeys: Iterable<string>,
): T[] {
  const offered = new Set(diff.remove.map((i) => i.stableKey));
  const removing = new Set([...removeKeys].filter((k) => offered.has(k)));
  const updates = new Map(diff.update.map((u) => [u.item.stableKey, u.item]));
  const result: T[] = target
    .map((i) => updates.get(i.stableKey) ?? i)
    .filter((i) => !removing.has(i.stableKey));
  const adding = new Set(diff.add.map((i) => i.stableKey));
  for (const [index, s] of source.entries()) {
    if (!adding.has(s.stableKey)) continue;
    let at = 0;
    for (let j = index - 1; j >= 0; j--) {
      const before = source[j]?.stableKey;
      const position = result.findIndex((i) => i.stableKey === before);
      if (position >= 0) {
        at = position + 1;
        break;
      }
    }
    result.splice(at, 0, s);
  }
  // Child items of a removed parent go with it (one level, ADR 0021).
  const keys = new Set(result.map((i) => i.stableKey));
  return result.filter((i) => i.parentKey === null || keys.has(i.parentKey));
}
