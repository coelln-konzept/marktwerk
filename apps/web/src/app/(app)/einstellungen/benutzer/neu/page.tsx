import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { NewLoginForm } from "@/components/settings/login-forms";
import { Page, PageHeader } from "@/components/shell/page";
import { isModuleVisible } from "@/lib/modules";
import { PASSWORD_LENGTH } from "@/server/auth";
import { listLinkableStaff } from "@/server/queries/settings";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: `${t("users.create.title")} · ${t("title")}` };
}

/** Einstellungen → Benutzer → Neuer Benutzer (owner only): a login with an initial password, no e-mail. */
export default async function NewLoginPage() {
  await requirePermission("user", "manage");
  const [t, tNav] = await Promise.all([getTranslations("settings"), getTranslations("nav")]);
  // Like the table: the linked person only shows while the Team module is visible.
  const staffOptions = isModuleVisible("team")
    ? (await listLinkableStaff())
        .filter((s) => s.userId === null)
        .map(({ id, displayName }) => ({ id, displayName }))
    : null;

  return (
    <Page
      crumbs={[
        { label: tNav("settings"), href: "/einstellungen/firma" },
        { label: t("tabs.users"), href: "/einstellungen/benutzer" },
        { label: t("users.create.title") },
      ]}
    >
      <PageHeader title={t("users.create.title")} subtitle={t("users.create.subtitle")} />
      <NewLoginForm rules={{ ...PASSWORD_LENGTH }} staffOptions={staffOptions} />
    </Page>
  );
}
