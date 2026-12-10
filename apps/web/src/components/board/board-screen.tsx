import { businessDate, can, isFinishedStatus } from "@marktwerk/core";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { TaskDrawer } from "@/components/task/task-drawer";
import { Drawer } from "@/components/ui/drawer";
import { Segments } from "@/components/ui/filter-bar";
import { LiveSearch } from "@/components/ui/live-search";
import { isModuleHidden } from "@/lib/modules";
import { foldText } from "@/lib/search-query";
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
 * The Checkliste tab of one event (`/veranstaltungen/[id]/board`): search, sort (and the scope once Team is back),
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

  const today = businessDate();
  const canWrite = can(actor.role, "task", "write");
  const teamHidden = isModuleHidden("team");
  const canAssign = !teamHidden && can(actor.role, "task", "assign");
  const me = actor.staffMemberId;

  const scopeKeys = teamHidden ? ["alle"] : ["alle", "meine", "offen"];
  const scopeParam = param(sp.filter);
  const scope = scopeParam && scopeKeys.includes(scopeParam) ? scopeParam : "alle";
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
  const tasks = scoped.filter(matchesQuery);
  const filtered = scope !== "alle" || needle !== "";
  const scopeLabels: Record<string, string> = {
    alle: t("filter.all"),
    meine: t("filter.mine"),
    offen: t("filter.unassigned"),
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* One line: search, sort, (scope once Team is back), then the actions. No status or category
          filters: the phase groups already show what is overdue and next (2026-12-10). */}
      <div className="flex flex-wrap items-center gap-2">
        <form method="get" action={path} className="min-w-52 max-w-xs flex-1">
          {scope !== "alle" && <input type="hidden" name="filter" value={scope} />}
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
        {scopeKeys.length > 1 && (
          <Segments
            items={scopeKeys.map((key) => ({
              key,
              label: scopeLabels[key] ?? key,
              href: href({ filter: key === "alle" ? undefined : key }),
              active: key === scope,
              count: counts[key as keyof typeof counts],
            }))}
          />
        )}
        <div className="ml-auto flex items-center gap-2">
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
