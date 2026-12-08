import { businessDate, can, isFinishedStatus } from "@marktwerk/core";
import { getTranslations } from "next-intl/server";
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
import { isModuleHidden } from "@/lib/modules";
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
  const taskParam = param(sp.aufgabe);
  const detailParam = param(sp.detail);
  const openTaskId =
    taskParam ?? (detailParam?.startsWith("task:") ? detailParam.slice(5) : undefined);
  const href = (patch: Record<string, string | undefined>) => hrefWith(path, sp, patch);
  const closeHref = hrefWith(path, sp, { aufgabe: undefined, detail: undefined });

  const [staff, drawer, { tasks: all, subtasks }] = await Promise.all([
    listStaffOptions(),
    openTaskId ? getTaskDetail(actor, openTaskId, today) : Promise.resolve(null),
    listBoardTasks(actor, { eventId, horizonDays: null }, today),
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

  const newTask = canWrite ? (
    <div className="hidden sm:block">
      <NewTaskButton
        eventId={eventId}
        carryMarket={await carryForwardMarketOf(actor, eventId)}
        events={[]}
        staff={staff}
        notifySelf={await getNotifySelf(actor)}
        canAssign={canAssign}
        today={today}
      />
    </div>
  ) : null;

  const canImport = canWrite && can(actor.role, "template", "read");
  const importSheet =
    canImport && param(sp.importieren) === "1" ? (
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
  const scopeLabels: Record<string, string> = {
    alle: t("filter.all"),
    meine: t("filter.mine"),
    offen: t("filter.unassigned"),
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <FilterBar className="min-w-0 basis-full gap-y-2.5 sm:basis-0 sm:flex-1">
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

      <BoardView
        tasks={tasks}
        subtasks={subtasks}
        staff={staff}
        today={today}
        canWrite={canWrite}
        canAssign={canAssign}
        canDelete={can(actor.role, "task", "delete")}
        scopeEventId={eventId}
        eventEndsOn={eventEndsOn}
        eventStartsOn={eventStartsOn}
        filtered={filtered}
      />
      {drawerNode}
      {importSheet}
    </div>
  );
}
