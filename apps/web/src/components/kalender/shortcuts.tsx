"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

type Hrefs = { t: string; m: string; l: string; j?: string; prev?: string; next?: string };

/**
 * Kalender keys (UX concept §6): T = heute, M = Monat, L = Liste, J = Jahr, ← / → = zurück / weiter
 * (previous or next period). Ignored while typing and while a popover, menu, listbox or dialog is open.
 */
export function KalenderShortcuts({ hrefs }: { hrefs: Hrefs }) {
  const router = useRouter();
  useEffect(() => {
    const keys: Record<string, string | undefined> = {
      t: hrefs.t,
      m: hrefs.m,
      l: hrefs.l,
      j: hrefs.j,
      arrowleft: hrefs.prev,
      arrowright: hrefs.next,
    };
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement;
      if (target.closest("input, select, textarea, [contenteditable]")) return;
      if (
        document.querySelector(
          '[role="menu"], [role="listbox"], [role="alertdialog"], [role="dialog"]:not([aria-modal="false"])',
        ) ||
        target.closest("[role=dialog], [role=menu], [role=listbox], [role=alertdialog]")
      )
        return;
      const key = event.key.toLowerCase();
      if (key.startsWith("arrow") && event.shiftKey) return;
      const href = keys[key];
      if (!href) return;
      event.preventDefault();
      router.push(href as never, { scroll: false });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hrefs.t, hrefs.m, hrefs.l, hrefs.j, hrefs.prev, hrefs.next, router]);
  return null;
}
