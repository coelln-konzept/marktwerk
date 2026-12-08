"use server";

import { user, userPreference } from "@marktwerk/db/schema";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE } from "@/i18n/config";
import { db } from "@/server/db";
import { isTheme, THEME_COOKIE } from "@/server/preferences";
import { requireUser } from "@/server/session";

const COOKIE = { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" } as const;

export async function setLocale(locale: string) {
  const current = await requireUser();
  if (!isLocale(locale)) return;
  await db.update(user).set({ locale }).where(eq(user.id, current.id));
  (await cookies()).set(LOCALE_COOKIE, locale, COOKIE);
  revalidatePath("/", "layout");
}

/** The theme is a preference: stored per user, mirrored to a cookie, no audit log (ADR 0019). */
export async function setDisplayPreference(input: { theme?: string }) {
  const current = await requireUser();
  const patch: { theme?: "system" | "light" | "dark" } = {};
  if (isTheme(input.theme)) patch.theme = input.theme;
  if (!patch.theme) return;
  await db
    .insert(userPreference)
    .values({ userId: current.id, ...patch })
    .onConflictDoUpdate({ target: userPreference.userId, set: patch });
  const jar = await cookies();
  if (patch.theme) jar.set(THEME_COOKIE, patch.theme, COOKIE);
  revalidatePath("/", "layout");
}
