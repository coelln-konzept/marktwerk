import { businessDate, can, daysBetween, endOfIsoWeek, isFinishedStatus } from "@marktwerk/core";
import { UserRoundX } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { TaskDrawer } from "@/components/task/task-drawer";
import { Drawer } from "@/components/ui/drawer";
import {
  FilterBar,
  FilterChip,
  FilterChips,
  FilterDisclosure,
  FilterGroup,
  Segments,
} from "@/components/ui/filter-bar";
import { EmptyState } from "@/components/ui/states";
import { formatWeek } from "@/lib/format";
import { isModuleHidden } from "@/lib/modules";
import { categoryFromSlug, filterCategories, TASK_CATEGORY_SLUGS } from "@/lib/task-ui";
import { hrefWith, param } from "@/lib/url";
import type { Actor } from "@/server/actor";
import { getKeyTaskMatrix, getReadinessList } from "@/server/queries/board-overview";
import { getEventOverview } from "@/server/queries/event-overview";
import {
  type BoardTask,
  carryForwardMarketOf,
  getNotifySelf,
  getPeopleRail,
  getTaskDetail,
  getWorkload,
  listBoardTasks,
  listStaffOptions,
  listTaskEventOptions,
} from "@/server/queries/tasks";
import { listImportSources } from "@/server/services/task-import";
import { BoardView } from "./board-view";
import { ImportSheet, TaskListMenu } from "./import-sheet";
import { KeyTaskMatrixView } from "./key-task-matrix";
import { MarketPanel } from "./market-panel";
import { NewTaskButton } from "./new-task-dialog";
import { ReadinessList } from "./readiness-list";
import { WorkloadTable } from "./workload-table";

type SearchParams = Record<string, string | string[] | undefined>;
type ViewKey = "bereitschaft" | "matrix" | "spalten" | "ablauf" | "person" | "arbeitslast";

/**
 * The board of one event (tab "Checkliste") or across all events (`/board`): toolbar with views and
 * filters, the readiness list, matrix, kanban / swimlanes or the workload table, the people rail, and the
 * task drawer when `?aufgabe=<id>` is set. All state is in the URL, so every view is linkable. Old
 * `?ansicht=gruppiert|gruppen` links land on the default view (Bereitschaft).
 */
export async function BoardScreen({
  eventId,
  eventStartsOn,
  eventEndsOn,
  path,
  searchParams: sp,
  actor,
}: {
  eventId?: string;
  /** Event board: the event's first and last day (tasks due later are follow-up work). */
  eventStartsOn?: string;
  eventEndsOn?: string;
  path: string;
  searchParams: SearchParams;
  actor: Actor;
}) {
  const t = await getTranslations("board");
  const tTasks = await getTranslations("tasks");
  const locale = await getLocale();
  const today = businessDate();
  const eventMode = eventId !== undefined;
  const canWrite = can(actor.role, "task", "write");
  // Team allocation is hidden for now (lib/modules.ts): no assignees, people rail, swimlanes or workload.
  const teamHidden = isModuleHidden("team");
  const canAssign = !teamHidden && can(actor.role, "task", "assign");
  const me = actor.staffMemberId;

  // ---- URL state
  // The event tab is a Checkliste (user test 2026-11): Ablauf first, no Spalten; old `?ansicht=spalten`
  // links land on it.
  const allViews: ViewKey[] = eventMode
    ? ["ablauf", "person"]
    : ["bereitschaft", "matrix", "spalten", "person", "arbeitslast"];
  // The Matrix is markets x Kernaufgaben, so it goes with them (lib/modules.ts `keyTasks`).
  const views = allViews.filter(
    (v) =>
      !(teamHidden && (v === "person" || v === "arbeitslast")) &&
      !(v === "matrix" && isModuleHidden("keyTasks")),
  );
  const viewParam = param(sp.ansicht);
  const view: ViewKey = views.find((v) => v === viewParam) ?? (views[0] as ViewKey);
  const scopeParam = eventMode ? param(sp.filter) : param(sp.tab);
  // "Meine" and "Nicht zugewiesen" are assignee filters: gone with the team module, only "alle" is left.
  const scopeKeys = teamHidden
    ? ["alle"]
    : eventMode
      ? ["alle", "meine", "offen"]
      : ["meine", "alle", "offen"];
  const defaultScope = teamHidden || eventMode ? "alle" : me ? "meine" : "alle";
  const scope = scopeParam && scopeKeys.includes(scopeParam) ? scopeParam : defaultScope;
  const scopeUrlKey = eventMode ? "filter" : "tab";
  const categories = filterCategories();
  const categoryParam = categoryFromSlug(param(sp.kategorie));
  const category = categories.find((c) => c === categoryParam);
  const horizonParam = param(sp.zeitraum);
  const horizon = horizonParam === "woche" || horizonParam === "alle" ? horizonParam : "14";
  const horizonDays =
    eventMode || horizon === "alle"
      ? null
      : horizon === "woche"
        ? daysBetween(today, endOfIsoWeek(today))
        : 14;
  const taskParam = param(sp.aufgabe);
  const detailParam = param(sp.detail);
  const openTaskId =
    taskParam ?? (detailParam?.startsWith("task:") ? detailParam.slice(5) : undefined);
  const href = (patch: Record<string, string | undefined>) => hrefWith(path, sp, patch);
  const closeHref = hrefWith(path, sp, { aufgabe: undefined, detail: undefined });

  const staff = await listStaffOptions();
  const drawer = openTaskId ? await getTaskDetail(actor, openTaskId, today) : null;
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

  const events = !eventMode && canWrite ? await listTaskEventOptions(actor, today) : [];
  // On phones the top bar's "Neu" opens the same dialog (?neu=1), so this button stays out of the filter area.
  const newTask = canWrite ? (
    <div className="hidden sm:block">
      <NewTaskButton
        eventId={eventId}
        carryMarket={eventId ? await carryForwardMarketOf(actor, eventId) : null}
        events={events}
        staff={staff}
        notifySelf={await getNotifySelf(actor)}
        canAssign={canAssign}
        today={today}
      />
    </div>
  ) : null;

  // "Aufgaben importieren…" (spec B2): the "…" menu of a date's task list and its side sheet (`?importieren=1`).
  const canImport = eventMode && canWrite && can(actor.role, "template", "read");
  const importSheet =
    canImport && eventId && param(sp.importieren) === "1" ? (
      <ImportSheet
        eventId={eventId}
        sources={await listImportSources(actor, eventId)}
        today={today}
        closeHref={href({ importieren: undefined })}
      />
    ) : null;
  const listMenu = canImport ? (
    <TaskListMenu importHref={href({ importieren: "1", aufgabe: undefined, detail: undefined })} />
  ) : null;

  const viewSwitch = views.length > 1 && (
    <FilterGroup label={t("view.label")} hideLabel={eventMode && scopeKeys.length === 1}>
      <Segments
        items={views.map((key) => ({
          key,
          label: t(`view.${key}`),
          href: href({ ansicht: key === views[0] ? undefined : key }),
          active: key === view,
        }))}
      />
    </FilterGroup>
  );

  const horizonSwitch = !eventMode && (
    <FilterGroup label={t("horizon.label")}>
      <Segments
        items={(["woche", "14", "alle"] as const).map((key) => ({
          key,
          label: t(`horizon.${key}`),
          href: href({ zeitraum: key === "14" ? undefined : key }),
          active: horizon === key,
        }))}
      />
    </FilterGroup>
  );

  // ---- workload table (across events)
  if (!eventMode && view === "arbeitslast") {
    const workload = await getWorkload(actor, today, 8);
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <FilterBar>{viewSwitch}</FilterBar>
          {newTask}
        </div>
        <WorkloadTable workload={workload} />
        {drawerNode}
      </div>
    );
  }

  // ---- Bereitschaft / Matrix (one row per upcoming market)
  if (!eventMode && (view === "bereitschaft" || view === "matrix")) {
    const taskHref = (id: string) => href({ aufgabe: id, detail: undefined });
    const readiness =
      view === "bereitschaft"
        ? await getReadinessList(actor, { horizonDays, category }, today)
        : null;
    const matrix = view === "matrix" ? await getKeyTaskMatrix(actor, { horizonDays }, today) : null;
    // The market panel ("event manager") under a Bereitschaft row: `?markt=<eventId>`.
    const openRow = readiness?.rows.find((r) => r.id === param(sp.markt)) ?? null;
    const categoryCounts = readiness?.categoryCounts ?? {};
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <FilterBar className="min-w-0 basis-full gap-y-2.5 sm:basis-0 sm:flex-1">
            {viewSwitch}
            {horizonSwitch}
            {readiness && (
              <FilterDisclosure
                inline
                label={t("filter.button")}
                summary={category ? tTasks(`categories.${category}`) : null}
              >
                <FilterGroup label={t("filter.category")}>
                  <FilterChips>
                    <FilterChip
                      href={href({ kategorie: undefined })}
                      active={category === undefined}
                    >
                      {t("filter.allCategories")}
                    </FilterChip>
                    {categories
                      .filter((c) => categoryCounts[c] || c === category)
                      .map((c) => (
                        <FilterChip
                          key={c}
                          href={href({ kategorie: TASK_CATEGORY_SLUGS[c] })}
                          active={category === c}
                          count={categoryCounts[c] ?? 0}
                        >
                          {tTasks(`categories.${c}`)}
                        </FilterChip>
                      ))}
                  </FilterChips>
                </FilterGroup>
              </FilterDisclosure>
            )}
          </FilterBar>
          {newTask}
        </div>
        {readiness && (
          <ReadinessList
            rows={readiness.rows}
            today={today}
            taskHref={taskHref}
            openId={openRow?.id}
            panel={
              openRow ? (
                <MarketPanel
                  event={openRow}
                  overview={await getEventOverview(actor, openRow, today)}
                  today={today}
                  canWrite={canWrite}
                  taskHref={taskHref}
                />
              ) : null
            }
            panelHref={(id) => href({ markt: id ?? undefined, aufgabe: undefined })}
          />
        )}
        {matrix && <KeyTaskMatrixView matrix={matrix} taskHref={taskHref} />}
        {drawerNode}
      </div>
    );
  }

  // ---- cards
  // `subtasks` (event board only) show under their parent; filters and counts work on the top-level tasks.
  const [{ tasks: all, subtasks, truncated }, rail] = await Promise.all([
    listBoardTasks(actor, { eventId, horizonDays }, today),
    teamHidden ? Promise.resolve(null) : getPeopleRail(actor, { eventId }, today),
  ]);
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
  const tasks = category ? scoped.filter((c) => c.category === category) : scoped;
  const filtered = scope !== "alle" || category !== undefined;

  const scopeLabels: Record<string, string> = eventMode
    ? { alle: t("filter.all"), meine: t("filter.mine"), offen: t("filter.unassigned") }
    : { alle: t("tabs.all"), meine: t("tabs.mine"), offen: t("tabs.unassigned") };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <FilterBar className="min-w-0 basis-full gap-y-2.5 sm:basis-0 sm:flex-1">
          {viewSwitch}
          {scopeKeys.length > 1 && (
            <FilterGroup label={t("tabs.label")}>
              <Segments
                items={scopeKeys.map((key) => ({
                  key,
                  label: scopeLabels[key] ?? key,
                  href: href({ [scopeUrlKey]: key === defaultScope ? undefined : key }),
                  active: key === scope,
                  count: counts[key as keyof typeof counts],
                }))}
              />
            </FilterGroup>
          )}
          {horizonSwitch}
          <FilterDisclosure
            inline
            label={t("filter.button")}
            summary={category ? tTasks(`categories.${category}`) : null}
          >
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
          </FilterDisclosure>
        </FilterBar>
        <div className="flex items-start gap-2">
          {newTask}
          {listMenu}
        </div>
      </div>

      {!eventMode && scope === "meine" && !me ? (
        <div className="rounded-xl border bg-card">
          <EmptyState icon={UserRoundX} title={t("empty.noStaff")} hint={t("empty.noStaffHint")} />
        </div>
      ) : (
        <BoardView
          tasks={tasks}
          subtasks={subtasks}
          staff={staff}
          rail={rail}
          today={today}
          weekLabel={formatWeek(today, locale)}
          canWrite={canWrite}
          canAssign={canAssign}
          canDelete={can(actor.role, "task", "delete")}
          scopeEventId={eventId ?? null}
          eventEndsOn={eventEndsOn ?? null}
          eventStartsOn={eventStartsOn ?? null}
          layout={view === "person" ? "person" : view === "ablauf" ? "ablauf" : "columns"}
          filtered={filtered}
          truncated={truncated}
        />
      )}
      {drawerNode}
      {importSheet}
    </div>
  );
}
