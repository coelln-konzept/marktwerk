import { businessDate, can } from "@marktwerk/core";
import {
  Archive,
  BookOpen,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  Contact,
  Euro,
  FileCheck2,
  Home,
  Inbox,
  LayoutGrid,
  LayoutTemplate,
  SlidersHorizontal,
  Store,
  Users,
} from "lucide-react";
import { getTranslations } from "next-intl/server";
import { isModuleVisible } from "@/lib/modules";
import { getActor } from "@/server/actor";
import { missingPermitCount } from "@/server/queries/permits";
import type { CurrentUser } from "@/server/session";
import { getUiState } from "@/server/ui-state";
import { ProfileMenu } from "./profile-menu";
import { type NavEntry, SidebarNav } from "./sidebar-nav";

type Item = NavEntry & { visible: boolean };

/**
 * The daily entries (Übersicht, Board, Veranstaltungen, Kalender, Genehmigungen, Märkte & Vorlagen), then the
 * collapsible Stammdaten group (Orte, Kontakte, Aussteller, Wissen, Archiv, Fuhrpark & Pflichten), and
 * Einstellungen at the foot, above the profile menu (UX-D12, 2026-12-01). Each entry only for roles that may
 * open its page. Entries of hidden modules (team, finance) are not rendered at all. The notification center
 * has no entry: the bell in the top bar is the way in (decision 2026-10-22).
 */
export async function AppSidebar({
  user,
  displayName,
  theme,
}: {
  user: CurrentUser;
  displayName: string;
  theme: string;
}) {
  const t = await getTranslations("nav");
  const tRoles = await getTranslations("roles");
  const r = user.role;
  const actor = await getActor();
  const [needsAction, masterDataOpen] = await Promise.all([
    missingPermitCount(actor, businessDate()),
    getUiState("navMasterData"),
  ]);
  const daily: Item[] = [
    { href: "/", label: t("overview"), icon: <Home />, visible: true },
    {
      href: "/veranstaltungen",
      label: t("events"),
      icon: <CalendarDays />,
      visible: can(r, "event", "read"),
    },
    {
      href: "/kalender",
      label: t("calendar"),
      icon: <CalendarRange />,
      visible: can(r, "event", "read"),
    },
    {
      href: needsAction > 0 ? "/genehmigungen?fokus=actionable" : "/genehmigungen",
      label: t("permits"),
      icon: <FileCheck2 />,
      badge: needsAction,
      badgeLabel: t("permitsBadge"),
      visible: can(r, "permit", "read"),
    },
    // PROTOTYPE (exp/stand-allocation): Postfach + Standplan.
    {
      href: "/postfach",
      label: t("postfach"),
      icon: <Inbox />,
      visible: isModuleVisible("standplanPrototype") && can(r, "vendor", "read"),
    },
    {
      href: "/standplan",
      label: t("standplan"),
      icon: <LayoutGrid />,
      visible: isModuleVisible("standplanPrototype") && can(r, "vendor", "read"),
    },
    {
      href: "/team/planung",
      also: ["/team"],
      label: t("team"),
      icon: <Users />,
      visible: isModuleVisible("staffPlanning") && can(r, "team", "read"),
    },
    {
      href: "/finanzen",
      label: t("finance"),
      icon: <Euro />,
      visible: isModuleVisible("finance") && can(r, "finance", "read"),
    },
  ];
  const masterData: Item[] = [
    {
      href: "/einstellungen/bibliothek",
      label: t("marketsTemplates"),
      icon: <LayoutTemplate />,
      also: ["/vorlagen"],
      visible: can(r, "template", "read"),
    },
    {
      href: "/kontakte",
      label: t("contacts"),
      icon: <Contact />,
      visible: can(r, "contact", "read"),
    },
    {
      href: "/aussteller",
      label: t("vendors"),
      icon: <Store />,
      visible: isModuleVisible("booking") && can(r, "vendor", "read"),
    },
    {
      href: "/wissen",
      label: t("knowledgeBase"),
      icon: <BookOpen />,
      visible: isModuleVisible("knowledgeBase") && can(r, "kb", "read"),
    },
    {
      href: "/archiv",
      label: t("archive"),
      icon: <Archive />,
      visible: can(r, "event", "read"),
    },
    {
      href: "/firma",
      label: t("duties"),
      icon: <ClipboardCheck />,
      visible: can(r, "company", "read"),
    },
  ];
  const bottom: Item[] = [
    {
      href: "/einstellungen",
      label: t("settings"),
      icon: <SlidersHorizontal />,
      // The Bibliothek tab is "Märkte & Vorlagen".
      except: ["/einstellungen/bibliothek"],
      visible: can(r, "settings", "read"),
    },
  ];
  const strip = (list: Item[]): NavEntry[] =>
    list.filter((i) => i.visible).map(({ visible: _v, ...i }) => i);
  return (
    <SidebarNav
      brand="marktwerk"
      navLabel={t("label")}
      closeLabel={t("close")}
      hideLabel={t("hide")}
      items={strip(daily)}
      group={{
        label: t("masterData"),
        items: strip(masterData),
        defaultOpen: masterDataOpen,
        activeLabel: t("masterDataActive"),
      }}
      bottom={strip(bottom)}
      footer={<ProfileMenu name={displayName} role={tRoles(user.role)} theme={theme} />}
    />
  );
}
