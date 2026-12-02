"use client";

import { CheckCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import {
  markAllCompanyReadAction,
  markCompanyUnreadAction,
} from "@/app/(app)/benachrichtigungen/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";

/** "Alle als gelesen" for the open items in the current filter; the undo toast makes them unread again. */
export function MarkAllCompanyButton({
  art,
  markt,
  disabled,
  compact,
  iconOnlyOnPhone,
}: {
  art?: string;
  markt?: string;
  disabled?: boolean;
  compact?: boolean;
  /** Below sm only the icon shows (the page header keeps one line); the label stays the accessible name. */
  iconOnlyOnPhone?: boolean;
}) {
  const t = useTranslations("notificationCenter");
  const tErrors = useTranslations("errors");
  const { showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();
  const errorText = (code: string) =>
    code === NETWORK_ERROR
      ? tErrors("network")
      : t.has(`errors.${code}` as never)
        ? t(`errors.${code}` as never)
        : t("errors.generic");

  function run() {
    startTransition(async () => {
      const result = await callAction(() => markAllCompanyReadAction(art, markt));
      if (!result.ok)
        return showError(result.error === NETWORK_ERROR ? tErrors("network") : t("errors.generic"));
      const { ids } = result.data;
      if (ids.length === 0) return showToast({ message: t("toast.nothingToMark") });
      showToast({
        message: t("toast.markedAll", { count: ids.length }),
        actionLabel: t("actions.undo"),
        onAction: async () => {
          const undone = await callAction(() => markCompanyUnreadAction(ids));
          if (undone.ok) showToast({ message: t("toast.restored") });
          else showError(errorText(undone.error));
        },
      });
    });
  }

  return (
    <Button
      size={compact ? "sm" : "default"}
      variant={compact ? "ghost" : "outline"}
      disabled={disabled || pending}
      aria-busy={pending}
      title={iconOnlyOnPhone ? t("actions.markAllRead") : undefined}
      className={iconOnlyOnPhone ? "max-sm:w-8 max-sm:px-0" : undefined}
      onClick={run}
    >
      <CheckCheck aria-hidden />
      <span className={iconOnlyOnPhone ? "max-sm:sr-only" : undefined}>
        {t("actions.markAllRead")}
      </span>
    </Button>
  );
}
