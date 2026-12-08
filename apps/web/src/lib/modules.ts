import type { HealthDimensions } from "@marktwerk/core";

/**
 * UI-level module switches (not a user setting).
 *
 * For now marktwerk is a task monitoring panel for one main user (client feedback, 2026-10). Team task
 * allocation comes back in Phase 4 and finance later. The data, services, permissions and tests of both
 * modules stay untouched; only the UI stops rendering them. To bring a module back, flip its flag to
 * `false` here (and nothing else): every hide in the UI is driven from this one object.
 */
export const HIDDEN_MODULES = {
  team: true,
  finance: true,
  /** Time estimates on tasks and templates (hours per card, column and event). Data stays; needed again with team allocation. */
  estimates: true,
  /**
   * The bell and Benachrichtigungen. Back with the company-wide notification center (decision
   * 2026-10-22): owner and manager see every important item once, no team set-up needed.
   */
  notifications: false,
  /**
   * Only the bell in the top bar (user test 2026-11: "I don't even need the notification"). The
   * Benachrichtigungen page is folded into the Übersicht (UX-D11): `/benachrichtigungen` redirects to `/`
   * (`next.config.ts`) and nothing links to it; notifications are still recorded for the digest and e-mail.
   */
  notificationBell: true,
  /** The Aufgaben layer of the Kalender (user test 2026-11): the Kalender shows markets and deadlines only. */
  calendarTasks: true,
  /**
   * Kernaufgaben (user test 2026-11: reduce complexity, add back once needed): the star, the event's
   * Kernaufgaben panel, the Board Matrix, the toggles in task and template drawers, and their head start
   * in the due ranking. The `is_key` data stays.
   */
  keyTasks: true,
  /**
   * The global Board's sidebar entry (handwritten notes 2026-11: it adds nothing the Übersicht, the
   * Veranstaltungen list and each event's Checkliste don't show). Nothing links to `/board` any more ("+ Neu
   * → Aufgabe" and Strg+K open the new-task dialog on the Übersicht); the route shows "noch nicht freigeschaltet" (UX-D7).
   */
  globalBoard: true,
  /** Vendor booking (Buchung menu, "Buchung geschlossen" chip): Phase 2. */
  booking: true,
  /** Wissen's sidebar entry (cleanup 2026-11-10): the route shows "noch nicht freigeschaltet" (UX-D7). */
  knowledgeBase: true,
} as const;

export type HiddenModule = keyof typeof HIDDEN_MODULES;

/** A set of hidden modules; pages pass `HIDDEN_MODULES`, tests and other callers may pass none. */
export type ModuleHide = Partial<Record<HiddenModule, boolean>>;

/** True when the module's UI must not be rendered. */
export function isModuleHidden(module: HiddenModule): boolean {
  return HIDDEN_MODULES[module];
}

/** True when the module's UI is shown. */
export function isModuleVisible(module: HiddenModule): boolean {
  return !HIDDEN_MODULES[module];
}

/** Event health without the dimensions of hidden modules (team, money), so "overall" ignores them too. */
export function maskHealth(
  health: HealthDimensions,
  hide: ModuleHide = HIDDEN_MODULES,
): HealthDimensions {
  return {
    ...health,
    team: hide.team ? null : health.team,
    money: hide.finance ? null : health.money,
  };
}

/**
 * The routes of hidden modules (decision UX-D7, 2026-12-01). While its module is hidden, each route and every
 * sub-route shows the one "noch nicht freigeschaltet" page (`/nicht-freigeschaltet/<area>`, rewritten in
 * `next.config.ts`, so the address stays as typed). Flipping the module's flag above brings the route back.
 */
export const LOCKED_AREAS = {
  finanzen: { module: "finance", path: "/finanzen" },
  team: { module: "team", path: "/team" },
  board: { module: "globalBoard", path: "/board" },
  wissen: { module: "knowledgeBase", path: "/wissen" },
  rechtliches: { module: "team", path: "/einstellungen/rechtliches" },
} as const satisfies Record<string, { module: HiddenModule; path: string }>;

export type LockedArea = keyof typeof LOCKED_AREAS;

/** True for an area whose module is hidden right now. */
export function isLockedArea(area: string, hide: ModuleHide = HIDDEN_MODULES): area is LockedArea {
  return (
    Object.hasOwn(LOCKED_AREAS, area) && hide[LOCKED_AREAS[area as LockedArea].module] === true
  );
}

/** Rewrites for `next.config.ts`: every hidden area, with and without sub-routes, to its locked page. */
export function lockedAreaRewrites(hide: ModuleHide = HIDDEN_MODULES) {
  return (Object.keys(LOCKED_AREAS) as LockedArea[])
    .filter((area) => isLockedArea(area, hide))
    .flatMap((area) => {
      const { path } = LOCKED_AREAS[area];
      const destination = `/nicht-freigeschaltet/${area}`;
      return [
        { source: path, destination },
        { source: `${path}/:path*`, destination },
      ];
    });
}
