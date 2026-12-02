import { can } from "@marktwerk/core";
import { parseLetterParam } from "@marktwerk/core/text/letter";
import { Eye, Pencil, Plus, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ContactVorschau } from "@/components/catalogue/contact-vorschau";
import { ContactKindBadge } from "@/components/catalogue/kinds";
import { ContactReach, ReachValue } from "@/components/contacts/contact-reach";
import { contactListQuery, withContactList } from "@/components/contacts/list-context";
import { Page, PageHeader } from "@/components/shell/page";
import { buttonVariants } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/chip";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { LetterFilter } from "@/components/ui/letter-filter";
import { LiveSearch } from "@/components/ui/live-search";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { RowActions, rowFocus, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import {
  CONTACT_KINDS,
  type ContactSort,
  isContactKind,
  isContactSort,
  listContacts,
} from "@/server/queries/contacts";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("contacts") };
}

const PATH = "/kontakte";

export default async function ContactsPage({ searchParams }: PageProps<"/kontakte">) {
  await requirePermission("contact", "read");
  const actor = await getActor();
  const canWrite = can(actor.role, "contact", "write");
  const sp = await searchParams;
  const t = await getTranslations("contacts");
  const q = param(sp.q)?.slice(0, 100);
  const kindParam = param(sp.art);
  const kind = isContactKind(kindParam) ? kindParam : undefined;
  const vorschauId = param(sp.vorschau);
  const letter = parseLetterParam(param(sp.buchstabe));
  // Sort by a column (UX-055): `?sortierung=art|stadt`, `&richtung=ab` for descending.
  const sortParam = param(sp.sortierung);
  const sortKey: ContactSort = isContactSort(sortParam) ? sortParam : "name";
  const sortDir: "asc" | "desc" = param(sp.richtung) === "ab" ? "desc" : "asc";
  const { rows, counts, total, letterTotal, letters } = await listContacts(q, kind, letter, {
    by: sortKey,
    dir: sortDir,
  });
  const sortBy = (key: ContactSort) => ({
    href: hrefWith(PATH, sp, {
      sortierung: key === "name" ? undefined : key,
      richtung: key === sortKey && sortDir === "asc" ? "ab" : undefined,
      vorschau: undefined,
    }),
    dir: key === sortKey ? sortDir : null,
  });
  // Search, filters and sort travel to "Kontakt anlegen" and "Bearbeiten" and back (UX-038).
  const liste = contactListQuery(sp);

  return (
    <Page crumbs={[{ label: t("title") }]}>
      <PageHeader
        title={t("title")}
        subtitle={
          q ? (
            // A search says what it found ("0 Treffer für …") and offers the way back, instead of "0 Kontakte".
            <>
              {t("subtitleSearch", { count: total, query: q })}
              {" · "}
              <Link
                href={hrefWith(PATH, sp, { q: undefined, vorschau: undefined }) as never}
                className="font-medium text-accent-soft-foreground hover:underline"
              >
                {t("resetSearch")}
              </Link>
            </>
          ) : (
            t("subtitle", { count: total })
          )
        }
        actions={
          canWrite && (
            <Link
              href={withContactList("/kontakte/neu", liste) as never}
              className={buttonVariants({ variant: "default" })}
            >
              <Plus aria-hidden />
              {t("new")}
            </Link>
          )
        }
      />

      <LiveSearch
        standalone={{
          label: t("search"),
          hidden: {
            art: kind,
            buchstabe: letter,
            sortierung: param(sp.sortierung),
            richtung: param(sp.richtung),
          },
        }}
        placeholder={t("searchPlaceholder")}
        resetKeys={["vorschau"]}
        maxQueryLength={100}
      />

      {/* biome-ignore lint/a11y/useSemanticElements: a labelled group of links, not form controls */}
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("kindsLabel")}>
        <FilterChip
          href={hrefWith(PATH, sp, { art: undefined, vorschau: undefined })}
          active={!kind}
          count={letterTotal}
        >
          {t("all")}
        </FilterChip>
        {CONTACT_KINDS.map((k) => (
          <FilterChip
            key={k}
            href={hrefWith(PATH, sp, { art: k, vorschau: undefined })}
            active={kind === k}
            count={counts[k] ?? 0}
          >
            {t(`kinds.${k}`)}
          </FilterChip>
        ))}
      </div>

      <LetterFilter
        active={letter}
        available={letters}
        hrefFor={(l) => hrefWith(PATH, sp, { buchstabe: l, vorschau: undefined })}
      />

      <Panel className="overflow-hidden">
        {rows.length === 0 && total === 0 && !q ? (
          <EmptyState icon={SearchX} title={t("empty")} hint={t("emptyHint")} />
        ) : rows.length === 0 ? (
          <EmptyState icon={SearchX} title={t("emptyFiltered")}>
            <Link
              href={PATH}
              className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
            >
              {t("resetFilters")}
            </Link>
          </EmptyState>
        ) : (
          <>
            {/* Phones (< 640 px): stacked cards with Name, Art and the two actions people come here for.
                A tap anywhere on a card opens its Vorschau (UT-18); Anrufen and E-Mail are the only calls. */}
            <KeyboardRows className="sm:hidden">
              <ul className="m-0 flex list-none flex-col p-0">
                {rows.map((r) => {
                  const peek = hrefWith(PATH, sp, { vorschau: r.id });
                  return (
                    <li
                      key={r.id}
                      data-href={peek}
                      data-selected={vorschauId === r.id ? "" : undefined}
                      className="flex cursor-pointer flex-col gap-2 border-border-subtle border-b px-4 py-3 last:border-b-0 hover:bg-hover data-selected:bg-selected"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          href={peek as never}
                          scroll={false}
                          aria-label={t("preview", { name: r.name })}
                          className="min-w-0 font-semibold text-accent-soft-foreground [overflow-wrap:anywhere]"
                        >
                          {r.name}
                        </Link>
                        <ContactKindBadge kind={r.kind} label={t(`kinds.${r.kind}`)} />
                      </div>
                      {(r.contactPerson || r.city) && (
                        <p className="text-muted-foreground text-small">
                          {[r.contactPerson, r.city].filter(Boolean).join(" · ")}
                        </p>
                      )}
                      <ContactReach name={r.name} phone={r.phone} email={r.email} />
                    </li>
                  );
                })}
              </ul>
            </KeyboardRows>
            <div className="hidden sm:block">
              <KeyboardRows>
                <Table>
                  <caption className="sr-only">{t("caption")}</caption>
                  <THead>
                    <tr>
                      <TH sort={sortBy("name")}>{t("cols.name")}</TH>
                      <TH sort={sortBy("art")}>{t("cols.kind")}</TH>
                      <TH>{t("cols.person")}</TH>
                      <TH>{t("cols.phone")}</TH>
                      <TH>{t("cols.email")}</TH>
                      <TH sort={sortBy("stadt")}>{t("cols.city")}</TH>
                      <TH>{t("cols.notes")}</TH>
                      <TH>
                        <span className="sr-only">{t("cols.actions")}</span>
                      </TH>
                    </tr>
                  </THead>
                  <tbody>
                    {rows.map((r) => {
                      const peek = hrefWith(PATH, sp, { vorschau: r.id });
                      return (
                        <TR
                          key={r.id}
                          tabIndex={0}
                          data-row
                          data-href={peek}
                          data-peek={peek}
                          aria-current={vorschauId === r.id}
                          className={`cursor-pointer ${rowFocus}`}
                        >
                          <TD className="min-w-44 max-w-64">
                            <Link
                              href={peek as never}
                              scroll={false}
                              tabIndex={-1}
                              className="font-semibold text-accent-soft-foreground hover:underline"
                            >
                              {r.name}
                            </Link>
                          </TD>
                          <TD>
                            <ContactKindBadge kind={r.kind} label={t(`kinds.${r.kind}`)} />
                          </TD>
                          <TD>
                            {r.contactPerson ?? (
                              <span className="text-faint-foreground">{t("none")}</span>
                            )}
                          </TD>
                          <TD>
                            {r.phone ? (
                              <ReachValue kind="phone" value={r.phone} name={r.name} />
                            ) : (
                              <span className="text-faint-foreground">{t("none")}</span>
                            )}
                          </TD>
                          <TD className="min-w-48 max-w-56">
                            {r.email ? (
                              <ReachValue kind="email" value={r.email} name={r.name} />
                            ) : (
                              <span className="text-faint-foreground">{t("none")}</span>
                            )}
                          </TD>
                          {/* Town names stay whole ("Rösrath", not "Rös-rath"); notes give way. */}
                          <TD className="min-w-28 whitespace-nowrap">
                            {r.city ?? <span className="text-faint-foreground">{t("none")}</span>}
                          </TD>
                          <TD
                            className="max-w-48 truncate text-muted-foreground"
                            title={r.notes ?? undefined}
                          >
                            {r.notes ?? ""}
                          </TD>
                          <TD className="w-20">
                            <RowActions>
                              <Link
                                href={peek as never}
                                scroll={false}
                                tabIndex={-1}
                                aria-label={t("preview", { name: r.name })}
                                className="grid size-7 place-items-center rounded-md hover:bg-hover"
                              >
                                <Eye className="size-4" />
                              </Link>
                              {canWrite && (
                                <Link
                                  href={
                                    withContactList(`/kontakte/${r.id}/bearbeiten`, liste) as never
                                  }
                                  tabIndex={-1}
                                  aria-label={t("editRow", { name: r.name })}
                                  className="grid size-7 place-items-center rounded-md hover:bg-hover"
                                >
                                  <Pencil className="size-4" />
                                </Link>
                              )}
                            </RowActions>
                          </TD>
                        </TR>
                      );
                    })}
                  </tbody>
                </Table>
              </KeyboardRows>
            </div>
          </>
        )}
      </Panel>

      <p className="touch:hidden text-muted-foreground text-tiny">{t("keys")}</p>

      {vorschauId && (
        <ContactVorschau
          id={vorschauId}
          closeHref={hrefWith(PATH, sp, { vorschau: undefined })}
          liste={liste}
        />
      )}
    </Page>
  );
}
