"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { archivePermitAction, restorePermitAction } from "@/app/(app)/genehmigungen/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction } from "@/lib/call-action";

export function ArchivePermitButton({
  permitId,
  title,
  closeHref,
  eventId,
}: {
  permitId: string;
  title: string;
  closeHref: string;
  eventId?: string | null;
}) {
  const t = useTranslations("permitDrawer");
  const { showToast } = useShell();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function handleArchive() {
    startTransition(async () => {
      const res = await callAction(() => archivePermitAction(permitId, eventId));
      if (!res.ok) {
        showToast({ message: t("errorGeneric"), tone: "error" });
        return;
      }
      router.push(closeHref as never);
      router.refresh();
      showToast({
        message: t("archivedToast", { title }),
        key: `permit:${permitId}`,
        actionLabel: t("undo"),
        onAction: async () => {
          await callAction(() => restorePermitAction(permitId));
          router.refresh();
        },
      });
    });
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={handleArchive}
      className="gap-1.5 text-muted-foreground hover:text-critical-foreground"
    >
      <Trash2 className="size-3.5" aria-hidden />
      {t("archive")}
    </Button>
  );
}
