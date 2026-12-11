import { CircleOff, LogOut } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SetPasswordForm } from "@/components/settings/login-forms";
import { Page, PageHeader } from "@/components/shell/page";
import { PASSWORD_LENGTH } from "@/server/auth";
import { getLogin } from "@/server/queries/settings";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: `${t("users.password.title")} · ${t("title")}` };
}

/**
 * Einstellungen → Benutzer → Neues Passwort setzen (owner only). The lean pilot flow without SMTP: the owner
 * sets the password and hands it over in person; the login's sessions end.
 */
export default async function SetPasswordPage({
  params,
}: PageProps<"/einstellungen/benutzer/[id]/passwort">) {
  const me = await requirePermission("user", "manage");
  const { id } = await params;
  const login = await getLogin(id);
  if (!login) notFound();
  const [t, tNav] = await Promise.all([getTranslations("settings"), getTranslations("nav")]);
  const isMe = login.id === me.id;

  return (
    <Page
      crumbs={[
        { label: tNav("settings"), href: "/einstellungen/firma" },
        { label: t("tabs.users"), href: "/einstellungen/benutzer" },
        { label: login.name },
        { label: t("users.password.title") },
      ]}
    >
      <PageHeader
        title={t("users.password.title")}
        subtitle={t("users.password.subtitle", { name: login.name, email: login.email })}
      />
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-foreground-2 text-small">
        <li className="flex items-start gap-2">
          <LogOut aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {isMe ? t("users.password.effectSelf") : t("users.password.effect", { name: login.name })}
        </li>
        {login.banned && (
          <li className="flex items-start gap-2">
            <CircleOff aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            {t("users.password.deactivated", { name: login.name })}
          </li>
        )}
      </ul>
      <SetPasswordForm
        userId={login.id}
        name={login.name}
        isMe={isMe}
        rules={{ ...PASSWORD_LENGTH }}
      />
    </Page>
  );
}
