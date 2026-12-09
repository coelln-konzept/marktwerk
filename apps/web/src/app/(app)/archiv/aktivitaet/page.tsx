import { redirect } from "next/navigation";
import { hrefWith } from "@/lib/url";
import { requireUser } from "@/server/session";

/** Aktivität moved to Einstellungen (2026-12-09); old links and bookmarks keep working, filters included. */
export default async function ArchiveActivityRedirect({
  searchParams,
}: PageProps<"/archiv/aktivitaet">) {
  await requireUser();
  redirect(hrefWith("/einstellungen/aktivitaet", await searchParams, {}) as never);
}
