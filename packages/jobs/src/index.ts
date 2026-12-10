import type { Database } from "@marktwerk/db";
import { dailyDigest } from "./daily-digest";
import { deadlineSweep } from "./deadline-sweep";
import { installmentReminders } from "./installment-reminders";
import { obligationReminders } from "./obligation-reminders";
import { payrollReminders } from "./payroll-reminders";
import { sendQueuedEmails } from "./send-emails";
import { taskRollover } from "./task-rollover";

/**
 * Every scheduled job, keyed by name. The worker schedules these with pg-boss;
 * on serverless hosting an external scheduler calls /api/cron/<name> (ADR 0017).
 * A new job also goes into .github/workflows/cron.yml (plan step and dispatch options; a test checks it).
 * Handlers must be idempotent: they can run twice or late.
 */
export const JOBS = {
  "deadline-sweep": { cron: "*/15 * * * *", run: (db: Database) => deadlineSweep(db) },
  "task-rollover": { cron: "5 0 * * *", run: (db: Database) => taskRollover(db) },
  "daily-digest": { cron: "0 7 * * *", run: (db: Database) => dailyDigest(db) },
  // Date-based, so hourly is plenty; the dedupe keys make repeated runs harmless. The installment and payroll
  // reminders stay scheduled but do nothing while Finanzen / Team are hidden (`HIDDEN_MODULES` in @marktwerk/core).
  "obligation-reminders": { cron: "5 * * * *", run: (db: Database) => obligationReminders(db) },
  "installment-reminders": { cron: "10 * * * *", run: (db: Database) => installmentReminders(db) },
  "payroll-reminders": { cron: "5 7 * * *", run: (db: Database) => payrollReminders(db) },
  /** Delivers the queued emails (immediate ones and the digest) every 5 minutes. */
  "send-emails": { cron: "*/5 * * * *", run: (db: Database) => sendQueuedEmails(db) },
} as const satisfies Record<string, { cron: string; run: (db: Database) => Promise<unknown> }>;

export type JobName = keyof typeof JOBS;

/** Re-exported so the worker can validate the mail fence variables at startup without depending on core. */
export { type AppEnv, parseMailFence } from "@marktwerk/core";
export { sendSmtp } from "./mail/smtp";
export { createLogTransport, createMailTransport, type MailTransport } from "./mail/transport";
export { CLAIM_TIMEOUT_MS } from "./send-emails";
export {
  dailyDigest,
  deadlineSweep,
  installmentReminders,
  obligationReminders,
  payrollReminders,
  sendQueuedEmails,
  taskRollover,
};
