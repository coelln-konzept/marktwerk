/** Where a task notification goes ("Benachrichtigung senden an"). Nothing is sent until mail/WhatsApp are connected. */
export const NOTIFY_CHANNELS = ["email", "whatsapp"] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];

export const NOTIFY_TIMINGS = [
  "on_create",
  "due_day",
  "before_1d",
  "before_3d",
  "before_7d",
  "custom",
] as const;
export type NotifyTiming = (typeof NOTIFY_TIMINGS)[number];

export type NotifySetting = {
  channels: NotifyChannel[];
  timing: NotifyTiming | null;
  at: Date | null;
};
export type NotifyProblem =
  | "timing_required"
  | "at_required"
  | "due_required"
  | "unexpected_timing";

/** Whether a notify setting is consistent; `hasDue` says whether the task has a due date. */
export function checkNotifySetting(s: NotifySetting, hasDue: boolean): NotifyProblem | null {
  if (s.channels.length === 0) return s.timing || s.at ? "unexpected_timing" : null;
  if (!s.timing) return "timing_required";
  if (s.timing === "custom") return s.at ? null : "at_required";
  if (s.at) return "unexpected_timing";
  if (s.timing !== "on_create" && !hasDue) return "due_required";
  return null;
}
