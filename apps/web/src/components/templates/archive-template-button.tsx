"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { archiveTemplateAction } from "@/app/(app)/vorlagen/ablauf/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction } from "@/lib/call-action";

/**
 * Destructive archive button for a standalone checklist template with an explicit confirmation
 * dialog and an undo toast afterwards.
 */
export function ArchiveTemplateButton({
  id,
  name,
  redirectAfter = false,
  size = "sm",
}: {
  id: string;
  name: string;
  redirectAfter?: boolean;
  size?: "sm" | "default";
}) {
  const t = useTranslations("taskTemplates.archive");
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
      const result = await callAction(() => archiveTemplateAction(id, true));
      if (!result.ok) {
        showError(t("error"));
        return;
      }
      if (redirectAfter) router.push("/einstellungen/bibliothek" as never);
      else router.refresh();
      showToast({
        message: t("toast", { name }),
        actionLabel: t("undo"),
        onAction: async () => {
          const undone = await callAction(() => archiveTemplateAction(id, false));
          if (undone.ok) {
            showToast({ message: t("restored", { name }) });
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
