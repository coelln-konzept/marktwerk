import type { PermitCategory, PermitStatus } from "@marktwerk/core";
import {
  Check,
  CircleAlert,
  ClockAlert,
  Hourglass,
  type LucideIcon,
  Minus,
  TimerOff,
  TriangleAlert,
} from "lucide-react";
import type { Tone } from "@/components/ui/status-badge";

/**
 * Permit status visual mapping (colour + icon + text, UX concept §7, ADR 0026).
 */
export const PERMIT_STATUS_STYLE: Record<PermitStatus, { tone: Tone; icon: LucideIcon }> = {
  open: { tone: "critical", icon: CircleAlert },
  applied: { tone: "waiting", icon: Hourglass },
  granted: { tone: "ok", icon: Check },
  not_required: { tone: "neutral", icon: Minus },
};

/**
 * Label key under `permitStatus.*`: external bookings (Toiletten, Strom, …) use
 * "Bestellt" / "Bestätigt" while city permits use "Beantragt" / "Erteilt".
 */
export function permitStatusKey(
  status: PermitStatus,
  category: PermitCategory = "city",
): "open" | "applied" | "ordered" | "granted" | "confirmed" | "not_required" {
  if (status === "applied") return category === "external" ? "ordered" : "applied";
  if (status === "granted") return category === "external" ? "confirmed" : "granted";
  return status;
}

export const PERMIT_ALERT_ICON = {
  datesChanged: TriangleAlert,
  overdue: CircleAlert,
  answerOverdue: ClockAlert,
  expiring: TriangleAlert,
  expired: TimerOff,
} as const;
