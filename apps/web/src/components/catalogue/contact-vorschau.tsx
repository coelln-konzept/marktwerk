import { can } from "@marktwerk/core";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AssignVenue } from "@/components/contacts/assign-venue";
import { ContactDrawerBody } from "@/components/contacts/contact-drawer-edit";
import { ContactReach } from "@/components/contacts/contact-reach";
import { Drawer } from "@/components/ui/drawer";
import { AddressLink, MailLink, PhoneLink } from "@/components/ui/phone";
import { Facts } from "@/components/ui/vorschau";
import { getActor } from "@/server/actor";
import { getContact } from "@/server/queries/contacts";
import { ContactKindBadge } from "./kinds";

/**
 * Vorschau of one contact with all fields and the venues it owns. Has no detail page of its own.
 * `liste` is the Kontakte list's query, which "Bearbeiten" carries along (UX-038).
 */
export async function ContactVorschau({
  id,
  closeHref,
}: {
  id: string;
  closeHref: string;
  liste?: string;
}) {
  const contact = await getContact(id);
  if (!contact) return null;
  const t = await getTranslations("contacts");
  const actor = await getActor();
  // A Behörde or Eigentümer can be entered at an Ort from here (UX-055).
  const canAssign =
    can(actor.role, "venue", "write") &&
    (contact.kind === "landowner" || contact.kind === "authority");
  return (
    <Drawer
      kind={t("vorschau.kind")}
      title={contact.name}
      closeHref={closeHref}
      badges={<ContactKindBadge kind={contact.kind} label={t(`kinds.${contact.kind}`)} />}
    >
      <ContactDrawerBody
        key={contact.id}
        contact={{
          id: contact.id,
          kind: contact.kind,
          name: contact.name,
          contactPerson: contact.contactPerson,
          phone: contact.phone,
          email: contact.email,
          street: contact.street,
          postalCode: contact.postalCode,
          city: contact.city,
          notes: contact.notes,
          updatedAt: contact.updatedAt,
        }}
        closeHref={closeHref}
        canWrite={can(actor.role, "contact", "write")}
        canArchive={can(actor.role, "contact", "delete")}
        readOnlyView={
          <>
            <Facts
              items={[
                { label: t("vorschau.person"), value: contact.contactPerson ?? t("none") },
                {
                  label: t("vorschau.phone"),
                  value: contact.phone ? <PhoneLink phone={contact.phone} icon /> : t("none"),
                },
                {
                  label: t("vorschau.email"),
                  value: contact.email ? <MailLink email={contact.email} /> : t("none"),
                },
                {
                  label: t("vorschau.address"),
                  value: <AddressLink place={contact} fallback={t("none")} />,
                },
                {
                  label: t("vorschau.notes"),
                  value: contact.notes ? (
                    <span className="text-small">{contact.notes}</span>
                  ) : (
                    t("none")
                  ),
                },
              ]}
            />
            <ContactReach name={contact.name} phone={contact.phone} email={contact.email} primary />
            <section aria-labelledby="vorschau-venues">
              <h3
                id="vorschau-venues"
                className="mb-1.5 font-semibold text-muted-foreground text-tiny uppercase tracking-wide"
              >
                {t("vorschau.venues")}
              </h3>
              {contact.venues.length === 0 ? (
                <p className="text-muted-foreground text-small">{t("vorschau.noVenues")}</p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                  {contact.venues.map((v) => (
                    <li key={v.id}>
                      <Link
                        href={`/orte/${v.id}` as never}
                        className="inline-flex items-center gap-1.5 font-medium text-accent-soft-foreground text-small hover:underline"
                      >
                        {v.name}
                        <ExternalLink aria-hidden className="size-3.5" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {canAssign && (
                <div className="mt-2">
                  <AssignVenue
                    contact={{ id: contact.id, name: contact.name, kind: contact.kind }}
                  />
                </div>
              )}
            </section>
            {contact.agreements.length > 0 && (
              <section aria-labelledby="vorschau-agreements">
                <h3
                  id="vorschau-agreements"
                  className="mb-1.5 font-semibold text-muted-foreground text-tiny uppercase tracking-wide"
                >
                  {t("vorschau.agreements")}
                </h3>
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                  {contact.agreements.map((a) => (
                    <li key={a.id}>
                      <Link
                        href={`/orte/${a.venueId}` as never}
                        className="inline-flex items-center gap-1.5 font-medium text-accent-soft-foreground text-small hover:underline"
                      >
                        {a.venueName}
                        <ExternalLink aria-hidden className="size-3.5" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        }
      />
    </Drawer>
  );
}
