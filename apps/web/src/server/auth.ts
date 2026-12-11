import "server-only";
import { ROLES, type Role } from "@marktwerk/core";
import { account, rateLimit, session, user, verification } from "@marktwerk/db/schema";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements } from "better-auth/plugins/admin/access";
import { db } from "./db";
import { env } from "./env";

/**
 * Better Auth's access control only governs *user management* endpoints
 * (create user, set role, ban…). Domain permissions live in
 * @marktwerk/core `can()`.
 */
const ac = createAccessControl(defaultStatements);
const noAdminRights = ac.newRole({ user: [], session: [] });
const roles = {
  owner: adminAc,
  manager: noAdminRights,
  staff: noAdminRights,
  field: noAdminRights,
} satisfies Record<Role, unknown>;

/**
 * Exact origins only: a pattern like `marktwerk-*.vercel.app` would also match other people's
 * Vercel projects. The Vercel URLs let a deployment's own hash and branch links sign in.
 */
const trustedOrigins = [
  env.BETTER_AUTH_URL,
  env.APP_URL,
  ...[env.VERCEL_URL, env.VERCEL_BRANCH_URL, env.VERCEL_PROJECT_PRODUCTION_URL]
    .filter((host) => host !== undefined && host !== "")
    .map((host) => `https://${host}`),
];

/**
 * Password length for every login: Better Auth checks it on its own endpoints, `services/users.ts` when the
 * owner sets a password. The maximum is Better Auth's default, stated so both use the same numbers.
 */
export const PASSWORD_LENGTH = { min: 10, max: 128 } as const;

/**
 * Sign-in throttle: at most 10 attempts per client IP; after that the IP waits until a minute has passed since its
 * last allowed attempt (Better Auth answers 429, the login form shows `login.errorRateLimit`). Counted per IP, so a
 * shared office connection shares the budget: 10 leaves room for a team signing in at the same time.
 */
export const SIGN_IN_RATE_LIMIT = { window: 60, max: 10 } as const;

export const auth = betterAuth({
  appName: "marktwerk",
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user, session, account, verification, rateLimit },
  }),
  rateLimit: {
    enabled: env.AUTH_RATE_LIMIT ? env.AUTH_RATE_LIMIT === "on" : env.NODE_ENV === "production",
    // In Postgres, not in memory: every serverless instance sees the same counters.
    storage: "database",
    // Every other auth path keeps Better Auth's defaults (100 per 10 s; change-password 3 per 10 s).
    customRules: { "/sign-in/email": SIGN_IN_RATE_LIMIT },
  },
  advanced: {
    ipAddress: {
      // Vercel overwrites x-forwarded-for with the one client IP, so it can't be spoofed there. Behind a proxy
      // that appends to the header instead, Better Auth can't tell the client apart and every request shares
      // one bucket (it logs a warning); set `trustedProxies` for that host then.
      ipAddressHeaders: ["x-forwarded-for"],
    },
  },
  emailAndPassword: {
    enabled: true,
    // No self-signup: the owner creates logins in Einstellungen → Benutzer (services/users.ts).
    disableSignUp: true,
    minPasswordLength: PASSWORD_LENGTH.min,
    maxPasswordLength: PASSWORD_LENGTH.max,
  },
  user: {
    additionalFields: {
      locale: { type: "string", defaultValue: "de", input: false },
      phone: { type: "string", required: false, input: false },
    },
  },
  session: {
    // 30 days, renewed at most once a day while in use (sliding): someone who opens the app once a month stays
    // signed in. Deactivating a login (Einstellungen → Benutzer) ends its sessions at once.
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
  },
  plugins: [
    admin({ ac, roles, defaultRole: "staff", adminRoles: ["owner"] }),
    // must stay last: lets server actions set auth cookies
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
export { ROLES };
