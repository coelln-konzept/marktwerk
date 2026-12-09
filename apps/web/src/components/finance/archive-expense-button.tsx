"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { archiveExpenseAction, unarchiveExpenseAction } from "@/app/(app)/finanzen/actions";
import { useShell } from "@/components/shell/shell-context";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";

/** "Entfernen" on an expense row: soft delete with an undo toast. */
export function ArchiveExpenseButton({ id, description }: { id: string; description: string }) {
  const t = useTranslations("finance.expense");
  const tErrors = useTranslations("errors");
  const { showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();

  function archive() {
    startTransition(async () => {
      const result = await callAction(() => archiveExpenseAction(id));
      if (!result.ok)
        return showError(result.error === NETWORK_ERROR ? tErrors("network") : t("failed"));
      showToast({
        message: t("removed", { description: result.data.description }),
        actionLabel: t("undo"),
        onAction: async () => {
          const undone = await callAction(() => unarchiveExpenseAction(id));
          if (undone.ok)
            showToast({ message: t("restored", { description: undone.data.description }) });
          else showError(undone.error === NETWORK_ERROR ? tErrors("network") : t("failed"));
        },
      });
    });
  }

  return (
    <button
      type="button"
      disabled={pending}
      aria-busy={pending}
      aria-label={t("remove", { description })}
      title={t("remove", { description })}
      onClick={archive}
      className="grid size-7 cursor-pointer place-items-center rounded-md hover:bg-hover disabled:cursor-progress disabled:opacity-60"
    >
      <Trash2 aria-hidden className="size-4" />
    </button>
  );
}
