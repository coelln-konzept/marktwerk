"use client";

import { useTranslations } from "next-intl";

/** Text for an error code from the company services (or a client-side check). */
export function useErrorText() {
  const t = useTranslations("company.errors");
  return (code: string) => (t.has(code as never) ? t(code as never) : t("generic"));
}
