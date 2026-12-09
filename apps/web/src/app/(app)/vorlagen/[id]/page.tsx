import { can } from "@marktwerk/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PresetStatusBadge } from "@/components/catalogue/preset-status";
import { MarketNextTimeNotesPanel } from "@/components/next-time-notes/next-time-note-panels";
import { MarketBlueprintsSection } from "@/components/permits/market-blueprints-section";
import { ArchivePresetButton } from "@/components/presets/archive-preset-button";
import { PresetForm } from "@/components/presets/preset-form";
import { Page, PageHeader } from "@/components/shell/page";
import { getActor } from "@/server/actor";
import { listContactOptions } from "@/server/queries/contacts";
import { listMarketColorUsage } from "@/server/queries/market-colors";
import { listShortCodeMarkets } from "@/server/queries/market-short-codes";
import { listNextTimeNotes } from "@/server/queries/next-time-notes";
import { listMarketBlueprints, listPermitStarterItems } from "@/server/queries/permits";
import {
  getPresetForEdit,
  getPresetFormOptions,
  getPresetTaskTemplates,
} from "@/server/queries/presets";
import { requirePermission } from "@/server/session";

export async function generateMetadata({ params }: PageProps<"/vorlagen/[id]">): Promise<Metadata> {
  const preset = await getPresetForEdit((await params).id);
  return { title: preset?.name ?? (await getTranslations("settings"))("tabs.library") };
}

/**
 * The market page (template:write): its "Fürs nächste Mal" notes above the edit form. Form changes only apply to
 * events generated afterwards.
 */
export default async function EditPresetPage({ params }: PageProps<"/vorlagen/[id]">) {
  await requirePermission("template", "write");
  const { id } = await params;
  const preset = await getPresetForEdit(id);
  if (!preset) notFound();
  const actor = await getActor();
  const nextTimeNotes = await listNextTimeNotes(actor, preset.id);
  const canReadPermits = can(actor.role, "permit", "read");
  const canWritePermits = can(actor.role, "permit", "write");
  const canDeletePermits = can(actor.role, "permit", "delete");
  const [blueprints, permitContacts, starterItems] = await Promise.all([
    canReadPermits ? listMarketBlueprints(preset.id) : Promise.resolve([]),
    canWritePermits ? listContactOptions() : Promise.resolve([]),
    canWritePermits ? listPermitStarterItems() : Promise.resolve([]),
  ]);

  const t = await getTranslations("templates");
  const tLib = await getTranslations("settings");
  const tNav = await getTranslations("nav");
  const taskTemplates = await getPresetTaskTemplates(preset.id);
  const colorUsage = await listMarketColorUsage(preset.id);
  const otherMarkets = (await listShortCodeMarkets()).filter((m) => m.id !== preset.id);
  const options = await getPresetFormOptions({
    eventTypeId: preset.eventTypeId,
    venueId: preset.venueId,
    staffIds: Object.values(preset.defaultDuties),
  });
  // Only roles that exist are editable; a leftover key of a removed role is dropped on the next save.
  const roleKeys = new Set(options.roles.map((r) => r.key));
  const defaultDuties = Object.fromEntries(
    Object.entries(preset.defaultDuties).filter(([key]) => roleKeys.has(key)),
  );

  return (
    <Page
      crumbs={[
        { label: tNav("settings"), href: "/einstellungen/firma" },
        { label: tLib("tabs.library"), href: "/einstellungen/bibliothek" },
        { label: preset.name, href: `/einstellungen/bibliothek?vorschau=${preset.id}` },
        { label: t("form.editCrumb") },
      ]}
    >
      <PageHeader
        title={t("form.editTitle")}
        subtitle={preset.name}
        eyebrow={
          <Link
            href={`/einstellungen/bibliothek?vorschau=${preset.id}` as never}
            className="hover:underline"
          >
            {t("form.back")}
          </Link>
        }
        actions={
          <div className="flex items-center gap-2">
            <PresetStatusBadge active={preset.active} />
            {can(actor.role, "template", "delete") && (
              <ArchivePresetButton id={preset.id} name={preset.name} />
            )}
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-foreground-2 text-small">
        <p className="m-0">
          {taskTemplates.own || taskTemplates.shared.length > 0 ? (
            <>
              {t("form.tasksLink")}{" "}
              {[
                ...(taskTemplates.own ? [{ ...taskTemplates.own, name: t("form.tasksOwn") }] : []),
                ...taskTemplates.shared,
              ].map((tpl, i) => (
                <span key={tpl.id}>
                  {i > 0 && ", "}
                  <Link
                    href={`/vorlagen/ablauf/${tpl.id}` as never}
                    className="font-medium text-accent-soft-foreground hover:underline"
                  >
                    {tpl.name}
                  </Link>
                </span>
              ))}
            </>
          ) : (
            t("vorschau.tasksNone")
          )}
        </p>
        {options.venues.find((v) => v.id === preset.venueId) && (
          <p className="m-0 text-muted-foreground">
            ·{" "}
            <Link
              href={`/orte/${preset.venueId}` as never}
              className="hover:text-foreground hover:underline"
            >
              {options.venues.find((v) => v.id === preset.venueId)?.name}
            </Link>
          </p>
        )}
      </div>
      <PresetForm
        options={options}
        colorUsage={colorUsage}
        otherMarkets={otherMarkets}
        edit={{ id: preset.id, updatedAt: preset.updatedAt.toISOString() }}
        initial={{
          name: preset.name,
          eventTypeId: preset.eventTypeId,
          venueId: preset.venueId,
          durationDays: preset.durationDays,
          publicTitle: preset.publicTitle,
          publicText: preset.publicText,
          schedule: preset.schedule,
          pricePerMCents: preset.pricePerMCents,
          bookingFeeCents: preset.bookingFeeCents,
          rrule: preset.rrule,
          defaultDuties,
          active: preset.active,
          color: preset.color,
          shortCode: preset.shortCode,
        }}
      />
      {canReadPermits && (
        <MarketBlueprintsSection
          presetId={preset.id}
          rows={blueprints}
          contacts={permitContacts}
          starterItems={starterItems}
          canWrite={canWritePermits}
          canDelete={canDeletePermits}
        />
      )}
      <MarketNextTimeNotesPanel
        presetId={preset.id}
        notes={nextTimeNotes}
        canWrite={can(actor.role, "nextTimeNote", "write")}
      />
    </Page>
  );
}
