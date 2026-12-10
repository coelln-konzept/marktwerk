/**
 * Module switches (not a user setting): the one source of truth for which modules are hidden right now.
 *
 * For now marktwerk is a task monitoring panel for one main user (client feedback, 2026-10). Team task
 * allocation comes back in Phase 4 and finance later. The data, services, permissions and tests of both
 * modules stay untouched; the UI stops rendering them (helpers in `apps/web/src/lib/modules.ts`) and the
 * scheduled jobs of a hidden module do nothing (`installment-reminders` for finance, `payroll-reminders` for
 * team, in `packages/jobs`). To bring a module back, flip its flag to `false` here (and nothing else).
 */
export const HIDDEN_MODULES = {
  team: true,
  finance: true,
  /** Time estimates on tasks and templates (hours per task and event). Data stays; needed again with team allocation. */
  estimates: true,
  /** The Aufgaben layer of the Kalender (user test 2026-11): the Kalender shows markets and deadlines only. */
  calendarTasks: true,
  /**
   * Kernaufgaben (user test 2026-11: reduce complexity, add back once needed): the star, the event's
   * Kernaufgaben panel, the toggles in task and template drawers, and their head start
   * in the due ranking. The `is_key` data stays.
   */
  keyTasks: true,
  /** Vendor booking (Buchung menu, "Buchung geschlossen" chip): Phase 2. */
  booking: true,
  /** Wissen's sidebar entry (cleanup 2026-11-10): the route shows "noch nicht freigeschaltet" (UX-D7). */
  knowledgeBase: true,
  /** Task Mail/WhatsApp reminder settings: hidden until outbound delivery is wired. */
  notifications: true,
} as const;

export type HiddenModule = keyof typeof HIDDEN_MODULES;

/** A set of hidden modules; pages and jobs pass `HIDDEN_MODULES`, tests and other callers may pass none. */
export type ModuleHide = Partial<Record<HiddenModule, boolean>>;
