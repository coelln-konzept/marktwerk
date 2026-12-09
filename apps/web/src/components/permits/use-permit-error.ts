"use client";

import { useTranslations } from "next-intl";
import type { NetworkFailure } from "@/lib/call-action";

type Failure = NetworkFailure | { ok: false; code: string };

/**
 * The text for a failed permit action: the shell's network/server message when the call itself failed
 * (`callAction`), the code's own text from `permitDrawer.errors`, or "Aktion fehlgeschlagen". Never the raw code.
 */
export function usePermitErrorText() {
  const t = useTranslations("permitDrawer");
  const tErrors = useTranslations("errors");
  return (failure: Failure): string => {
    if (!("code" in failure)) return tErrors(failure.error);
    const key = `errors.${failure.code}`;
    return t.has(key as never) ? t(key as never) : t("errorGeneric");
  };
}
