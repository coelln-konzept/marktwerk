import "server-only";
import { parseMailFence } from "@marktwerk/core";
import { z } from "zod";

/**
 * Server environment, validated once at startup. Import `env` instead of
 * reading process.env directly so a missing variable fails loudly.
 */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url(),
  APP_URL: z.url().default("http://localhost:3000"),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  /** Optional on Vercel: falls back to the deployment URL (preview deployments). */
  BETTER_AUTH_URL: z.url().optional(),
  /**
   * Better Auth's rate limit (login throttle, Fahrplan step 66). Unset: on in production builds (`next start`,
   * Vercel), off in `next dev` and tests. `off` is an escape hatch, e.g. for a long local e2e loop.
   */
  AUTH_RATE_LIMIT: z.enum(["on", "off"]).optional(),
  /** Bearer token the external scheduler sends to /api/cron/* (ADR 0017). */
  CRON_SECRET: z.string().min(32).optional(),
  /** Vercel system variables (hostnames without scheme): this deployment, its branch alias, production. */
  VERCEL_URL: z.string().optional(),
  VERCEL_BRANCH_URL: z.string().optional(),
  VERCEL_PROJECT_PRODUCTION_URL: z.string().optional(),
  /** Where uploaded documents live: plain files under ./.data/files, or an S3-compatible bucket. */
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  /** Directory of the local driver (default `.data/files` in the web app's working directory). */
  STORAGE_LOCAL_DIR: z.string().min(1).optional(),
});

const parsed = schema.parse(process.env);

/**
 * `APP_ENV` (local | preview | production, default local), `MAIL_ALLOWLIST` and `MAIL_CATCH_ALL`: the outbound
 * mail fence (ADR 0023). Parsed here so an invalid value fails at startup; the mail transport in @marktwerk/jobs
 * applies the same rules (`parseMailFence`) when it sends.
 */
const mailFence = parseMailFence(process.env);

export const env = {
  ...parsed,
  APP_ENV: mailFence.appEnv,
  BETTER_AUTH_URL:
    parsed.BETTER_AUTH_URL ??
    (parsed.VERCEL_URL ? `https://${parsed.VERCEL_URL}` : "http://localhost:3000"),
};
