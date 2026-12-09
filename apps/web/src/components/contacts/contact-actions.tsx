"use client";

import { Archive, Pencil } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { archiveContactAction, unarchiveContactAction } from "@/app/(app)/kontakte/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
import { contactListHref, withContactList } from "./list-context";

/**
 * "Bearbeiten" and "Archivieren" in the Vorschau of a contact. Archiving has no confirmation dialog:
 * an undo toast brings the contact back (UX concept §6).
 */
export function ContactActions({
  id,
  name,
  closeHref,
  liste = "",
  canWrite,
  canArchive,
}: {
  id: string;
  name: string;
  closeHref: string;
  /** The Kontakte list's query, carried to the edit page and back (UX-038). */
  liste?: string;
  canWrite: boolean;
  canArchive: boolean;
}) {
  const t = useTranslations("contacts");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const { showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();

  function archive() {
    startTransition(async () => {
      const result = await callAction(() => archiveContactAction(id));
      if (!result.ok) {
        showError(result.error === NETWORK_ERROR ? tErrors("network") : t("toast.failed"));
        return;
      }
      router.replace(closeHref as never, { scroll: false });
      showToast({
        message: t("toast.archived", { name: result.data.name }),
        actionLabel: t("toast.undo"),
        onAction: async () => {
          const undone = await callAction(() => unarchiveContactAction(id));
          if (undone.ok) router.replace(contactListHref(liste, id) as never, { scroll: false });
          if (undone.ok) showToast({ message: t("toast.restored", { name: undone.data.name }) });
          else showError(undone.error === NETWORK_ERROR ? tErrors("network") : t("toast.failed"));
        },
      });
    });
  }

  if (!canWrite && !canArchive) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-border-subtle border-t pt-3">
      {canWrite && (
        <Link
          href={withContactList(`/kontakte/${id}/bearbeiten`, liste) as never}
          aria-label={t("editRow", { name })}
          className="inline-flex min-h-8 items-center gap-2 rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
        >
          <Pencil aria-hidden className="size-4" />
          {t("edit")}
        </Link>
      )}
      {canArchive && (
        <Button disabled={pending} aria-busy={pending} onClick={archive}>
          <Archive aria-hidden />
          {t("archive")}
        </Button>
      )}
    </div>
  );
}
