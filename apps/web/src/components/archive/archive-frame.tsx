import { can } from "@marktwerk/core";
import { getTranslations } from "next-intl/server";
import { Page, PageHeader } from "@/components/shell/page";
import { SegmentedLinks } from "@/components/ui/segmented-links";
import { getActor } from "@/server/actor";

/** The tabs. Aktivität lives under Einstellungen (2026-12-09); Märkte und Vorlagen since 2026-12-10. */
export const ARCHIVE_SECTIONS = ["documents", "events", "permits", "templates"] as const;
export type ArchiveSection = (typeof ARCHIVE_SECTIONS)[number];

/**
 * Who sees a section's tab: the same grant its page checks. Dokumente has no tab check (the page itself shows
 * what each role may read); Aktivität is owner and management only (`audit:read`).
 */
const SECTION_ALLOWED: Record<ArchiveSection, (role: Parameters<typeof can>[0]) => boolean> = {
  documents: () => true,
  events: (role) => can(role, "event", "read"),
  permits: (role) => can(role, "permit", "read"),
  templates: (role) => can(role, "template", "read"),
};

/** Each section has its own URL under `/archiv` (classic screens, ADR 0019). */
export const ARCHIVE_PATHS: Record<ArchiveSection, string> = {
  events: "/archiv/veranstaltungen",
  documents: "/archiv/dokumente",
  permits: "/archiv/genehmigungen",
  templates: "/archiv/maerkte-vorlagen",
};

/**
 * The Archiv (decision 2026-11-03): everything past in one place, one section per URL. Vergangene
 * Veranstaltungen has "Als Vorlage speichern". Aktivität (the company log) is under Einstellungen.
 */
export async function ArchiveFrame({
  section,
  children,
}: {
  section: ArchiveSection;
  children: React.ReactNode;
}) {
  const t = await getTranslations("archive");
  const { role } = await getActor();
  const sections = ARCHIVE_SECTIONS.filter((key) => key === section || SECTION_ALLOWED[key](role));
  return (
    <Page
      crumbs={[
        { label: t("title"), href: ARCHIVE_PATHS.documents },
        { label: t(`sections.${section}`) },
      ]}
    >
      <PageHeader title={t("title")} />
      <SegmentedLinks
        label={t("sections.label")}
        items={sections.map((key) => ({
          key,
          label: t(`sections.${key}`),
          href: ARCHIVE_PATHS[key],
          active: key === section,
        }))}
      />
      {children}
    </Page>
  );
}
