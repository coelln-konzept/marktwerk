import { can, type Resource } from "@marktwerk/core";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/shell/page";
import { isModuleVisible } from "@/lib/modules";
import { getActor } from "@/server/actor";
import { SettingsTabs } from "./settings-tabs";

export const SETTINGS_PATHS = {
  company: "/einstellungen/firma",
  users: "/einstellungen/benutzer",
  legal: "/einstellungen/rechtliches",
  library: "/einstellungen/bibliothek",
  permits: "/einstellungen/genehmigungen",
  activity: "/einstellungen/aktivitaet",
} as const;

/** The tabs of Einstellungen, in order, with the permission their page asks for. */
const SETTINGS_TABS = [
  { key: "company", resource: "settings" },
  { key: "users", resource: "user" },
  { key: "legal", resource: "settings" },
  { key: "permits", resource: "permit" },
  { key: "activity", resource: "audit" },
] as const satisfies readonly { key: keyof typeof SETTINGS_PATHS; resource: Resource }[];

/**
 * Heading, subtitle and sub-navigation shared by the Einstellungen pages. A tab only shows when the
 * user may open its page. "Rechtliche Werte" (minimum wage, Minijob limit, hours) only matter with
 * Team, so the tab waits for it (`lib/modules.ts`).
 */
export async function SettingsHeader({ actions }: { actions?: React.ReactNode }) {
  const t = await getTranslations("settings");
  const actor = await getActor();
  return (
    <>
      <PageHeader title={t("title")} actions={actions} />
      <SettingsTabs
        label={t("tabsLabel")}
        tabs={SETTINGS_TABS.filter(({ key }) => key !== "legal" || isModuleVisible("team"))
          .filter(({ resource }) => can(actor.role, resource, "read"))
          .map(({ key }) => ({
            key,
            href: SETTINGS_PATHS[key],
            label: t(`tabs.${key}`),
          }))}
      />
    </>
  );
}
