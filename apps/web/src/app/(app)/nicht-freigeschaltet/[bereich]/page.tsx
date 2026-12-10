import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { NotUnlocked } from "@/components/ui/not-unlocked";
import { isLockedArea, type LockedArea } from "@/lib/modules";
import { requireUser } from "@/server/session";

const AREA_LABEL = {
  finanzen: "nav.finance",
  team: "nav.team",
  wissen: "nav.knowledgeBase",
  rechtliches: "settings.tabs.legal",
  aussteller: "nav.vendors",
} as const satisfies Record<LockedArea, string>;

async function areaLabel(bereich: string): Promise<string | null> {
  if (!isLockedArea(bereich)) return null;
  const t = await getTranslations();
  return t(AREA_LABEL[bereich]);
}

export async function generateMetadata({
  params,
}: PageProps<"/nicht-freigeschaltet/[bereich]">): Promise<Metadata> {
  const area = await areaLabel((await params).bereich);
  if (!area) return {};
  return { title: (await getTranslations("notUnlocked"))("title", { area }) };
}

/**
 * Every route of a hidden module lands here (rewritten in `next.config.ts`, the address stays as typed):
 * `/finanzen/…`, `/team/…`, `/wissen`, `/einstellungen/rechtliches`, `/aussteller/…` (`LOCKED_AREAS`). Decision UX-D7.
 */
export default async function NotUnlockedPage({
  params,
}: PageProps<"/nicht-freigeschaltet/[bereich]">) {
  await requireUser();
  const area = await areaLabel((await params).bereich);
  if (!area) notFound();
  return <NotUnlocked area={area} />;
}
