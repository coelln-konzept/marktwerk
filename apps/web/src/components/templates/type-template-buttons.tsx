"use client";

import { Plus, Shapes } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import {
  createTypeTemplateAction,
  promoteTypeTemplateAction,
} from "@/app/(app)/vorlagen/ablauf/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";

function useErrorText() {
  const tErrors = useTranslations("taskTemplates.errors");
  const tNet = useTranslations("errors");
  return (code: string) =>
    code === NETWORK_ERROR
      ? tNet("network")
      : tErrors.has(code as never)
        ? tErrors(code as never)
        : tErrors("generic");
}

/**
 * "Typvorlage anlegen" (Bibliothek, ADR 0025): copies the Grundvorlage's published version into the type's new
 * Typvorlage and opens it in the editor.
 */
export function CreateTypeTemplateButton({
  eventTypeId,
  typeName,
}: {
  eventTypeId: string;
  typeName: string;
}) {
  const t = useTranslations("library.types");
  const errorText = useErrorText();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function create() {
    setError(null);
    startTransition(async () => {
      const result = await callAction(() => createTypeTemplateAction(eventTypeId));
      if (!result.ok) return setError(errorText(result.error));
      router.push(`/vorlagen/ablauf/${result.data.id}` as never);
    });
  }

  return (
    <span className="flex flex-col items-start gap-1">
      <Button
        size="sm"
        onClick={create}
        disabled={pending}
        aria-busy={pending}
        aria-label={t("createLabel", { type: typeName })}
      >
        <Plus aria-hidden />
        {t("create")}
      </Button>
      {error && (
        <span role="alert" className="text-small text-status-critical">
          {error}
        </span>
      )}
    </span>
  );
}

/** "Als Typvorlage verwenden": an older per-type template becomes its type's Typvorlage (ADR 0025). */
export function PromoteTypeTemplateButton({
  templateId,
  name,
}: {
  templateId: string;
  name: string;
}) {
  const t = useTranslations("library.types");
  const errorText = useErrorText();
  const { showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();

  function promote() {
    startTransition(async () => {
      const result = await callAction(() => promoteTypeTemplateAction(templateId));
      if (!result.ok) return showError(errorText(result.error));
      showToast({ message: t("promoted", { name }) });
    });
  }

  return (
    <Button
      size="sm"
      onClick={promote}
      disabled={pending}
      aria-busy={pending}
      aria-label={t("promoteLabel", { name })}
    >
      <Shapes aria-hidden />
      {t("promote")}
    </Button>
  );
}
