"use client";

import { useTranslations } from "next-intl";
import { useCallback, useId } from "react";
import { carryForwardAction, undoCarryForwardAction } from "@/app/(app)/carry-forward-actions";
import { useShell } from "@/components/shell/shell-context";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";

/**
 * "Auch für künftige Termine von <Markt>" (ADR 0025): carries a task's change into its market's template and later
 * dates, with a toast that says how far it went and offers undo. Used by the task drawer (edit, delete toast) and
 * "+ Aufgabe".
 */
export function useCarryForward() {
  const t = useTranslations("tasks.carryForward");
  const tShell = useTranslations("errors");
  const { showToast, showError } = useShell();

  const errorText = useCallback(
    (code: string) => {
      if (code === NETWORK_ERROR) return tShell("network");
      return t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t("errors.generic");
    },
    [t, tShell],
  );

  return useCallback(
    async (target: { id: string; title: string }, kind: "upsert" | "remove") => {
      const result = await callAction(() => carryForwardAction(target.id, kind));
      if (!result.ok) {
        showError(errorText(result.error));
        return;
      }
      const { title } = target;
      if (!result.data.changed || !result.data.auditId) {
        showToast({ message: t("unchanged", { title }), tone: "info" });
        return;
      }
      const auditId = result.data.auditId;
      showToast({
        message:
          kind === "remove"
            ? t("removed", { title, dates: result.data.dates })
            : t("done", { title, dates: result.data.dates }),
        key: `carry:${target.id}`,
        actionLabel: t("undo"),
        onAction: async () => {
          const back = await callAction(() => undoCarryForwardAction(auditId));
          if (back.ok) showToast({ message: t("reverted", { title }) });
          else showError(errorText(back.error));
        },
      });
    },
    [t, showToast, showError, errorText],
  );
}

/** The checkbox under a task form: off by default, named after the market. */
export function CarryForwardCheckbox({
  market,
  checked,
  onChange,
}: {
  market: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations("tasks.carryForward");
  const hint = useId();
  return (
    <div className="flex flex-col gap-0.5">
      <label className="flex min-h-8 items-center gap-2 text-small">
        <input
          type="checkbox"
          className="size-4 accent-(--primary)"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={hint}
        />
        {t("label", { market })}
      </label>
      <p id={hint} className="m-0 text-muted-foreground text-tiny">
        {t("hint")}
      </p>
    </div>
  );
}
