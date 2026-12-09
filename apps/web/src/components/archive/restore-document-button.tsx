"use client";

import { RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { archiveDocumentAction, restoreDocumentAction } from "@/components/documents/actions";
import { documentErrorText } from "@/components/documents/error-text";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";

/**
 * "Wiederherstellen" in Archiv › Dokumente › Entfernte: the document hangs on its record again. The toast
 * offers "Rückgängig" (removes it again), like every other change.
 */
export function RestoreDocumentButton({ id, fileName }: { id: string; fileName: string }) {
  const t = useTranslations("documents");
  const tArchive = useTranslations("archive.documents");
  const tErrors = useTranslations("errors");
  const { showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();

  function restore() {
    startTransition(async () => {
      const result = await callAction(() => restoreDocumentAction(id));
      if (!result.ok) {
        // Says why, e.g. that the same file hangs on the record again ("… schon als „x.pdf“").
        showError(
          result.error === NETWORK_ERROR
            ? tErrors("network")
            : documentErrorText(
                t,
                result.error,
                "existing" in result ? result.existing : undefined,
                "toast.failed",
              ),
        );
        return;
      }
      showToast({
        message: t("toast.restored", { name: result.data.fileName }),
        actionLabel: t("toast.undo"),
        onAction: async () => {
          const undone = await callAction(() => archiveDocumentAction(id));
          if (undone.ok) showToast({ message: t("toast.removed", { name: undone.data.fileName }) });
          else showError(undone.error === NETWORK_ERROR ? tErrors("network") : t("toast.failed"));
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
      aria-label={tArchive("restoreFor", { name: fileName })}
      onClick={restore}
      className="touch:min-h-11"
    >
      <RotateCcw aria-hidden />
      {tArchive("restore")}
    </Button>
  );
}
