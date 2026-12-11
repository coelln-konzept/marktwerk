import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it } from "vitest";
import { APP_CSP, HSTS, securityHeaders } from "@/lib/security-headers";
import nextConfig from "../../next.config";

/** The headers Next.js would add to `path`, matched the way it matches `headers()` sources (last one wins). */
async function headersFor(path: string) {
  const rules = await nextConfig.headers?.();
  const result = new Map<string, string>();
  for (const rule of rules ?? []) {
    if (getPathMatch(rule.source, { strict: true })(path) === false) continue;
    for (const { key, value } of rule.headers) result.set(key.toLowerCase(), value);
  }
  return result;
}

describe("security headers (step 66)", () => {
  it("are wired into next.config.ts", async () => {
    expect(await nextConfig.headers?.()).toEqual(securityHeaders());
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it.each([
    "/",
    "/login",
    "/veranstaltungen/abc",
    "/api/auth/sign-in/email",
    "/api/documents",
    "/api/health",
  ])("protect %s", async (path) => {
    const headers = await headersFor(path);
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("strict-transport-security")).toBe(HSTS);
    expect(headers.get("permissions-policy")).toContain("microphone=()");
    expect(headers.get("content-security-policy")).toBe(APP_CSP);
  });

  it("leave the CSP of document downloads to the route itself", async () => {
    const headers = await headersFor("/api/documents/0193b1c2-aaaa-7bbb-8ccc-123456789abc");
    expect(headers.get("content-security-policy")).toBeUndefined();
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("keep the app CSP to directives that can't break a page", () => {
    const directives = APP_CSP.split(";").map((part) => part.trim().split(" ")[0]);
    expect(directives).toEqual(["frame-ancestors", "base-uri", "object-src"]);
    expect(APP_CSP).toContain("frame-ancestors 'none'");
  });
});
