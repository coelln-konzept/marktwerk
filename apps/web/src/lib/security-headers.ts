/**
 * Response headers every route gets (Fahrplan step 66), wired in through `headers()` in next.config.ts.
 *
 * - No framing (clickjacking): `X-Frame-Options: DENY` for old browsers plus CSP `frame-ancestors 'none'`.
 * - `nosniff`: the browser never guesses a type (matters for uploaded documents).
 * - Referrer: other sites see only our origin, never a path with record ids.
 * - HSTS, always sent: browsers ignore it over plain http (localhost), and the app is only served over https
 *   anywhere else (Vercel, the production domain). Two years, without `preload` (that is a one-way commitment for
 *   the whole domain and its owner's call).
 * - Permissions-Policy: no microphone, location or ad-topic APIs. Camera stays allowed for our own pages only;
 *   photo uploads use the phone's camera through the file picker.
 *
 * The CSP is deliberately small: only `frame-ancestors`, `base-uri` and `object-src`, which nothing in the app
 * relies on. A full script/style policy needs per-request nonces from proxy.ts and careful testing
 * of every inline style and the Vercel preview toolbar; not worth the breakage risk before the pilot.
 * Document downloads (`api/documents/[id]`) set their own strict sandbox CSP and are left out of this one, so the
 * two can never collide; that route adds `frame-ancestors 'none'` itself.
 */
export const APP_CSP = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'";

export const HSTS = "max-age=63072000; includeSubDomains";

const baseHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: HSTS },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(), geolocation=(), browsing-topics=()",
  },
];

/** Matches every path except the document download route (which sends its own CSP). */
export const APP_CSP_SOURCE = "/:path((?!api/documents/).*)";

export function securityHeaders() {
  return [
    // `/(.*)`, not `/:path*`: the latter skips `/` itself.
    { source: "/(.*)", headers: baseHeaders },
    { source: APP_CSP_SOURCE, headers: [{ key: "Content-Security-Policy", value: APP_CSP }] },
  ];
}
