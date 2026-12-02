"use client";

import { useTranslations } from "next-intl";
import { NETWORK_ERROR } from "@/lib/call-action";

/**
 * Text for an error code from the company services (or a client-side check), or for a call that never got an
 * answer (`network` from `callAction`).
 */
export function useErrorText() {
  const t = useTranslations("company.errors");
  const tErrors = useTranslations("errors");
  return (code: string) =>
    code === NETWORK_ERROR
      ? tErrors("network")
      : t.has(code as never)
        ? t(code as never)
        : t("generic");
}
