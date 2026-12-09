import { can } from "@marktwerk/core";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PermitSettingsClient } from "@/components/permits/permit-settings-client";
import { SettingsHeader } from "@/components/settings/settings-header";
import { Page } from "@/components/shell/page";
import { getActor } from "@/server/actor";
import { listContactOptions } from "@/server/queries/contacts";
import { listPermitStarterItems, listSeasonBundleTemplates } from "@/server/queries/permits";
import { listActivePresetOptions } from "@/server/queries/presets";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("permitSettings"))("title") };
}

export default async function PermitSettingsPage() {
  await requirePermission("permit", "read");
  const actor = await getActor();
  const t = await getTranslations("permitSettings");
  const tNav = await getTranslations("nav");
  const canWrite = can(actor.role, "permit", "write");
  const canDelete = can(actor.role, "permit", "delete");

  const [starterItems, bundleTemplates, markets, contacts] = await Promise.all([
    listPermitStarterItems(),
    listSeasonBundleTemplates(),
    listActivePresetOptions(),
    canWrite ? listContactOptions() : Promise.resolve([]),
  ]);

  return (
    <Page
      crumbs={[{ label: tNav("settings"), href: "/einstellungen/firma" }, { label: t("title") }]}
    >
      <SettingsHeader />
      <p className="m-0 text-muted-foreground text-small">{t("subtitle")}</p>
      <PermitSettingsClient
        starterItems={starterItems}
        bundleTemplates={bundleTemplates}
        markets={markets}
        contacts={contacts}
        canWrite={canWrite}
        canDelete={canDelete}
      />
    </Page>
  );
}
