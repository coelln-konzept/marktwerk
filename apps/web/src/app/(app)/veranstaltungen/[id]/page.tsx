import { businessDate, can } from "@marktwerk/core";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { NotesForm } from "@/components/event-detail/notes-form";
import {
  DatesPanel,
  FactsPanel,
  KeyTasksPanel,
  MissingPanel,
  NotesExcerpt,
  StatusLine,
  TeamSummaryPanel,
} from "@/components/event-detail/overview-panels";
import { NextTimeOverviewPanel } from "@/components/next-time-notes/next-time-note-panels";
import { PermitDrawer } from "@/components/permits/permit-drawer";
import { TaskDrawer } from "@/components/task/task-drawer";
import { Drawer } from "@/components/ui/drawer";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { Panel, PanelBody } from "@/components/ui/panel";
import { isModuleVisible } from "@/lib/modules";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import { getEventOverview } from "@/server/queries/event-overview";
import { getEvent } from "@/server/queries/events";
import { getEventNextTimeNotes } from "@/server/queries/next-time-notes";
import { getEventPlanning } from "@/server/queries/planning";
import { getTaskDetail, listStaffOptions } from "@/server/queries/tasks";
import { requirePermission } from "@/server/session";

/**
 * Tab "Zusammenfassung": is this market on track, and what's missing? Status line, Was fehlt, Kernaufgaben,
 * Nächste Termine; Eckdaten and Marktregeln stay collapsed. Task rows open the task drawer
 * (`?aufgabe=<id>`), permit rows the permit drawer (`?genehmigung=<id>`), both right here.
 */
export default async function EventOverviewPage({
  params,
  searchParams,
}: PageProps<"/veranstaltungen/[id]">) {
  await requirePermission("event", "read");
  const { id } = await params;
  const actor = await getActor();
  const event = await getEvent(actor, id);
  if (!event) notFound();
  const today = businessDate();
  const tDetail = await getTranslations("eventDetail");
  const canWrite = can(actor.role, "event", "write");
  const canWriteTasks = can(actor.role, "task", "write");
  const [overview, nextTime] = await Promise.all([
    getEventOverview(
      actor,
      {
        id: event.id,
        presetId: event.preset?.id ?? null,
        season: Number(event.startsOn.slice(0, 4)),
        startsOn: event.startsOn,
        endsOn: event.endsOn,
      },
      today,
    ),
    getEventNextTimeNotes(actor, event, today),
  ]);

  // "N offene Schichten" in the team summary: only for team:read and only when the event has needs.
  const showTeam = isModuleVisible("staffPlanning");
  const plan =
    showTeam && can(actor.role, "team", "read") ? await getEventPlanning(event.id) : null;
  const openShifts = plan && plan.days.length > 0 ? plan.openTotal : null;

  const sp = await searchParams;
  const taskId = param(sp.aufgabe);
  const permitId = param(sp.genehmigung);
  const closeHref = `/veranstaltungen/${event.id}`;
  let drawer: React.ReactNode = null;
  if (permitId && can(actor.role, "permit", "read")) {
    drawer = (
      <PermitDrawer id={permitId} closeHref={hrefWith(closeHref, sp, { genehmigung: undefined })} />
    );
  } else if (taskId && can(actor.role, "task", "read")) {
    const t = await getTranslations("board");
    const detail = await getTaskDetail(actor, taskId, today);
    drawer = detail ? (
      <TaskDrawer
        task={detail}
        staff={await listStaffOptions()}
        canWrite={canWriteTasks}
        canAssign={false}
        canDelete={can(actor.role, "task", "delete")}
        today={today}
        closeHref={closeHref}
      />
    ) : (
      <Drawer kind={t("drawer.label")} title={t("drawer.notFound")} closeHref={closeHref}>
        <p className="text-muted-foreground text-small">{t("drawer.notFoundHint")}</p>
      </Drawer>
    );
  }

  return (
    <KeyboardRows className="flex flex-col gap-6">
      <StatusLine event={event} overview={overview} />
      <NextTimeOverviewPanel
        event={event}
        notes={nextTime}
        canWrite={can(actor.role, "nextTimeNote", "write")}
      />
      {canWrite ? (
        <Panel title={tDetail("tabs.notes")} titleId="inline-notes-title">
          <PanelBody>
            <NotesForm eventId={event.id} notes={event.notes ?? ""} />
          </PanelBody>
        </Panel>
      ) : (
        <NotesExcerpt event={event} />
      )}
      <MissingPanel event={event} overview={overview} today={today} canWrite={canWriteTasks} />
      <div
        className={
          isModuleVisible("keyTasks")
            ? "grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-2"
            : "flex flex-col gap-6"
        }
      >
        {isModuleVisible("keyTasks") && (
          <KeyTasksPanel event={event} overview={overview} today={today} canWrite={canWriteTasks} />
        )}
        <DatesPanel event={event} today={today} />
      </div>
      <FactsPanel event={event} canWrite={canWrite} />
      {showTeam && <TeamSummaryPanel event={event} openShifts={openShifts} />}
      {drawer}
    </KeyboardRows>
  );
}
