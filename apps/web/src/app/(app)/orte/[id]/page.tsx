import { businessDate, can, formatCoordinate, mapsRouteUrl } from "@marktwerk/core";
import { ArrowRight, Check, FileCheck2, Navigation, Pencil } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { AgreementsSection } from "@/components/agreements/agreements-section";
import { VenueKindBadge } from "@/components/catalogue/kinds";
import { PresetStatusBadge } from "@/components/catalogue/preset-status";
import { RecordDocuments } from "@/components/documents/record-documents";
import { EventStatusBadge } from "@/components/events/event-status";
import { Page, PageHeader } from "@/components/shell/page";
import { buttonVariants } from "@/components/ui/button";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import {
  Panel,
  PanelBody,
  PanelHeader,
  PanelHeading,
  panelActionLink,
} from "@/components/ui/panel";
import { AddressLink, MailLink, PhoneLink } from "@/components/ui/phone";
import { rowFocus, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Facts } from "@/components/ui/vorschau";
import { ArchiveVenueButton } from "@/components/venues/archive-button";
import { RowControls } from "@/components/venues/row-controls";
import { AddZoneButton, ZoneControls } from "@/components/venues/zone-controls";
import { formatDateRange, formatLength } from "@/lib/format";
import { isModuleVisible } from "@/lib/modules";
import { rruleText } from "@/lib/rrule-text";
import { getActor } from "@/server/actor";
import { listPresets } from "@/server/queries/presets";
import { getVenue, listVenueEvents, type VenueEvent } from "@/server/queries/venues";
import { requirePermission } from "@/server/session";

export async function generateMetadata({ params }: PageProps<"/orte/[id]">): Promise<Metadata> {
  const venue = await getVenue((await params).id);
  return { title: venue?.name ?? (await getTranslations("nav"))("venues") };
}

export default async function VenuePage({ params }: PageProps<"/orte/[id]">) {
  await requirePermission("venue", "read");
  const actor = await getActor();
  const { id } = await params;
  const venue = await getVenue(id);
  if (!venue) notFound();
  const t = await getTranslations("venues");
  const td = await getTranslations("venues.detail");
  const tm = await getTranslations("venues.manage");
  const locale = await getLocale();
  const today = businessDate();
  const canWrite = can(actor.role, "venue", "write");
  const canDelete = can(actor.role, "venue", "delete");
  const showEvents = can(actor.role, "event", "read");
  const showPresets = can(actor.role, "template", "read");
  const [events, presets] = await Promise.all([
    listVenueEvents(actor, id, today),
    showPresets ? listPresets() : Promise.resolve([]),
  ]);
  const venuePresets = presets.filter((p) => p.venueId === id);
  // "Route" opens directions in the maps app, to the coordinates when stored (UX-016).
  const routeHref = mapsRouteUrl(venue);

  return (
    <Page crumbs={[{ label: t("title"), href: "/orte" }, { label: venue.name }]}>
      <PageHeader
        title={venue.name}
        actions={
          canWrite || canDelete ? (
            <>
              {canWrite && (
                <Link
                  href={`/orte/${venue.id}/bearbeiten` as never}
                  className={buttonVariants({ variant: "outline" })}
                >
                  <Pencil aria-hidden />
                  {tm("edit")}
                </Link>
              )}
              {canDelete && <ArchiveVenueButton id={venue.id} name={venue.name} />}
            </>
          ) : undefined
        }
        eyebrow={
          <Link href={"/orte" as never} className="hover:underline">
            {td("back")}
          </Link>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{venue.city}</span>
            <VenueKindBadge kind={venue.kind} label={t(`kinds.${venue.kind}`)} />
            <span className="tabular">
              {/* No rows and no stored capacity: "Kapazität offen", not "0,00 m" (UX-056). */}
              {venue.capacityCm
                ? td("facts", {
                    zones: venue.zones.length,
                    rows: venue.rowCount,
                    length: formatLength(venue.capacityCm, locale),
                  })
                : td("factsOpen", { zones: venue.zones.length, rows: venue.rowCount })}
            </span>
          </span>
        }
      />

      {/* Address and access first (UX-016): on site this is what people open the Ort for. */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title={td("address")}
          actions={
            routeHref ? (
              <a
                href={routeHref}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: "default" })}
              >
                <Navigation aria-hidden />
                {td("route")}
              </a>
            ) : undefined
          }
        >
          <PanelBody className="flex flex-col gap-3">
            <Facts
              items={[
                {
                  label: td("addressLabel"),
                  value: <AddressLink place={venue} fallback={t("none")} title={td("openMap")} />,
                },
                ...(venue.lat !== null && venue.lng !== null
                  ? [
                      {
                        label: td("coordinatesLabel"),
                        value: (
                          <span className="tabular">
                            {formatCoordinate(venue.lat, locale)} /{" "}
                            {formatCoordinate(venue.lng, locale)}
                          </span>
                        ),
                      },
                    ]
                  : []),
                {
                  label: td("accessLabel"),
                  value: venue.accessInfo ? (
                    <span className="whitespace-pre-line">{venue.accessInfo}</span>
                  ) : (
                    <span className="text-muted-foreground">{td("noAccess")}</span>
                  ),
                },
              ]}
            />
          </PanelBody>
        </Panel>

        <Panel title={td("owner")}>
          <PanelBody>
            {venue.landownerId ? (
              <Facts
                items={[
                  {
                    label: td("ownerLabel"),
                    value: (
                      <Link
                        href={`/kontakte?vorschau=${venue.landownerId}` as never}
                        className="font-semibold text-accent-soft-foreground hover:underline"
                      >
                        {venue.landownerName}
                      </Link>
                    ),
                  },
                  { label: td("personLabel"), value: venue.landownerPerson ?? t("none") },
                  {
                    label: td("phoneLabel"),
                    value: venue.landownerPhone ? (
                      <PhoneLink phone={venue.landownerPhone} icon />
                    ) : (
                      t("none")
                    ),
                  },
                  {
                    label: td("emailLabel"),
                    value: venue.landownerEmail ? (
                      <MailLink email={venue.landownerEmail} />
                    ) : (
                      t("none")
                    ),
                  },
                ]}
              />
            ) : (
              <p className="text-muted-foreground">{td("noOwner")}</p>
            )}
          </PanelBody>
        </Panel>
      </div>

      {can(actor.role, "permit", "read") && (
        <Link
          href={`/genehmigungen?ort=${venue.id}` as never}
          className="inline-flex w-fit items-center gap-1.5 font-medium text-accent-soft-foreground text-small hover:underline"
        >
          <FileCheck2 aria-hidden className="size-4" />
          {(await getTranslations("nav"))("permits")}
        </Link>
      )}

      {/* The two boxes of the handwritten notes (HN-15): what happens here, and the markets held here. */}
      <KeyboardRows className="grid gap-6 lg:grid-cols-2">
        {showEvents && (
          <Panel
            title={td("events")}
            meta={events.upcoming.length}
            cardClassName="overflow-clip"
            actions={
              <Link
                href={`/veranstaltungen?ort=${venue.id}&status=alle&saison=alle` as never}
                className={panelActionLink}
              >
                {td("allEvents")}
                <ArrowRight aria-hidden className="size-3.5" />
              </Link>
            }
          >
            <EventGroup
              title={td("upcoming")}
              empty={td("noUpcoming")}
              events={events.upcoming}
              locale={locale}
            />
            <EventGroup
              title={td("recent")}
              empty={td("noRecent")}
              events={events.recent}
              locale={locale}
              more={{
                href: `/archiv/veranstaltungen?q=${encodeURIComponent(venue.name)}`,
                label: td("inArchive"),
              }}
            />
          </Panel>
        )}

        {showPresets && (
          <Panel
            title={td("presets")}
            meta={venuePresets.length}
            className="self-start"
            cardClassName="overflow-clip"
          >
            {venuePresets.length === 0 ? (
              <PanelBody className="text-muted-foreground">{td("noPresets")}</PanelBody>
            ) : (
              <ul className="m-0 list-none p-0">
                {venuePresets.map((p) => {
                  const href = `/vorlagen/${p.id}`;
                  return (
                    <li
                      key={p.id}
                      data-row
                      data-href={href}
                      // biome-ignore lint/a11y/noNoninteractiveTabindex: rows are focusable for J/K/Enter (KeyboardRows)
                      tabIndex={0}
                      className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 border-border-subtle border-b px-4 py-2.5 last:border-b-0 hover:bg-hover ${rowFocus}`}
                    >
                      <div className="min-w-0">
                        <Link
                          href={href as never}
                          tabIndex={-1}
                          className="font-semibold text-accent-soft-foreground hover:underline"
                        >
                          {p.name}
                        </Link>
                        <p className="text-muted-foreground text-small">
                          {rruleText(p.rrule, locale)}
                        </p>
                      </div>
                      <PresetStatusBadge active={p.active} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        )}
      </KeyboardRows>

      {isModuleVisible("booking") && (
        <section aria-labelledby="zones-title" className="flex flex-col gap-3">
          <PanelHeading
            id="zones-title"
            className="mb-0"
            actions={canWrite ? <AddZoneButton venueId={venue.id} /> : undefined}
          >
            {td("zones")}
          </PanelHeading>
          {venue.zones.length === 0 ? (
            <Panel>
              <PanelBody className="text-muted-foreground">{td("noZones")}</PanelBody>
            </Panel>
          ) : (
            <div className="grid gap-4 2xl:grid-cols-2">
              {venue.zones.map((zone, index) => (
                <Panel key={zone.id} className="overflow-clip">
                  <PanelHeader className="py-2.5">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
                      <h3 className="font-semibold">{zone.name}</h3>
                      <span className="tabular text-muted-foreground text-small">
                        {zone.rows.length > 0
                          ? td("zoneSummary", {
                              rows: zone.rows.length,
                              length: formatLength(zone.lengthCm, locale),
                            })
                          : td("zoneSummaryEmpty")}
                      </span>
                    </div>
                    {canWrite && (
                      <ZoneControls
                        venueId={venue.id}
                        zone={{ id: zone.id, name: zone.name, rows: zone.rows }}
                        index={index}
                        count={venue.zones.length}
                      />
                    )}
                  </PanelHeader>
                  <Table>
                    <caption className="sr-only">{td("zoneCaption", { zone: zone.name })}</caption>
                    <THead>
                      <tr>
                        <TH>{td("row")}</TH>
                        <TH className="text-right">{td("length")}</TH>
                        <TH className="text-right">{td("depth")}</TH>
                        <TH className="text-right">{td("cars")}</TH>
                        <TH className="text-center">{td("power")}</TH>
                        <TH className="text-center">{td("water")}</TH>
                        {canWrite && (
                          <TH>
                            <span className="sr-only">{tm("row.actions")}</span>
                          </TH>
                        )}
                      </tr>
                    </THead>
                    <tbody>
                      {zone.rows.length === 0 && (
                        <tr>
                          <td
                            colSpan={canWrite ? 7 : 6}
                            className="px-3 py-4 text-muted-foreground text-small"
                          >
                            {tm("row.empty")}
                          </td>
                        </tr>
                      )}
                      {zone.rows.map((row) => (
                        <TR key={row.id}>
                          <TD className="font-medium">{row.label}</TD>
                          <TD className="tabular whitespace-nowrap text-right">
                            {formatLength(row.lengthCm, locale)}
                          </TD>
                          <TD className="tabular whitespace-nowrap text-right">
                            {formatLength(row.depthCm, locale)}
                          </TD>
                          <TD className="tabular text-right">{row.carSlots}</TD>
                          <TD className="text-center">
                            <Flag on={row.power} yes={td("yes")} no={td("no")} />
                          </TD>
                          <TD className="text-center">
                            <Flag on={row.water} yes={td("yes")} no={td("no")} />
                          </TD>
                          {canWrite && (
                            <TD className="w-20 text-right">
                              <RowControls
                                zone={{ id: zone.id, name: zone.name, rows: zone.rows }}
                                row={{
                                  id: row.id,
                                  label: row.label,
                                  lengthCm: row.lengthCm,
                                  depthCm: row.depthCm,
                                  carAllowed: row.carAllowed,
                                  carSlots: row.carSlots,
                                  power: row.power,
                                  water: row.water,
                                }}
                              />
                            </TD>
                          )}
                        </TR>
                      ))}
                    </tbody>
                    {zone.rows.length > 0 && (
                      <tfoot>
                        <tr className="bg-surface-2 font-semibold">
                          <th scope="row" className="h-row px-3 py-(--cell-y) text-left">
                            {td("total")}
                          </th>
                          <td className="tabular whitespace-nowrap px-3 text-right">
                            {formatLength(zone.lengthCm, locale)}
                          </td>
                          <td />
                          <td className="tabular px-3 text-right">{zone.carSlots}</td>
                          <td className="tabular px-3 text-center">
                            {zone.rows.filter((r) => r.power).length}/{zone.rows.length}
                          </td>
                          <td className="tabular px-3 text-center">
                            {zone.rows.filter((r) => r.water).length}/{zone.rows.length}
                          </td>
                          {canWrite && <td />}
                        </tr>
                      </tfoot>
                    )}
                  </Table>
                </Panel>
              ))}
            </div>
          )}
        </section>
      )}

      <AgreementsSection venueId={id} />

      {/* Plans, notices and photos of the Ort itself (`document.venue_id`); agreements keep their own files. */}
      <RecordDocuments
        linkKey="venueId"
        id={venue.id}
        empty={(await getTranslations("documents.record"))("emptyVenue")}
      />
    </Page>
  );
}

function Flag({ on, yes, no }: { on: boolean; yes: string; no: string }) {
  return on ? (
    <span className="inline-flex items-center text-status-ok">
      <Check aria-hidden className="size-4" strokeWidth={2.5} />
      <span className="sr-only">{yes}</span>
    </span>
  ) : (
    <span className="text-faint-foreground">
      <span aria-hidden>–</span>
      <span className="sr-only">{no}</span>
    </span>
  );
}

async function EventGroup({
  title,
  empty,
  events,
  locale,
  more,
}: {
  title: string;
  empty: string;
  events: VenueEvent[];
  locale: string;
  /** A link after the group (the Archiv for past events). */
  more?: { href: string; label: string };
}) {
  const td = await getTranslations("venues.detail");
  return (
    <div>
      <h3 className="border-border-subtle border-b bg-sunken px-4 py-1.5 font-semibold text-foreground-2 text-tiny">
        {title}
      </h3>
      {events.length === 0 ? (
        <p className="px-4 py-3 text-muted-foreground text-small">{empty}</p>
      ) : (
        <Table>
          <caption className="sr-only">
            {td("eventsCaption")}: {title}
          </caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">{td("eventDate")}</th>
              <th scope="col">{td("eventName")}</th>
              <th scope="col">{td("eventStatus")}</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <TR
                key={e.id}
                data-row
                data-href={`/veranstaltungen/${e.id}`}
                tabIndex={0}
                className={`cursor-pointer ${rowFocus}`}
              >
                <TD className="tabular whitespace-nowrap font-semibold">
                  {formatDateRange(e.startsOn, e.endsOn, locale)}
                </TD>
                <TD>
                  <Link
                    href={`/veranstaltungen/${e.id}` as never}
                    tabIndex={-1}
                    className="font-medium text-accent-soft-foreground hover:underline"
                  >
                    {e.name}
                  </Link>
                </TD>
                <TD>
                  <EventStatusBadge status={e.status} />
                </TD>
              </TR>
            ))}
          </tbody>
        </Table>
      )}
      {more && events.length > 0 && (
        <Link
          href={more.href as never}
          className="flex items-center gap-1 border-border-subtle border-t px-4 py-2 font-medium text-accent-soft-foreground text-small hover:underline"
        >
          {more.label}
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      )}
    </div>
  );
}
