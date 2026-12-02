"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useShell } from "@/components/shell/shell-context";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
import { archiveDocumentAction, restoreDocumentAction } from "./actions";
import { documentErrorText } from "./error-text";

/** "Entfernen" next to a document: soft delete with an undo toast instead of a confirmation. */
export function ArchiveDocumentButton({ id, fileName }: { id: string; fileName: string }) {
  const t = useTranslations("documents");
  const tErrors = useTranslations("errors");
  const { showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();

  function archive() {
    startTransition(async () => {
      const result = await callAction(() => archiveDocumentAction(id));
      if (!result.ok) {
        showError(result.error === NETWORK_ERROR ? tErrors("network") : t("toast.failed"));
        return;
      }
      showToast({
        message: t("toast.removed", { name: result.data.fileName }),
        actionLabel: t("toast.undo"),
        onAction: async () => {
          const undone = await callAction(() => restoreDocumentAction(id));
          if (undone.ok)
            showToast({ message: t("toast.restored", { name: undone.data.fileName }) });
          else
            showError(
              undone.error === NETWORK_ERROR
                ? tErrors("network")
                : documentErrorText(
                    t,
                    undone.error,
                    "existing" in undone ? undone.existing : undefined,
                    "toast.failed",
                  ),
            );
        },
      });
    });
  }

  return (
    <button
      type="button"
      disabled={pending}
      aria-busy={pending}
      aria-label={t("remove", { name: fileName })}
      title={t("remove", { name: fileName })}
      onClick={archive}
      className="grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground disabled:cursor-progress disabled:opacity-60 touch:size-11"
    >
      <Trash2 aria-hidden className="size-3.5" />
    </button>
  );
}
