"use client";

import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";

/**
 * Subtle secondary helper in the Permit Drawer's "Abgedeckte Termine" section (ADR 0026):
 * copies the formatted date list to the clipboard for pasting into an email.
 */
export function CopyDatesButton({ text }: { text: string }) {
  const t = useTranslations("permitDrawer");
  const { showError } = useShell();
  const [copied, setCopied] = useState(false);

  if (!text) return null;

  async function handleCopy(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showError(t("copyFailed"));
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={handleCopy}
      className="h-7 gap-1.5 px-2 text-muted-foreground text-tiny hover:text-foreground"
    >
      {copied ? (
        <Check className="size-3.5" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {copied ? t("datesCopied") : t("copyDates")}
    </Button>
  );
}
