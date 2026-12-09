"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

/**
 * Einstellungen → Bibliothek: when the search or the Art filter hides the market in `?markt=` (or the legacy
 * `?vorschau=`), the page shows the first market that still matches. This writes that one into the URL
 * (`replace`), so the link says what is shown and clearing the search does not jump back to the hidden one.
 */
export function LibrarySelectionSync({ selectedId }: { selectedId: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requested = searchParams.get("markt") ?? searchParams.get("vorschau");

  useEffect(() => {
    if (!requested || !selectedId || requested === selectedId) return;
    const params = new URLSearchParams(window.location.search);
    params.delete("vorschau");
    params.set("markt", selectedId);
    for (const key of ["v", "zeile", "phase", "anwenden"]) params.delete(key);
    router.replace(`${pathname}?${params.toString()}` as never, { scroll: false });
  }, [requested, selectedId, pathname, router]);

  return null;
}
