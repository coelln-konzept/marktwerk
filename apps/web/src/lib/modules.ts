import type { HealthDimensions } from "@marktwerk/core";
import { HIDDEN_MODULES, type HiddenModule, type ModuleHide } from "@marktwerk/core/modules/hidden";

/**
 * UI helpers for the module switches. The switches themselves (`HIDDEN_MODULES`) live in @marktwerk/core so the
 * scheduled jobs read the same flags; flip a module there (and nothing else) to bring it back. Every hide in the
 * UI is driven from that one object.
 */
export { HIDDEN_MODULES, type HiddenModule, type ModuleHide };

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
  wissen: { module: "knowledgeBase", path: "/wissen" },
  rechtliches: { module: "team", path: "/einstellungen/rechtliches" },
  aussteller: { module: "booking", path: "/aussteller" },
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
  if (hide.team) {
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
