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
  /**
   * Task assignment (assignees on cards, the new-task dialog and the Ablauf list, "Nur meine" in the Kalender).
   * Hidden since the one-main-user panel (client feedback 2026-10). The people and shift area is `staffPlanning`
   * (decision 2026-11-26, shift allocator).
   */
  team: true,
  /** People, contracts, Planung, Stunden, Schichten, the event Team tab, Rechtliches (shift allocator, 2026-11-26). */
  staffPlanning: false,
  finance: true,
  /** Time estimates on tasks and templates (hours per card, column and event). Data stays; needed again with team allocation. */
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
  /** PROTOTYPE on branch exp/stand-allocation: Postfach + Standplan (data in the browser only). */
  standplanPrototype: false,
  /** Wissen's sidebar entry (cleanup 2026-11-10): the route shows "noch nicht freigeschaltet" (UX-D7). */
  knowledgeBase: true,
  /** Task Mail/WhatsApp reminder settings: hidden until outbound delivery is wired. */
  notifications: true,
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
    team: hide.staffPlanning ? null : health.team,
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
  team: { module: "staffPlanning", path: "/team" },
  wissen: { module: "knowledgeBase", path: "/wissen" },
  rechtliches: { module: "staffPlanning", path: "/einstellungen/rechtliches" },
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
  const topLevel = (Object.keys(LOCKED_AREAS) as LockedArea[])
    .filter((area) => isLockedArea(area, hide))
    .flatMap((area) => {
      const { path } = LOCKED_AREAS[area];
      const destination = `/nicht-freigeschaltet/${area}`;
      return [
        { source: path, destination },
        { source: `${path}/:path*`, destination },
      ];
    });
  const eventSubRoutes: { source: string; destination: string }[] = [];
  if (hide.staffPlanning) {
    eventSubRoutes.push({
      source: "/veranstaltungen/:id/team",
      destination: "/nicht-freigeschaltet/team",
    });
  }
  if (hide.finance) {
    eventSubRoutes.push({
      source: "/veranstaltungen/:id/geld",
      destination: "/nicht-freigeschaltet/finanzen",
    });
  }
  return [...topLevel, ...eventSubRoutes];
}
