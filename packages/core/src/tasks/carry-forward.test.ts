import { describe, expect, it } from "vitest";
import { holidaysBetween } from "../dates/holidays";
import {
  type CarryContext,
  type CarryOrigin,
  type CarryTask,
  carriedDue,
  type DivergenceItem,
  type DivergenceTask,
  dateDivergences,
  itemFieldChanges,
  subtaskToChildItem,
  taskToTemplateItem,
} from "./carry-forward";
import type { TemplateItemFields } from "./template-items";

const task = (patch: Partial<CarryTask> = {}): CarryTask => ({
  id: "t1",
  title: "Plakate aufhängen",
  description: null,
  phase: "pre",
  category: "communication",
  priority: "normal",
  estimateMinutes: 30,
  requiresPhoto: false,
  requiresNote: false,
  requiresAttachment: false,
  isKey: false,
  dutyRoleId: null,
  anchorKey: "event_day",
  offsetDays: -14,
  dayMode: "calendar",
  dueAt: null,
  dueOverridden: false,
  ...patch,
});

/** Saturday 3 April 2027; DST starts on Sunday 28 March 2027. */
const spring: CarryContext = {
  anchors: new Map([
    ["event_day", "2027-04-03"],
    ["setup_day", "2027-04-03"],
    ["teardown_day", "2027-04-03"],
  ]),
  startsOn: "2027-04-03",
};

const origin = (patch: Partial<CarryOrigin> = {}): CarryOrigin => ({
  anchorKey: "event_day",
  offsetDays: -14,
  dayMode: "calendar",
  dueTime: null,
  permitType: null,
  contactRole: null,
  approverDutyRoleId: null,
  condition: null,
  dutyRoleId: null,
  ownDue: false,
  ...patch,
});

describe("carriedDue", () => {
  it("keeps the task's own anchor and offset while the date follows them (business days too)", () => {
    expect(
      carriedDue(
        task({ anchorKey: "setup_day", offsetDays: -3, dayMode: "business" }),
        null,
        spring,
      ),
    ).toEqual({ anchorKey: "setup_day", offsetDays: -3, dayMode: "business" });
  });

  it("turns a hand-set date before the DST change into calendar days from the event day", () => {
    // 20 March 2027, 09:00 CET = 08:00 UTC; the event is after the clocks went forward.
    const due = carriedDue(
      task({ dueOverridden: true, dueAt: new Date("2027-03-20T08:00:00Z") }),
      null,
      spring,
    );
    expect(due).toEqual({ anchorKey: "event_day", offsetDays: -14, dayMode: "calendar" });
  });

  it("counts the Berlin day of the instant, not the UTC day (late evening across the DST night)", () => {
    // 27 March 2027 23:30 UTC is already 28 March 00:30/01:30 in Berlin.
    const due = carriedDue(
      task({ anchorKey: null, offsetDays: null, dueAt: new Date("2027-03-27T23:30:00Z") }),
      null,
      spring,
    );
    expect(due.offsetDays).toBe(-6);
  });

  it("counts calendar days across the autumn change as well", () => {
    // Event Saturday 7 Nov 2026; due Saturday 24 Oct 2026 09:00 CEST (07:00 UTC), DST ends 25 Oct.
    const autumn: CarryContext = {
      anchors: new Map([["event_day", "2026-11-07"]]),
      startsOn: "2026-11-07",
    };
    expect(
      carriedDue(
        task({ dueOverridden: true, dueAt: new Date("2026-10-24T07:00:00Z") }),
        null,
        autumn,
      ),
    ).toEqual({ anchorKey: "event_day", offsetDays: -14, dayMode: "calendar" });
  });

  it("converts a moved business-day item to calendar days from the event day", () => {
    // Item: 3 working days before the event (Wed 31.03.2027); moved by hand to Mon 29.03.2027 (Easter Monday).
    const due = carriedDue(
      task({
        offsetDays: -3,
        dayMode: "business",
        dueOverridden: true,
        dueAt: new Date("2027-03-29T07:00:00Z"),
      }),
      origin({ offsetDays: -3, dayMode: "business" }),
      { ...spring, holidays: holidaysBetween("2027-03-01", "2027-04-30") },
    );
    expect(due).toEqual({ anchorKey: "event_day", offsetDays: -5, dayMode: "calendar" });
  });

  it("keeps a business-day item when the hand-set date is the one its rule gives (Easter skipped)", () => {
    // 5 working days before Sat 03.04.2027 skip Easter Monday 29.03. and Good Friday 26.03.: Thu 25.03.
    const due = carriedDue(
      task({
        offsetDays: -5,
        dayMode: "business",
        dueOverridden: true,
        dueAt: new Date("2027-03-25T08:00:00Z"),
      }),
      null,
      { ...spring, holidays: holidaysBetween("2027-03-01", "2027-04-30") },
    );
    expect(due).toEqual({ anchorKey: "event_day", offsetDays: -5, dayMode: "business" });
  });

  it("an undated task keeps its item's schedule, a manual one is due on the event day", () => {
    const undated = task({ anchorKey: null, offsetDays: null, dueAt: null });
    expect(carriedDue(undated, origin({ anchorKey: "setup_day", offsetDays: -2 }), spring)).toEqual(
      {
        anchorKey: "setup_day",
        offsetDays: -2,
        dayMode: "calendar",
      },
    );
    expect(carriedDue(undated, null, spring)).toEqual({
      anchorKey: "event_day",
      offsetDays: 0,
      dayMode: "calendar",
    });
  });
});

describe("taskToTemplateItem", () => {
  it("copies the task's content fields and takes permit, contact role, time and condition from its item", () => {
    const item = taskToTemplateItem(
      task({
        title: "Genehmigung früh beantragen",
        description: "mit Lageplan",
        category: "permits",
        priority: "high",
        estimateMinutes: 45,
        requiresPhoto: true,
        isKey: true,
        dutyRoleId: "role-lead",
      }),
      origin({
        permitType: "market_permit",
        contactRole: "authority",
        dueTime: "10:00",
        approverDutyRoleId: "role-owner",
        condition: { venueKinds: ["municipal"] },
      }),
      spring,
    );
    expect(item).toEqual({
      title: "Genehmigung früh beantragen",
      description: "mit Lageplan",
      phase: "pre",
      category: "permits",
      anchorKey: "event_day",
      offsetDays: -14,
      dayMode: "calendar",
      dueTime: "10:00",
      dutyRoleId: "role-lead",
      priority: "high",
      estimateMinutes: 45,
      requiresPhoto: true,
      requiresNote: false,
      requiresAttachment: false,
      isKey: true,
      permitType: "market_permit",
      contactRole: "authority",
      approverDutyRoleId: "role-owner",
      parentKey: null,
      ownDue: false,
      condition: { venueKinds: ["municipal"] },
    });
  });

  it("a manual task without phase gets one from its date", () => {
    const manual = (dueAt: Date | null) =>
      taskToTemplateItem(
        task({
          phase: null,
          anchorKey: null,
          offsetDays: null,
          dueAt,
          dueOverridden: dueAt !== null,
        }),
        null,
        spring,
      ).phase;
    expect(manual(new Date("2027-03-30T07:00:00Z"))).toBe("pre");
    expect(manual(null)).toBe("live");
    expect(manual(new Date("2027-04-05T07:00:00Z"))).toBe("post");
  });

  it("a manual task has no permit, contact role or condition", () => {
    const item = taskToTemplateItem(task(), null, spring);
    expect(item.permitType).toBeNull();
    expect(item.contactRole).toBeNull();
    expect(item.condition).toBeNull();
    expect(item.dueTime).toBeNull();
  });

  it("a task without an item keeps its own permit type; an item's wins (TV15)", () => {
    expect(taskToTemplateItem(task({ permitType: "no_parking" }), null, spring).permitType).toBe(
      "no_parking",
    );
    expect(
      taskToTemplateItem(task({ permitType: "no_parking" }), origin(), spring).permitType,
    ).toBeNull();
  });
});

describe("subtaskToChildItem", () => {
  const parentFields = taskToTemplateItem(task({ dutyRoleId: "role-setup" }), null, spring);
  const parent = { key: "plakate", fields: parentFields, dutyRoleId: "role-setup" };

  it("follows the parent's schedule and role when it has the same (ownDue off, no own role)", () => {
    const child = subtaskToChildItem(
      task({ id: "s1", title: "Plakate drucken", phase: null, dutyRoleId: "role-setup" }),
      null,
      parent,
      spring,
    );
    expect(child).toMatchObject({
      title: "Plakate drucken",
      parentKey: "plakate",
      ownDue: false,
      phase: "pre",
      dutyRoleId: null,
      anchorKey: "event_day",
      offsetDays: -14,
    });
  });

  it("keeps its own date and role when they differ", () => {
    const child = subtaskToChildItem(
      task({
        id: "s2",
        title: "Plakate abholen",
        anchorKey: null,
        offsetDays: null,
        dueOverridden: true,
        dueAt: new Date("2027-03-25T08:00:00Z"),
        dutyRoleId: "role-lead",
      }),
      null,
      parent,
      spring,
    );
    expect(child).toMatchObject({ ownDue: true, offsetDays: -9, dutyRoleId: "role-lead" });
  });

  it("an undated subtask follows the parent", () => {
    const child = subtaskToChildItem(
      task({ id: "s3", anchorKey: null, offsetDays: null, dueAt: null }),
      null,
      parent,
      spring,
    );
    expect(child.ownDue).toBe(false);
  });
});

const fields = (patch: Partial<TemplateItemFields> = {}): TemplateItemFields => ({
  ...taskToTemplateItem(task(), null, spring),
  ...patch,
});

describe("itemFieldChanges", () => {
  it("names each differing field once, evidence and due as groups", () => {
    expect(itemFieldChanges(fields(), fields())).toEqual([]);
    expect(
      itemFieldChanges(
        fields(),
        fields({
          title: "Neu",
          requiresNote: true,
          requiresPhoto: true,
          offsetDays: -10,
          dutyRoleId: "x",
        }),
      ),
    ).toEqual(["title", "evidence", "duty", "due"]);
  });
});

describe("dateDivergences", () => {
  const items: DivergenceItem[] = [
    { ...fields({ title: "Plakate aufhängen" }), stableKey: "plakate" },
    { ...fields({ title: "Plakate drucken", parentKey: "plakate" }), stableKey: "drucken" },
    { ...fields({ title: "Abrechnung", phase: "post", offsetDays: 3 }), stableKey: "abrechnung" },
    { ...fields({ title: "Toiletten" }), stableKey: "toiletten" },
  ];
  const t = (patch: Partial<DivergenceTask> & Pick<DivergenceTask, "id">): DivergenceTask => ({
    title: "Aufgabe",
    source: "template",
    status: "todo",
    customized: false,
    deleted: false,
    parentTaskId: null,
    templateStableKey: null,
    fields: fields(),
    ...patch,
  });

  it("lists hand-made tasks with their subtasks, but not deleted or skipped ones", () => {
    const rows = dateDivergences(items, [
      t({ id: "m1", title: "Kaffee bestellen", source: "manual", status: "done" }),
      t({ id: "m1a", title: "Milch", source: "manual", parentTaskId: "m1" }),
      t({ id: "m1b", title: "Becher", source: "manual", parentTaskId: "m1", status: "cancelled" }),
      t({ id: "m2", title: "Weg", source: "manual", status: "cancelled", deleted: true }),
      t({ id: "m3", title: "Ausgelassen", source: "manual", status: "skipped" }),
      t({ id: "p1", title: "Genehmigung", source: "permit" }),
    ]);
    expect(rows).toEqual([
      { kind: "added", taskId: "m1", title: "Kaffee bestellen", subtasks: ["Milch"] },
    ]);
  });

  it("lists customised tasks whose fields differ from the item, ignoring untouched ones", () => {
    const rows = dateDivergences(items, [
      t({
        id: "a",
        title: "Plakate früher aufhängen",
        templateStableKey: "plakate",
        customized: true,
        fields: fields({ title: "Plakate früher aufhängen", offsetDays: -21 }),
      }),
      // Customised, but back to what the item says (e.g. an assignee or notify change only).
      t({
        id: "b",
        templateStableKey: "abrechnung",
        customized: true,
        fields: fields({ title: "Abrechnung", phase: "post", offsetDays: 3 }),
      }),
      // Not customised: an older item version, nothing the date changed.
      t({
        id: "c",
        templateStableKey: "toiletten",
        fields: fields({ title: "Toiletten alt" }),
      }),
    ]);
    expect(rows).toEqual([
      {
        kind: "edited",
        taskId: "a",
        title: "Plakate früher aufhängen",
        key: "plakate",
        changes: ["title", "due"],
      },
    ]);
  });

  it("a template task that got a subtask by hand counts as edited", () => {
    const rows = dateDivergences(items, [
      t({
        id: "a",
        title: "Abrechnung",
        templateStableKey: "abrechnung",
        fields: items[2] as TemplateItemFields,
      }),
      t({ id: "s", title: "Kasse zählen", source: "manual", parentTaskId: "a" }),
    ]);
    expect(rows).toEqual([
      {
        kind: "edited",
        taskId: "a",
        title: "Abrechnung",
        key: "abrechnung",
        changes: ["subtasks"],
      },
    ]);
  });

  it("lists items whose task was deleted, not ones cancelled with the event or with their parent", () => {
    const rows = dateDivergences(items, [
      t({
        id: "x",
        title: "Toiletten",
        templateStableKey: "toiletten",
        status: "cancelled",
        deleted: true,
      }),
      t({ id: "y", title: "Abrechnung", templateStableKey: "abrechnung", status: "cancelled" }),
      t({
        id: "p",
        title: "Plakate aufhängen",
        templateStableKey: "plakate",
        status: "cancelled",
        deleted: true,
      }),
      t({
        id: "c",
        title: "Plakate drucken",
        templateStableKey: "drucken",
        parentTaskId: "p",
        status: "cancelled",
        deleted: true,
      }),
    ]);
    expect(rows.map((r) => [r.kind, r.taskId])).toEqual([
      ["removed", "x"],
      ["removed", "p"],
    ]);
  });

  it("a deleted subtask under a parent that is still there is a removed child item", () => {
    const rows = dateDivergences(items, [
      t({ id: "p", title: "Plakate aufhängen", templateStableKey: "plakate" }),
      t({
        id: "c",
        title: "Plakate drucken",
        templateStableKey: "drucken",
        parentTaskId: "p",
        status: "cancelled",
        deleted: true,
      }),
    ]);
    expect(rows).toEqual([
      { kind: "removed", taskId: "c", title: "Plakate drucken", key: "drucken" },
    ]);
  });

  it("nothing for a date that matches its template", () => {
    expect(
      dateDivergences(items, [
        t({ id: "a", templateStableKey: "plakate", status: "done" }),
        t({ id: "b", templateStableKey: "drucken", parentTaskId: "a" }),
      ]),
    ).toEqual([]);
  });
});
