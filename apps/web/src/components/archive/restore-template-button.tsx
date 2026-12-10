"use client";

import { RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { archiveTemplateAction } from "@/app/(app)/vorlagen/ablauf/actions";
import { archivePresetAction, restorePresetAction } from "@/app/(app)/vorlagen/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";

/** Errors with their own wording; anything else is the generic "couldn't restore". */
const KNOWN_ERRORS = ["short_code_taken", "type_template_exists"] as const;

/**
 * "Wiederherstellen" in Archiv › Märkte und Vorlagen: a deleted market (with its own template) or a deleted
 * checklist template comes back through the same service path as the undo toast. The toast after it offers
 * "Rückgängig" (deletes it again), like every other change.
 */
export function RestoreTemplateButton({
  kind,
  id,
  name,
}: {
  kind: "market" | "template";
  id: string;
  name: string;
}) {
  const t = useTranslations("archive.templates");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const { showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();

  // Market and template actions answer in different shapes; both reduce to ok or an error code.
  type Outcome = { ok: true } | { ok: false; error: string };
  const outcome = (result: { ok: boolean; error?: unknown }): Outcome =>
    result.ok ? { ok: true } : { ok: false, error: String(result.error) };
  const restoreCall = async () =>
    outcome(
      kind === "market" ? await restorePresetAction(id) : await archiveTemplateAction(id, false),
    );
  const archiveCall = async () =>
    outcome(
      kind === "market" ? await archivePresetAction(id) : await archiveTemplateAction(id, true),
    );

  function errorText(error: string) {
    if (error === NETWORK_ERROR) return tErrors("network");
    const known = KNOWN_ERRORS.find((code) => code === error);
    return known ? t(`errors.${known}`, { name }) : t("errors.failed", { name });
  }

  function restore() {
    startTransition(async () => {
      const result = await callAction(restoreCall);
      if (!result.ok) {
        showError(errorText(String(result.error)));
        return;
      }
      router.refresh();
      showToast({
        message: t("restored", { name }),
        actionLabel: t("undo"),
        onAction: async () => {
          const undone = await callAction(archiveCall);
          if (undone.ok) {
            showToast({ message: t("deletedAgain", { name }) });
            router.refresh();
          } else showError(errorText(String(undone.error)));
        },
      });
    });
  }

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      aria-busy={pending}
      aria-label={t("restoreFor", { name })}
      onClick={restore}
      className="touch:min-h-11"
    >
      <RotateCcw aria-hidden />
      {t("restore")}
    </Button>
  );
}
