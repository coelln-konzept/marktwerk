"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { archivePresetAction, restorePresetAction } from "@/app/(app)/vorlagen/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction } from "@/lib/call-action";

/**
 * Destructive archive button for a Market (`event_preset`) with an explicit confirmation dialog
 * and an undo toast afterwards. Past events keep their reference; the market leaves active lists.
 */
export function ArchivePresetButton({
  id,
  name,
  size = "sm",
}: {
  id: string;
  name: string;
  size?: "sm" | "default";
}) {
  const t = useTranslations("templates.archive");
  const router = useRouter();
  const { confirm, showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();

  async function onArchive() {
    const ok = await confirm({
      title: t("confirmTitle", { name }),
      description: t("confirmDescription"),
      confirmLabel: t("confirmButton"),
      cancelLabel: t("cancel"),
      destructive: true,
    });
    if (!ok) return;

    startTransition(async () => {
      const result = await callAction(() => archivePresetAction(id));
      if (!result.ok) {
        showError(t("error"));
        return;
      }
      router.push("/einstellungen/bibliothek" as never);
      showToast({
        message: t("toast", { name: result.data.name }),
        actionLabel: t("undo"),
        onAction: async () => {
          const undone = await callAction(() => restorePresetAction(id));
          if (undone.ok) {
            showToast({ message: t("restored", { name: undone.data.name }) });
            router.refresh();
          } else {
            showError(t("error"));
          }
        },
      });
    });
  }

  return (
    <Button
      variant="destructive"
      size={size}
      disabled={pending}
      aria-busy={pending}
      aria-label={t("buttonLabel", { name })}
      onClick={onArchive}
    >
      <Trash2 aria-hidden />
      {t("button")}
    </Button>
  );
}
