import "server-only";
import { cookies } from "next/headers";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_COOKIE = "mw_theme";

export const isTheme = (v: unknown): v is Theme => (THEMES as readonly unknown[]).includes(v);

/**
 * The theme is stored in `user_preference` and mirrored to a cookie (like the locale),
 * so the root layout can render the right `data-theme` without a database hit
 * and without a flash before hydration.
 */
export async function getDisplayPreferences(): Promise<{ theme: Theme }> {
  const jar = await cookies();
  const theme = jar.get(THEME_COOKIE)?.value;
  return { theme: isTheme(theme) ? theme : "light" };
}
