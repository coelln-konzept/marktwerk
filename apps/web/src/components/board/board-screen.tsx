import { businessDate, can, isFinishedStatus, taskDueness } from "@marktwerk/core";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { TaskDrawer } from "@/components/task/task-drawer";
import { Drawer } from "@/components/ui/drawer";
import {
  FilterBar,
  FilterChip,
  FilterChips,
  FilterGroup,
  Segments,
} from "@/components/ui/filter-bar";
import { LiveSearch } from "@/components/ui/live-search";
import { isModuleHidden } from "@/lib/modules";
import { foldText } from "@/lib/search-query";
import { categoryFromSlug, filterCategories, TASK_CATEGORY_SLUGS } from "@/lib/task-ui";
import { hrefWith, param } from "@/lib/url";
import type { Actor } from "@/server/actor";
import {
  type BoardTask,
  carryForwardMarketOf,
  getNotifySelf,
  getTaskDetail,
  listBoardTasks,
  listStaffOptions,
} from "@/server/queries/tasks";
import { listImportSources } from "@/server/services/task-import";
import { BoardView } from "./board-view";
import { ImportSheet, TaskListMenu } from "./import-sheet";
import { NewTaskButton } from "./new-task-dialog";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The Checkliste tab of one event (`/veranstaltungen/[id]/board`): category & scope filters,
 * New Task + Import actions, the AblaufList checklist, and the task drawer (`?aufgabe=<id>`).
 */
export async function BoardScreen({
  eventId,
  eventStartsOn,
  eventEndsOn,
  path,
  searchParams: sp,
  actor,
}: {
  eventId: string;
  eventStartsOn: string;
  eventEndsOn: string;
  path: string;
  searchParams: SearchParams;
  actor: Actor;
}) {
  const t = await getTranslations("board");
  const tTasks = await getTranslations("tasks");
  const today = businessDate();
  const canWrite = can(actor.role, "task", "write");
  const teamHidden = isModuleHidden("team");
  const canAssign = !teamHidden && can(actor.role, "task", "assign");
  const me = actor.staffMemberId;

  const scopeKeys = teamHidden ? ["alle"] : ["alle", "meine", "offen"];
  const scopeParam = param(sp.filter);
  const scope = scopeParam && scopeKeys.includes(scopeParam) ? scopeParam : "alle";
  const categories = filterCategories();
  const categoryParam = categoryFromSlug(param(sp.kategorie));
  const category = categories.find((c) => c === categoryParam);
  const statusParam = param(sp.status);
  const statusFilter =
    statusParam === "offen" ||
    statusParam === "ueberfaellig" ||
    statusParam === "wartet" ||
    statusParam === "blockiert" ||
    statusParam === "erledigt"
      ? statusParam
      : "alle";
  const sortParam = param(sp.sortierung);
  const sortBy: "phase" | "due" = sortParam === "faelligkeit" ? "due" : "phase";
  const q = param(sp.q)?.trim() ?? "";
  const taskParam = param(sp.aufgabe);
  const detailParam = param(sp.detail);
  const openTaskId =
    taskParam ?? (detailParam?.startsWith("task:") ? detailParam.slice(5) : undefined);
  const canImport = canWrite && can(actor.role, "template", "read");
  const wantImport = canImport && param(sp.importieren) === "1";
  const href = (patch: Record<string, string | undefined>) => hrefWith(path, sp, patch);
  const closeHref = hrefWith(path, sp, { aufgabe: undefined, detail: undefined });

  const [staff, drawer, { tasks: all, subtasks }, carryMarket, notifySelf, importSources] =
    await Promise.all([
      listStaffOptions(),
      openTaskId ? getTaskDetail(actor, openTaskId, today) : Promise.resolve(null),
      listBoardTasks(actor, { eventId, horizonDays: null }, today),
      canWrite ? carryForwardMarketOf(actor, eventId) : Promise.resolve(null),
      canWrite ? getNotifySelf(actor) : Promise.resolve(null),
      wantImport ? listImportSources(actor, eventId) : Promise.resolve(null),
    ]);

  const drawerNode = openTaskId ? (
    drawer ? (
      <TaskDrawer
        task={drawer}
        staff={staff}
        canWrite={canWrite}
        canAssign={canAssign}
        canDelete={can(actor.role, "task", "delete")}
        today={today}
        closeHref={closeHref}
      />
    ) : (
      <Drawer kind={t("drawer.label")} title={t("drawer.notFound")} closeHref={closeHref}>
        <p className="text-muted-foreground text-small">{t("drawer.notFoundHint")}</p>
      </Drawer>
    )
  ) : null;

  const newTask =
    canWrite && notifySelf ? (
      <NewTaskButton
        eventId={eventId}
        carryMarket={carryMarket}
        events={[]}
        staff={staff}
        notifySelf={notifySelf}
        canAssign={canAssign}
        today={today}
      />
    ) : null;

  const importSheet =
    wantImport && importSources ? (
      <ImportSheet
        eventId={eventId}
        sources={importSources}
        today={today}
        closeHref={href({ importieren: undefined })}
      />
    ) : null;
  const listMenu = canImport ? (
    <TaskListMenu importHref={href({ importieren: "1", aufgabe: undefined, detail: undefined })} />
  ) : null;

  const isMine = (c: BoardTask) => me !== null && c.assigneeId === me;
  const inScope = (c: BoardTask) =>
    scope === "meine" ? isMine(c) : scope === "offen" ? c.assigneeId === null : true;
  const open = (c: BoardTask) => !isFinishedStatus(c.status);
  const counts = {
    alle: all.filter(open).length,
    meine: all.filter((c) => open(c) && isMine(c)).length,
    offen: all.filter((c) => open(c) && c.assigneeId === null).length,
  };
  const scoped = all.filter(inScope);
  const byCategory = new Map<string, number>();
  for (const c of scoped)
    if (open(c)) byCategory.set(c.category, (byCategory.get(c.category) ?? 0) + 1);
  const byCategoryFiltered = category ? scoped.filter((c) => c.category === category) : scoped;
  const isOverdue = (c: BoardTask) => taskDueness(c, today).kind === "overdue";
  const matchesStatus = (c: BoardTask) => {
    switch (statusFilter) {
      case "offen":
        return !isFinishedStatus(c.status);
      case "ueberfaellig":
        return isOverdue(c);
      case "wartet":
        return c.status === "waiting_external";
      case "blockiert":
        return c.status === "blocked";
      case "erledigt":
        return isFinishedStatus(c.status);
      default:
        return true;
    }
  };
  const subtasksByParent = new Map<string, BoardTask[]>();
  for (const s of subtasks) {
    if (!s.parentId) continue;
    const list = subtasksByParent.get(s.parentId) ?? [];
    list.push(s);
    subtasksByParent.set(s.parentId, list);
  }
  const needle = q ? foldText(q) : "";
  const matchesQuery = (c: BoardTask) => {
    if (!needle) return true;
    if (foldText(c.title).includes(needle)) return true;
    return (subtasksByParent.get(c.id) ?? []).some((s) => foldText(s.title).includes(needle));
  };
  const tasks = byCategoryFiltered.filter((c) => matchesStatus(c) && matchesQuery(c));
  const filtered =
    scope !== "alle" || category !== undefined || statusFilter !== "alle" || needle !== "";
  const scopeLabels: Record<string, string> = {
    alle: t("filter.all"),
    meine: t("filter.mine"),
    offen: t("filter.unassigned"),
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 basis-full flex-col gap-2.5 sm:basis-0 sm:flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <form method="get" action={path} className="min-w-52 flex-1 max-w-xs">
              {scope !== "alle" && <input type="hidden" name="filter" value={scope} />}
              {category && (
                <input type="hidden" name="kategorie" value={TASK_CATEGORY_SLUGS[category]} />
              )}
              {statusFilter !== "alle" && (
                <input type="hidden" name="status" value={statusFilter} />
              )}
              {sortBy === "due" && <input type="hidden" name="sortierung" value="faelligkeit" />}
              <LiveSearch name="q" defaultValue={q} placeholder={t("filter.search")} />
            </form>
            <div className="inline-flex gap-0.5 rounded-lg border border-input bg-sunken p-0.5 text-small">
              {(
                [
                  ["phase", t("filter.sortPhase")],
                  ["due", t("filter.sortDue")],
                ] as const
              ).map(([mode, label]) => (
                <Link
                  key={mode}
                  href={href({ sortierung: mode === "due" ? "faelligkeit" : undefined }) as never}
                  scroll={false}
                  aria-current={sortBy === mode ? "true" : undefined}
                  className={
                    sortBy === mode
                      ? "inline-flex min-h-7 items-center rounded-md bg-card px-2.5 font-medium text-foreground shadow-card"
                      : "inline-flex min-h-7 items-center rounded-md px-2.5 font-medium text-foreground-2 hover:text-foreground"
                  }
                >
                  {label}
                </Link>
              ))}
            </div>
          </div>
          <FilterBar className="min-w-0 gap-y-2.5">
            {scopeKeys.length > 1 && (
              <FilterGroup label={t("tabs.label")}>
                <Segments
                  items={scopeKeys.map((key) => ({
                    key,
                    label: scopeLabels[key] ?? key,
                    href: href({ filter: key === "alle" ? undefined : key }),
                    active: key === scope,
                    count: counts[key as keyof typeof counts],
                  }))}
                />
              </FilterGroup>
            )}
            <FilterGroup label={t("filter.status")}>
              <FilterChips>
                {(
                  [
                    ["alle", t("filter.statusAll"), byCategoryFiltered.length],
                    [
                      "offen",
                      t("filter.statusOpen"),
                      byCategoryFiltered.filter((c) => !isFinishedStatus(c.status)).length,
                    ],
                    [
                      "ueberfaellig",
                      t("filter.statusOverdue"),
                      byCategoryFiltered.filter(isOverdue).length,
                    ],
                    [
                      "wartet",
                      t("filter.statusWaiting"),
                      byCategoryFiltered.filter((c) => c.status === "waiting_external").length,
                    ],
                    [
                      "blockiert",
                      t("filter.statusBlocked"),
                      byCategoryFiltered.filter((c) => c.status === "blocked").length,
                    ],
                    [
                      "erledigt",
                      t("filter.statusDone"),
                      byCategoryFiltered.filter((c) => isFinishedStatus(c.status)).length,
                    ],
                  ] as const
                ).map(([key, label, count]) => (
                  <FilterChip
                    key={key}
                    href={href({ status: key === "alle" ? undefined : key })}
                    active={statusFilter === key}
                    count={key === "alle" ? undefined : count}
                  >
                    {label}
                  </FilterChip>
                ))}
              </FilterChips>
            </FilterGroup>
            <FilterGroup label={t("filter.category")}>
              <FilterChips>
                <FilterChip href={href({ kategorie: undefined })} active={category === undefined}>
                  {t("filter.allCategories")}
                </FilterChip>
                {categories
                  .filter((c) => byCategory.has(c) || c === category)
                  .map((c) => (
                    <FilterChip
                      key={c}
                      href={href({ kategorie: TASK_CATEGORY_SLUGS[c] })}
                      active={category === c}
                      count={byCategory.get(c) ?? 0}
                    >
                      {tTasks(`categories.${c}`)}
                    </FilterChip>
                  ))}
              </FilterChips>
            </FilterGroup>
          </FilterBar>
        </div>
        <div className="flex items-start gap-2">
          {newTask}
          {listMenu}
        </div>
      </div>

      <BoardView
        tasks={tasks}
        subtasks={subtasks}
        staff={staff}
        today={today}
        canWrite={canWrite}
        canAssign={canAssign}
        canDelete={can(actor.role, "task", "delete")}
        eventEndsOn={eventEndsOn}
        eventStartsOn={eventStartsOn}
        filtered={filtered}
        sortBy={sortBy}
      />
      {drawerNode}
      {importSheet}
    </div>
  );
}
