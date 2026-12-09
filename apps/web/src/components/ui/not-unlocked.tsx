import { Lock } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Page, PageHeader } from "@/components/shell/page";
import { Panel } from "./panel";
import { EmptyState } from "./states";

/**
 * The one page for every route of a hidden module (decision UX-D7): a real page with the area's name as its
 * heading, not an error. `lib/modules.ts` lists the areas; `next.config.ts` rewrites them here.
 */
export async function NotUnlocked({ area }: { area: string }) {
  const t = await getTranslations("notUnlocked");
  return (
    <Page crumbs={[{ label: area }]}>
      <PageHeader title={area} />
      <Panel>
        <EmptyState icon={Lock} title={t("heading")} hint={t("hint", { area })}>
          <Link
            href="/"
            className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
          >
            {t("back")}
          </Link>
        </EmptyState>
      </Panel>
    </Page>
  );
}
