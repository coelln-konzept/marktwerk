"use client";

import { Menu } from "@base-ui/react/menu";
import {
  ArrowDown,
  ArrowUp,
  Camera,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownRight,
  Filter,
  ListChecks,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Star,
  StickyNote,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  deleteItemAction,
  duplicateItemAction,
  moveItemAction,
  restoreItemsAction,
} from "@/app/(app)/vorlagen/ablauf/actions";
import { useShell } from "@/components/shell/shell-context";
import { Input } from "@/components/ui/input";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { SELECT_CLASS } from "@/components/ui/native-select";
import { StatusBadge } from "@/components/ui/status-badge";
import { rowFocus, Table, TD, TGroup, TH, THead, TR } from "@/components/ui/table";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
import { isModuleVisible } from "@/lib/modules";
import { cn } from "@/lib/utils";
import { PHASES } from "./labels";
import { useOffsetText } from "./offset-text";
import type { ItemView, RoleChoice } from "./types";

/** One grid line: a top-level row, or a child item right under its parent (ADR 0021). */
type GridRow = { item: ItemView; number: string; siblings: ItemView[]; children: number };

/**
 * The rows of one phase in display order: top-level rows of the phase in their order, each followed by its
 * child items (children stand in their parent's phase; a child whose parent is missing shows as top-level).
 */
function phaseRows(
  items: ItemView[],
  phase: ItemView["phase"],
  start: number,
): { rows: GridRow[]; tops: number } {
  const keys = new Set(items.map((i) => i.key));
  const isTop = (i: ItemView) => i.parentKey === null || !keys.has(i.parentKey);
  const tops = items.filter((i) => isTop(i) && i.phase === phase);
  const rows: GridRow[] = [];
  tops.forEach((item, index) => {
    const children = items.filter((i) => i.parentKey === item.key);
    const number = String(start + index + 1);
    rows.push({ item, number, siblings: tops, children: children.length });
    children.forEach((child, childIndex) => {
      rows.push({
        item: child,
        number: `${number}.${childIndex + 1}`,
        siblings: children,
        children: 0,
      });
    });
  });
  return { rows, tops: tops.length };
}

/** The categories in the order of the drawer's choice. */
const CATEGORIES = [
  "general",
  "permits",
  "logistics",
  "communication",
  "finance",
  "staff",
  "office",
] as const;

/** "Nur Aufgaben ohne Rolle" in the role filter. */
const NO_ROLE = "-";

const MENU_ITEM =
  "flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-small outline-hidden data-[disabled]:cursor-default data-[disabled]:opacity-45 data-[highlighted]:bg-hover";

/**
 * The Excel-like grid of a template version (UX concept §4/§5): rows grouped by phase, one line each with
 * category, anchor + offset, role, time, priority, effort and evidence; child items (ADR 0021) are indented
 * right under their parent ("3.1"). A row opens the editor drawer (`?zeile=<key>`); in the draft each row has
 * a menu (up, down among its siblings, duplicate, delete) instead of dragging. Each of these shows a toast with
 * "Rückgängig" (UX concept: undo instead of asking first); a deleted row comes back with its own key.
 * Above the grid a small filter (text, Kategorie, Rolle) narrows the rows in place (the numbers stay those of the
 * whole version); each phase folds away with its heading. Published and retired versions are shown read-only.
 */
export function ItemGrid({
  versionId,
  editable,
  items,
  roles,
  baseHref,
  selectedKey,
}: {
  versionId: string;
  editable: boolean;
  items: ItemView[];
  roles: RoleChoice[];
  /** Page URL with the version, e.g. `/vorlagen/ablauf/<id>?v=2`. */
  baseHref: string;
  selectedKey: string | undefined;
}) {
  const t = useTranslations("taskTemplates");
  const tNet = useTranslations("errors");
  const locale = useLocale();
  const offsetText = useOffsetText();
  const roleName = new Map(roles.map((r) => [r.id, r.name]));
  const titleOf = new Map(items.map((i) => [i.key, i.title]));
  const { showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [role, setRole] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const showRoles = isModuleVisible("team");
  const roleFilter = showRoles && roles.length > 0;
  const needle = query.trim().toLocaleLowerCase(locale);
  const filtering = needle !== "" || category !== "" || (roleFilter && role !== "");
  const matches = (item: ItemView) =>
    (needle === "" ||
      [item.title, item.description ?? ""].join(" ").toLocaleLowerCase(locale).includes(needle)) &&
    (category === "" || item.category === category) &&
    (!roleFilter ||
      role === "" ||
      (role === NO_ROLE ? item.dutyRoleId === null : item.dutyRoleId === role));
  const shownCount = filtering ? items.filter(matches).length : items.length;
  const columns = showRoles ? 8 : 7;

  function togglePhase(phase: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(phase)) next.delete(phase);
      else next.add(phase);
      return next;
    });
  }
  function resetFilter() {
    setQuery("");
    setCategory("");
    setRole("");
  }

  const href = (key: string) => `${baseHref}&zeile=${encodeURIComponent(key)}`;
  const anchorName = (key: string) =>
    t.has(`anchors.${key}` as never) ? t(`anchors.${key}` as never) : key;
  const errorText = (code: string) =>
    code === NETWORK_ERROR
      ? tNet("network")
      : t.has(`errors.${code}` as never)
        ? t(`errors.${code}` as never)
        : t("errors.generic");

  function minutes(n: number) {
    if (n <= 0) return "–";
    if (n < 60) return t("units.minutes", { n });
    return n % 60 === 0
      ? t("units.hours", { h: n / 60 })
      : t("units.hoursMinutes", { h: Math.floor(n / 60), m: n % 60 });
  }

  type Result<T> = { ok: true; data: T } | { ok: false; error: string };

  /** Runs a row action; a failure is an error toast, a success calls `done` (which shows the undo toast). */
  function run<T>(work: () => Promise<Result<T>>, done?: (data: T) => void) {
    startTransition(async () => {
      const result = await callAction(work);
      if (!result.ok) showError(errorText(result.error));
      else done?.(result.data);
    });
  }

  /** The undo of a toast: a failure shows as an error toast. */
  const undo =
    <T,>(work: () => Promise<Result<T>>) =>
    async () => {
      const result = await callAction(work);
      if (!result.ok) showError(errorText(result.error));
    };

  function move(item: ItemView, direction: "up" | "down") {
    run(
      () => moveItemAction(versionId, item.key, direction),
      ({ moved }) => {
        if (!moved) return;
        showToast({
          message: t("menu.moved", { title: item.title }),
          actionLabel: t("menu.undo"),
          onAction: undo(() =>
            moveItemAction(versionId, item.key, direction === "up" ? "down" : "up"),
          ),
        });
      },
    );
  }

  /**
   * The rows as they are now: an undo can run long after its toast was made (the shell's undo history, Strg+Z), and
   * must see the row as it is then, not as it was.
   */
  const latest = useRef(items);
  useEffect(() => {
    latest.current = items;
  }, [items]);

  /**
   * Undo of "Duplizieren": the copy goes the way "Löschen" goes, with its own "Rückgängig". By the time of the undo
   * the copy may have been edited or given child items, which would be lost with a bare delete.
   */
  function duplicate(item: ItemView) {
    run(
      () => duplicateItemAction(versionId, item.key),
      ({ key }) =>
        showToast({
          message: t("menu.duplicated", { title: item.title }),
          actionLabel: t("menu.undo"),
          onAction: async () => {
            const list = latest.current;
            const copy = list.find((i) => i.key === key);
            // Not on the page yet: the copy is as it was made, so nothing can be lost.
            if (!copy) await undo(() => deleteItemAction(versionId, key))();
            else await deleteWithUndo(copy, list);
          },
        }),
    );
  }

  /**
   * Deletes a row, then shows "Rückgängig": the row and its child items (which go with it) come back with their own
   * keys at the same place. `list` is the grid's rows the row is taken from.
   */
  async function deleteWithUndo(item: ItemView, list: readonly ItemView[]) {
    const children = list.filter((i) => i.parentKey === item.key);
    const gone = new Set([item.key, ...children.map((c) => c.key)]);
    const index = list.indexOf(item);
    const beforeKey = list.slice(index + 1).find((i) => !gone.has(i.key))?.key ?? null;
    const afterKey = list.slice(0, index).findLast((i) => !gone.has(i.key))?.key ?? null;
    const result = await callAction(() => deleteItemAction(versionId, item.key));
    if (!result.ok) {
      showError(errorText(result.error));
      return;
    }
    showToast({
      message:
        children.length > 0
          ? t("delete.doneChildren", { title: item.title, count: children.length })
          : t("delete.done", { title: item.title }),
      actionLabel: t("delete.undo"),
      onAction: undo(() => restoreItemsAction(versionId, [item, ...children], afterKey, beforeKey)),
    });
  }

  /** "Löschen" at once, with "Rückgängig" in the toast instead of a question first. */
  function remove(item: ItemView) {
    startTransition(() => deleteWithUndo(item, items));
  }

  let topCount = 0;
  return (
    <>
      {items.length > 0 && (
        <search
          aria-label={t("grid.filter.label")}
          className="flex flex-wrap items-center gap-2 border-border-subtle border-b px-3 py-2.5"
        >
          <div className="relative min-w-48 flex-1">
            <Search
              aria-hidden
              className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
            />
            <Input
              type="search"
              value={query}
              aria-label={t("grid.filter.search")}
              placeholder={t("grid.filter.search")}
              className="pl-9"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            aria-label={t("grid.filter.category")}
            className={cn(SELECT_CLASS, "w-auto")}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t("grid.filter.allCategories")}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`categories.${c}`)}
              </option>
            ))}
          </select>
          {roleFilter && (
            <select
              aria-label={t("grid.filter.role")}
              className={cn(SELECT_CLASS, "w-auto")}
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              <option value="">{t("grid.filter.allRoles")}</option>
              <option value={NO_ROLE}>{t("grid.filter.noRole")}</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          <span className="tabular text-muted-foreground text-tiny" aria-live="polite">
            {filtering
              ? t("grid.filter.count", { shown: shownCount, total: items.length })
              : t("grid.count", { count: items.length })}
          </span>
          {filtering && (
            <button
              type="button"
              onClick={resetFilter}
              className="min-h-8 cursor-pointer rounded-md px-2 font-medium text-accent-soft-foreground text-small hover:bg-hover"
            >
              {t("grid.filter.reset")}
            </button>
          )}
        </search>
      )}
      {filtering && shownCount === 0 ? (
        <p className="px-4 py-8 text-center text-muted-foreground">{t("grid.filter.noMatch")}</p>
      ) : (
        <KeyboardRows>
          <Table>
            <caption className="sr-only">{t("grid.caption")}</caption>
            <THead>
              <tr>
                <TH className="w-10 text-right">#</TH>
                <TH>{t("grid.cols.title")}</TH>
                <TH>{t("grid.cols.category")}</TH>
                <TH>{t("grid.cols.due")}</TH>
                {showRoles && <TH>{t("grid.cols.role")}</TH>}
                <TH>{t("grid.cols.priority")}</TH>
                <TH>{t("grid.cols.evidence")}</TH>
                <TH>
                  <span className="sr-only">{t("grid.cols.actions")}</span>
                </TH>
              </tr>
            </THead>
            {PHASES.map((phase) => {
              const { rows: allRows, tops } = phaseRows(items, phase, topCount);
              topCount += tops;
              // The filter keeps the numbers of the whole version, so "3.1" stays "3.1".
              const rows = filtering ? allRows.filter((r) => matches(r.item)) : allRows;
              if (filtering && rows.length === 0) return null;
              const total = rows.reduce((sum, r) => sum + r.item.estimateMinutes, 0);
              const open = !collapsed.has(phase);
              const Chevron = open ? ChevronDown : ChevronRight;
              return (
                <tbody key={phase}>
                  <TGroup colSpan={columns}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => togglePhase(phase)}
                      className="-mx-1 inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md px-1 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <Chevron aria-hidden className="size-3.5 shrink-0" />
                      <span>
                        {t(`phases.${phase}`)} ·{" "}
                        {t("grid.count", { count: filtering ? rows.length : tops })}
                        {!filtering && rows.length > tops && (
                          <> · {t("grid.children", { count: rows.length - tops })}</>
                        )}
                        {total > 0 && isModuleVisible("estimates") && <> · {minutes(total)}</>}
                      </span>
                    </button>
                  </TGroup>
                  {open &&
                    rows.map(({ item, number, siblings, children }) => {
                      const indexInSiblings = siblings.indexOf(item);
                      const parentTitle = item.parentKey
                        ? (titleOf.get(item.parentKey) ?? null)
                        : null;
                      const isChild = parentTitle !== null;
                      const inherits = isChild && !item.ownDue;
                      const conditionText = [
                        ...(item.condition?.eventTypeKeys ?? []),
                        ...(item.condition?.venueKinds ?? []).map((k) =>
                          t.has(`venueKinds.${k}` as never) ? t(`venueKinds.${k}` as never) : k,
                        ),
                        ...((item.condition?.venueIds ?? []).length > 0 ? [t("grid.venues")] : []),
                      ].join(", ");
                      return (
                        <TR
                          key={item.key}
                          tabIndex={0}
                          data-row
                          data-href={href(item.key)}
                          aria-current={selectedKey === item.key}
                          className={rowFocus}
                        >
                          <TD className="tabular w-10 whitespace-nowrap text-right text-muted-foreground">
                            {number}
                          </TD>
                          <TD className={cn("min-w-56 max-w-96", isChild && "pl-8")}>
                            {isChild && (
                              <span
                                className="-ml-5 mr-1 inline-flex align-middle text-muted-foreground"
                                title={t("grid.childOf", { title: parentTitle })}
                              >
                                <CornerDownRight aria-hidden className="size-3.5" />
                                <span className="sr-only">
                                  {t("grid.childOf", { title: parentTitle })}:{" "}
                                </span>
                              </span>
                            )}
                            <Link
                              href={href(item.key) as never}
                              scroll={false}
                              tabIndex={-1}
                              className={cn(
                                "text-accent-soft-foreground hover:underline",
                                isChild ? "font-medium" : "font-semibold",
                              )}
                            >
                              {item.title}
                            </Link>
                            {item.isKey && isModuleVisible("keyTasks") && (
                              <span
                                className="ml-1.5 inline-flex align-middle text-muted-foreground"
                                title={t("grid.keyTask")}
                              >
                                <Star aria-hidden className="size-3.5" />
                                <span className="sr-only">{t("grid.keyTask")}</span>
                              </span>
                            )}
                            <span className="ml-2 inline-flex items-center gap-2 align-middle text-muted-foreground text-tiny">
                              {children > 0 && (
                                <span
                                  className="inline-flex items-center gap-0.5"
                                  title={t("grid.children", { count: children })}
                                >
                                  <ListChecks aria-hidden className="size-3.5" />
                                  {children}
                                  <span className="sr-only">
                                    {t("grid.children", { count: children })}
                                  </span>
                                </span>
                              )}
                              {conditionText && (
                                <span
                                  className="inline-flex items-center"
                                  title={t("grid.onlyFor", { what: conditionText })}
                                >
                                  <Filter aria-hidden className="size-3.5" />
                                  <span className="sr-only">
                                    {t("grid.onlyFor", { what: conditionText })}
                                  </span>
                                </span>
                              )}
                            </span>
                          </TD>
                          <TD className="whitespace-nowrap">
                            <span className="inline-flex h-6 items-center rounded-full bg-sunken px-2 font-medium text-foreground-2 text-tiny">
                              {t(`categories.${item.category}`)}
                            </span>
                          </TD>
                          <TD className="min-w-40">
                            {inherits ? (
                              <span className="text-muted-foreground text-small">
                                {t("grid.inherited")}
                              </span>
                            ) : (
                              <>
                                <span className="tabular block font-medium">
                                  {offsetText.full(item.offsetDays, item.dayMode)}
                                </span>
                                <span className="block text-muted-foreground text-tiny">
                                  {anchorName(item.anchorKey)}
                                </span>
                              </>
                            )}
                          </TD>
                          {showRoles && (
                            <TD className="whitespace-nowrap">
                              {item.dutyRoleId ? (
                                (roleName.get(item.dutyRoleId) ?? "?")
                              ) : isChild ? (
                                <span className="text-muted-foreground text-small">
                                  {t("grid.inherited")}
                                </span>
                              ) : (
                                <span className="text-faint-foreground">–</span>
                              )}
                            </TD>
                          )}
                          <TD className="whitespace-nowrap">
                            {item.priority === "high" ? (
                              <StatusBadge tone="warn" icon={ArrowUp}>
                                {t("priorities.high")}
                              </StatusBadge>
                            ) : item.priority === "low" ? (
                              <StatusBadge tone="neutral" icon={ArrowDown} outline>
                                {t("priorities.low")}
                              </StatusBadge>
                            ) : (
                              <span className="text-muted-foreground text-small">
                                {t("priorities.normal")}
                              </span>
                            )}
                          </TD>
                          <TD className="whitespace-nowrap">
                            <Evidence item={item} />
                          </TD>
                          <TD className="w-12">
                            <Menu.Root>
                              <Menu.Trigger
                                aria-label={t("grid.rowMenu", { title: item.title })}
                                aria-busy={pending}
                                className="grid size-7 cursor-pointer place-items-center rounded-md opacity-60 hover:bg-hover hover:opacity-100 focus-visible:opacity-100 group-hover/row:opacity-100"
                              >
                                <MoreHorizontal aria-hidden className="size-4" />
                              </Menu.Trigger>
                              <Menu.Portal>
                                <Menu.Positioner
                                  side="bottom"
                                  align="end"
                                  sideOffset={4}
                                  className="z-50"
                                >
                                  <Menu.Popup className="flex min-w-48 flex-col rounded-[10px] border bg-popover p-1 text-popover-foreground shadow-pop outline-hidden">
                                    <Menu.LinkItem
                                      className={MENU_ITEM}
                                      render={
                                        <Link href={href(item.key) as never} scroll={false} />
                                      }
                                    >
                                      <Pencil
                                        aria-hidden
                                        className="size-4 text-muted-foreground"
                                      />
                                      {editable ? t("menu.edit") : t("menu.view")}
                                    </Menu.LinkItem>
                                    {editable && (
                                      <>
                                        <Menu.Item
                                          className={MENU_ITEM}
                                          disabled={indexInSiblings <= 0}
                                          onClick={() => move(item, "up")}
                                        >
                                          <ArrowUp
                                            aria-hidden
                                            className="size-4 text-muted-foreground"
                                          />
                                          {t("menu.up")}
                                        </Menu.Item>
                                        <Menu.Item
                                          className={MENU_ITEM}
                                          disabled={indexInSiblings === siblings.length - 1}
                                          onClick={() => move(item, "down")}
                                        >
                                          <ChevronDown
                                            aria-hidden
                                            className="size-4 text-muted-foreground"
                                          />
                                          {t("menu.down")}
                                        </Menu.Item>
                                        <Menu.Item
                                          className={MENU_ITEM}
                                          onClick={() => duplicate(item)}
                                        >
                                          <Copy
                                            aria-hidden
                                            className="size-4 text-muted-foreground"
                                          />
                                          {t("menu.duplicate")}
                                        </Menu.Item>
                                        <Menu.Separator className="my-1 h-px bg-border" />
                                        <Menu.Item
                                          className={cn(MENU_ITEM, "text-status-critical")}
                                          onClick={() => remove(item)}
                                        >
                                          <Trash2 aria-hidden className="size-4" />
                                          {t("menu.delete")}
                                        </Menu.Item>
                                      </>
                                    )}
                                  </Menu.Popup>
                                </Menu.Positioner>
                              </Menu.Portal>
                            </Menu.Root>
                          </TD>
                        </TR>
                      );
                    })}
                  {open && editable && !filtering && (
                    <tr className="border-border-subtle border-b last:border-b-0">
                      <td colSpan={10} className="px-3 py-1">
                        <Link
                          href={`${baseHref}&zeile=neu&phase=${phase}` as never}
                          scroll={false}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 font-medium text-accent-soft-foreground hover:bg-hover"
                        >
                          <Plus aria-hidden className="size-4" />
                          {t("grid.add", { phase: t(`phases.${phase}`) })}
                        </Link>
                      </td>
                    </tr>
                  )}
                </tbody>
              );
            })}
          </Table>
        </KeyboardRows>
      )}
    </>
  );
}

/** "Nachweis beim Erledigen": an icon per required proof (photo, note, attachment), each with its name. */
function Evidence({ item }: { item: ItemView }) {
  const t = useTranslations("taskTemplates");
  const needed = [
    item.requiresPhoto && { key: "photo", Icon: Camera },
    item.requiresNote && { key: "note", Icon: StickyNote },
    item.requiresAttachment && { key: "attachment", Icon: Paperclip },
  ].filter((x): x is { key: "photo" | "note" | "attachment"; Icon: typeof Camera } => Boolean(x));
  if (needed.length === 0) return <span className="text-faint-foreground">–</span>;
  return (
    <span className="inline-flex items-center gap-1.5 text-foreground-2">
      {needed.map(({ key, Icon }) => (
        <span key={key} className="inline-flex items-center" title={t(`evidence.${key}`)}>
          <Icon aria-hidden className="size-3.5" />
          <span className="sr-only">{t(`evidence.${key}`)}</span>
        </span>
      ))}
    </span>
  );
}
