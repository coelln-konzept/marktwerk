"use client";

import { ArchiveRestore } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { archivePermitAction, restorePermitAction } from "@/app/(app)/genehmigungen/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction } from "@/lib/call-action";
import { usePermitErrorText } from "./use-permit-error";

/** "Wiederherstellen" for an archived permit (Archiv › Alte Genehmigungen); the toast can archive it again. */
export function RestorePermitButton({
  permitId,
  title,
  closeHref,
}: {
  permitId: string;
  title: string;
  closeHref: string;
}) {
  const t = useTranslations("permitDrawer");
  const errorText = usePermitErrorText();
  const { showToast } = useShell();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function handleRestore() {
    startTransition(async () => {
      const res = await callAction(() => restorePermitAction(permitId));
      if (!res.ok) {
        showToast({ message: errorText(res), tone: "error" });
        return;
      }
      router.push(closeHref as never);
      router.refresh();
      showToast({
        message: t("restoredToast", { title }),
        key: `permit:${permitId}`,
        actionLabel: t("undo"),
        onAction: async () => {
          await callAction(() => archivePermitAction(permitId));
          router.refresh();
        },
      });
    });
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={handleRestore}
      className="gap-1.5"
    >
      <ArchiveRestore className="size-3.5" aria-hidden />
      {t("restore")}
    </Button>
  );
}
