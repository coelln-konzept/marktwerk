import type { PermitDisplayState, PermitStatus } from "@marktwerk/core";
import {
  CalendarClock,
  Check,
  CircleAlert,
  ClockAlert,
  History,
  Hourglass,
  type LucideIcon,
  Minus,
  Repeat2,
  TimerOff,
  TriangleAlert,
} from "lucide-react";
import type { Tone } from "@/components/ui/status-badge";

/**
 * Permit states → badge (UX concept §7: Fehlt red ! · Noch nicht fällig grey (logbook) · Beantragt violet ⏳ ·
 * Antwort überfällig amber clock-alert (logbook, research 10) · Erteilt green ✓ · Läuft ab amber ⚠ · Abgelaufen red ⌛ ·
 * Nicht nötig grey –). "In Vorbereitung" and "Abgelehnt" are gone (2026-12-01): a rejection shows as Fehlt with
 * "abgelehnt am …" (`permit.rejected_on`).
 */
export const PERMIT_STATE = {
  missing: { tone: "critical", icon: CircleAlert },
  not_due: { tone: "neutral", icon: CalendarClock },
  applied: { tone: "waiting", icon: Hourglass },
  answer_overdue: { tone: "warn", icon: ClockAlert },
  granted: { tone: "ok", icon: Check },
  expiring: { tone: "warn", icon: TriangleAlert },
  expired: { tone: "critical", icon: TimerOff },
  not_required: { tone: "neutral", icon: Minus },
  past: { tone: "neutral", icon: History },
  superseded: { tone: "neutral", icon: Repeat2 },
} as const satisfies Record<PermitDisplayState, { tone: Tone; icon: LucideIcon }>;

/** The states in the order of the summary strip. */
export const PERMIT_STATE_ORDER: PermitDisplayState[] = [
  "missing",
  "not_due",
  "applied",
  "answer_overdue",
  "granted",
  "expiring",
  "expired",
  "not_required",
  "past",
];

/**
 * The message key (`permitStatus.*`) of a stored status, one word each as in the lists (UX-034): the first step is
 * "Fehlt". The picker offers Fehlt · Beantragt · Erteilt (`PERMIT_FLOW_STEPS`); a retired value reads as Fehlt.
 */
export function permitStatusLabelKey(
  status: PermitStatus,
): "missing" | "applied" | "granted" | "not_required" | "superseded" {
  switch (status) {
    case "applied":
    case "granted":
    case "not_required":
    case "superseded":
      return status;
    default:
      return "missing";
  }
}

export const PERMIT_TYPE_KEYS = [
  "market_permit",
  "market_fixing",
  "water",
  "signage",
  "no_parking",
  "toilets",
  "landowner_ok",
  "gema",
  "safety_concept",
  "traffic_order",
  "catering",
  "insurance",
  "other",
] as const;
