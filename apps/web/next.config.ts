import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { lockedAreaRewrites } from "./src/lib/modules";
import { securityHeaders } from "./src/lib/security-headers";

// The monorepo keeps one .env at the root; Next.js only loads env files from apps/web.
// In production the platform provides real environment variables instead.
try {
  process.loadEnvFile(new URL("../../.env", import.meta.url));
} catch {
  // no root .env (CI/production)
}

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  // Self-contained server build so we can deploy to Vercel or a Docker host (ADR 0006).
  output: "standalone",
  // Internal workspace packages ship TypeScript source.
  transpilePackages: ["@marktwerk/core", "@marktwerk/db", "@marktwerk/jobs"],
  // Cache Components is off on purpose: almost every screen is per-user and
  // behind login, so the static-shell model adds friction without benefit (ADR 0004).
  typedRoutes: true,
  // No dev-tools badge in `next dev`: it sits over the profile button bottom left and breaks local e2e runs.
  // Compile and runtime errors still show; production builds (CI e2e) never have it.
  devIndicators: false,
  experimental: {
    // enables forbidden()/unauthorized() used by requirePermission()
    authInterrupts: true,
  },
  // No `X-Powered-By: Next.js`.
  poweredByHeader: false,
  // Clickjacking, sniffing, referrer, HSTS and permissions headers on every route (src/lib/security-headers.ts).
  async headers() {
    return securityHeaders();
  },
  // Old German route name for vendors; keep bookmarks working.
  async redirects() {
    return [
      { source: "/haendler", destination: "/aussteller", permanent: true },
      { source: "/haendler/:path*", destination: "/aussteller/:path*", permanent: true },
      // "Logbuch" became "Genehmigungen" (UX pass 2026-10-22); query strings (?genehmigung=<id>) pass through.
      { source: "/logbuch", destination: "/genehmigungen", permanent: true },
      { source: "/logbuch/:path*", destination: "/genehmigungen/:path*", permanent: true },
      // Benachrichtigungen is folded into the Übersicht (UX-D11); `?aufgabe=<id>` passes through and opens the task.
      { source: "/benachrichtigungen", destination: "/", permanent: false },
      { source: "/benachrichtigungen/:path*", destination: "/", permanent: false },
    ];
  },
  // Routes of hidden modules show the "noch nicht freigeschaltet" page, the address stays (UX-D7, lib/modules.ts).
  async rewrites() {
    return { beforeFiles: lockedAreaRewrites(), afterFiles: [], fallback: [] };
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
