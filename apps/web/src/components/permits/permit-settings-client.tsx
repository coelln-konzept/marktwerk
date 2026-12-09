"use client";

import type { PermitBlueprintScope, PermitCategory, PermitStarterDefault } from "@marktwerk/core";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import {
  archiveBundleTemplateAction,
  archiveStarterItemAction,
  createBundleTemplateAction,
  createStarterItemAction,
  updateBundleTemplateAction,
  updateStarterItemAction,
} from "@/app/(app)/einstellungen/genehmigungen/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel, PanelBody, PanelHeading } from "@/components/ui/panel";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { callAction } from "@/lib/call-action";
import type { SeasonBundleTemplateRow, StarterItemRow } from "@/server/queries/permits";
import { usePermitErrorText } from "./use-permit-error";

function mdToGerman(md: string | null): string {
  if (!md) return "";
  const m = /^(\d{2})-(\d{2})$/.exec(md.trim());
  return m ? `${m[2]}.${m[1]}.` : md;
}

function germanToMd(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const de = /^(\d{1,2})\.(\d{1,2})\.?$/.exec(s);
  if (de) {
    const day = de[1]?.padStart(2, "0");
    const month = de[2]?.padStart(2, "0");
    return `${month}-${day}`;
  }
  return s;
}

export function PermitSettingsClient({
  starterItems,
  bundleTemplates,
  markets,
  contacts,
  canWrite,
  canDelete,
}: {
  starterItems: StarterItemRow[];
  bundleTemplates: SeasonBundleTemplateRow[];
  markets: { id: string; name: string }[];
  contacts: { id: string; name: string }[];
  canWrite: boolean;
  canDelete: boolean;
}) {
  const t = useTranslations("permitSettings");
  const tCat = useTranslations("permitCategories");
  const { showToast, showError } = useShell();
  const errorText = usePermitErrorText();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Starter item form state
  const [starterDraft, setStarterDraft] = useState<{
    id: string | null;
    title: string;
    category: PermitCategory;
    scope: PermitBlueprintScope;
    defaultForVenueKind: PermitStarterDefault;
    leadTimeDays: string;
    applyByMd: string;
  } | null>(null);

  // Season bundle template form state
  const [bundleDraft, setBundleDraft] = useState<{
    id: string | null;
    title: string;
    category: PermitCategory;
    authorityContactId: string;
    leadTimeDays: string;
    applyByMd: string;
    notes: string;
    presetIds: string[];
  } | null>(null);

  function saveStarter(e: React.FormEvent) {
    e.preventDefault();
    if (!starterDraft) return;
    const payload = {
      title: starterDraft.title,
      category: starterDraft.category,
      scope: starterDraft.scope,
      defaultForVenueKind: starterDraft.defaultForVenueKind,
      leadTimeDays: Number(starterDraft.leadTimeDays) || 0,
      applyByMd: germanToMd(starterDraft.applyByMd),
    };
    startTransition(async () => {
      const id = starterDraft.id;
      const res = id
        ? await callAction(() => updateStarterItemAction(id, payload))
        : await callAction(() => createStarterItemAction(payload));
      if (!res.ok) {
        showToast({ message: errorText(res), tone: "error" });
        return;
      }
      setStarterDraft(null);
      router.refresh();
      showToast({ message: t("savedToast") });
    });
  }

  function saveBundle(e: React.FormEvent) {
    e.preventDefault();
    if (!bundleDraft) return;
    const payload = {
      title: bundleDraft.title,
      category: bundleDraft.category,
      authorityContactId: bundleDraft.authorityContactId || null,
      leadTimeDays: Number(bundleDraft.leadTimeDays) || 0,
      applyByMd: germanToMd(bundleDraft.applyByMd),
      notes: bundleDraft.notes.trim() || null,
      presetIds: bundleDraft.presetIds,
    };
    startTransition(async () => {
      const id = bundleDraft.id;
      const res = id
        ? await callAction(() => updateBundleTemplateAction(id, payload))
        : await callAction(() => createBundleTemplateAction(payload));
      if (!res.ok) {
        showToast({ message: errorText(res), tone: "error" });
        return;
      }
      setBundleDraft(null);
      router.refresh();
      showToast({ message: t("savedToast") });
    });
  }

  return (
    <div className="flex flex-col gap-8">
      {/* Section 1: Customizable Starter List */}
      <section className="flex flex-col gap-3">
        <div>
          <PanelHeading
            className="mb-0"
            actions={
              canWrite && !starterDraft ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    setStarterDraft({
                      id: null,
                      title: "",
                      category: "city",
                      scope: "per_season",
                      defaultForVenueKind: "none",
                      leadTimeDays: "180",
                      applyByMd: "",
                    })
                  }
                >
                  <Plus className="size-4" aria-hidden />
                  {t("starterAdd")}
                </Button>
              ) : undefined
            }
          >
            {t("starterTitle")}
          </PanelHeading>
          <p className="m-0 max-w-[70ch] px-1 text-muted-foreground text-small">
            {t("starterDescription")}
          </p>
        </div>

        {starterDraft && (
          <Panel>
            <PanelBody>
              <form onSubmit={saveStarter} className="grid gap-3 sm:grid-cols-2">
                <label htmlFor="st-title" className="flex flex-col gap-1 text-tiny sm:col-span-2">
                  <span className="font-medium text-foreground-2">{t("fields.title")}</span>
                  <Input
                    id="st-title"
                    value={starterDraft.title}
                    onChange={(e) => setStarterDraft({ ...starterDraft, title: e.target.value })}
                    required
                  />
                </label>
                <label className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.category")}</span>
                  <select
                    value={starterDraft.category}
                    onChange={(e) =>
                      setStarterDraft({
                        ...starterDraft,
                        category: e.target.value as PermitCategory,
                      })
                    }
                    className="h-9 rounded-md border bg-card px-2.5 text-small"
                  >
                    <option value="city">{tCat("city")}</option>
                    <option value="external">{tCat("external")}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.scope")}</span>
                  <select
                    value={starterDraft.scope}
                    onChange={(e) =>
                      setStarterDraft({
                        ...starterDraft,
                        scope: e.target.value as PermitBlueprintScope,
                      })
                    }
                    className="h-9 rounded-md border bg-card px-2.5 text-small"
                  >
                    <option value="per_season">{t("scopes.per_season")}</option>
                    <option value="per_event">{t("scopes.per_event")}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.defaultFor")}</span>
                  <select
                    value={starterDraft.defaultForVenueKind}
                    onChange={(e) =>
                      setStarterDraft({
                        ...starterDraft,
                        defaultForVenueKind: e.target.value as PermitStarterDefault,
                      })
                    }
                    className="h-9 rounded-md border bg-card px-2.5 text-small"
                  >
                    <option value="all">{t("defaults.all")}</option>
                    <option value="municipal">{t("defaults.municipal")}</option>
                    <option value="private">{t("defaults.private")}</option>
                    <option value="none">{t("defaults.none")}</option>
                  </select>
                </label>
                <label htmlFor="st-lead-time" className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.leadTimeDays")}</span>
                  <Input
                    id="st-lead-time"
                    type="number"
                    min={0}
                    max={730}
                    value={starterDraft.leadTimeDays}
                    onChange={(e) =>
                      setStarterDraft({ ...starterDraft, leadTimeDays: e.target.value })
                    }
                  />
                </label>
                <label
                  htmlFor="st-apply-md"
                  className="flex flex-col gap-1 text-tiny sm:col-span-2"
                >
                  <span className="font-medium text-foreground-2">{t("fields.applyByMd")}</span>
                  <Input
                    id="st-apply-md"
                    value={starterDraft.applyByMd}
                    onChange={(e) =>
                      setStarterDraft({ ...starterDraft, applyByMd: e.target.value })
                    }
                    placeholder={t("fields.applyByMdPlaceholder")}
                  />
                </label>
                <div className="flex items-center gap-2 sm:col-span-2">
                  <Button type="submit" size="sm" disabled={pending}>
                    {t("save")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setStarterDraft(null)}
                  >
                    {t("cancel")}
                  </Button>
                </div>
              </form>
            </PanelBody>
          </Panel>
        )}

        <Panel className="overflow-hidden">
          <Table>
            <THead>
              <tr>
                <TH>{t("fields.title")}</TH>
                <TH>{t("fields.scope")}</TH>
                <TH>{t("fields.defaultFor")}</TH>
                <TH>{t("fields.leadTimeDays")}</TH>
                {(canWrite || canDelete) && <TH />}
              </tr>
            </THead>
            <tbody>
              {starterItems.map((item) => (
                <TR key={item.id}>
                  <TD>
                    <div className="font-medium">{item.title}</div>
                    <div className="text-muted-foreground text-tiny">{tCat(item.category)}</div>
                  </TD>
                  <TD>{t(`scopes.${item.scope}`)}</TD>
                  <TD>{t(`defaults.${item.defaultForVenueKind}`)}</TD>
                  <TD className="tabular">{item.leadTimeDays} d</TD>
                  {(canWrite || canDelete) && (
                    <TD className="whitespace-nowrap text-right">
                      <div className="inline-flex gap-1">
                        {canWrite && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={`${t("edit")}: ${item.title}`}
                            title={t("edit")}
                            onClick={() =>
                              setStarterDraft({
                                id: item.id,
                                title: item.title,
                                category: item.category,
                                scope: item.scope,
                                defaultForVenueKind: item.defaultForVenueKind,
                                leadTimeDays: String(item.leadTimeDays),
                                applyByMd: mdToGerman(item.applyByMd),
                              })
                            }
                          >
                            <Pencil className="size-3.5" aria-hidden />
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={`${t("remove")}: ${item.title}`}
                            title={t("remove")}
                            disabled={pending}
                            onClick={() =>
                              startTransition(async () => {
                                const res = await callAction(() =>
                                  archiveStarterItemAction(item.id),
                                );
                                if (!res.ok) {
                                  showError(errorText(res));
                                  return;
                                }
                                router.refresh();
                                showToast({ message: t("removedToast") });
                              })
                            }
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        )}
                      </div>
                    </TD>
                  )}
                </TR>
              ))}
            </tbody>
          </Table>
        </Panel>
      </section>

      {/* Section 2: Reusable Season Bundle Templates (e.g. Toiletten) */}
      <section className="flex flex-col gap-3">
        <div>
          <PanelHeading
            className="mb-0"
            actions={
              canWrite && !bundleDraft ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    setBundleDraft({
                      id: null,
                      title: "",
                      category: "external",
                      authorityContactId: "",
                      leadTimeDays: "60",
                      applyByMd: "",
                      notes: "",
                      presetIds: markets.map((m) => m.id),
                    })
                  }
                >
                  <Plus className="size-4" aria-hidden />
                  {t("bundleAdd")}
                </Button>
              ) : undefined
            }
          >
            {t("bundleTitle")}
          </PanelHeading>
          <p className="m-0 max-w-[70ch] px-1 text-muted-foreground text-small">
            {t("bundleDescription")}
          </p>
        </div>

        {bundleDraft && (
          <Panel>
            <PanelBody>
              <form onSubmit={saveBundle} className="grid gap-3 sm:grid-cols-2">
                <label htmlFor="bt-title" className="flex flex-col gap-1 text-tiny sm:col-span-2">
                  <span className="font-medium text-foreground-2">{t("fields.title")}</span>
                  <Input
                    id="bt-title"
                    value={bundleDraft.title}
                    onChange={(e) => setBundleDraft({ ...bundleDraft, title: e.target.value })}
                    placeholder={t("bundleTitlePlaceholder")}
                    required
                  />
                </label>
                <label className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.category")}</span>
                  <select
                    value={bundleDraft.category}
                    onChange={(e) =>
                      setBundleDraft({
                        ...bundleDraft,
                        category: e.target.value as PermitCategory,
                      })
                    }
                    className="h-9 rounded-md border bg-card px-2.5 text-small"
                  >
                    <option value="city">{tCat("city")}</option>
                    <option value="external">{tCat("external")}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.contact")}</span>
                  <select
                    value={bundleDraft.authorityContactId}
                    onChange={(e) =>
                      setBundleDraft({ ...bundleDraft, authorityContactId: e.target.value })
                    }
                    className="h-9 rounded-md border bg-card px-2.5 text-small"
                  >
                    <option value="">–</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label htmlFor="bt-lead-time" className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.leadTimeDays")}</span>
                  <Input
                    id="bt-lead-time"
                    type="number"
                    min={0}
                    max={730}
                    value={bundleDraft.leadTimeDays}
                    onChange={(e) =>
                      setBundleDraft({ ...bundleDraft, leadTimeDays: e.target.value })
                    }
                  />
                </label>
                <label htmlFor="bt-apply-md" className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.applyByMd")}</span>
                  <Input
                    id="bt-apply-md"
                    value={bundleDraft.applyByMd}
                    onChange={(e) => setBundleDraft({ ...bundleDraft, applyByMd: e.target.value })}
                    placeholder={t("fields.applyByMdPlaceholder")}
                  />
                </label>
                <fieldset className="m-0 flex flex-col gap-1 border-0 p-0 sm:col-span-2">
                  <legend className="mb-1 font-medium text-foreground-2 text-tiny">
                    {t("fields.markets")}
                  </legend>
                  <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto rounded-md border bg-surface-2 p-2 sm:grid-cols-3">
                    {markets.map((m) => (
                      <label
                        key={m.id}
                        className="flex cursor-pointer items-center gap-2 text-tiny"
                      >
                        <input
                          type="checkbox"
                          checked={bundleDraft.presetIds.includes(m.id)}
                          onChange={() =>
                            setBundleDraft({
                              ...bundleDraft,
                              presetIds: bundleDraft.presetIds.includes(m.id)
                                ? bundleDraft.presetIds.filter((x) => x !== m.id)
                                : [...bundleDraft.presetIds, m.id],
                            })
                          }
                        />
                        <span className="truncate">{m.name}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label htmlFor="bt-notes" className="flex flex-col gap-1 text-tiny sm:col-span-2">
                  <span className="font-medium text-foreground-2">{t("fields.notes")}</span>
                  <textarea
                    id="bt-notes"
                    rows={2}
                    value={bundleDraft.notes}
                    onChange={(e) => setBundleDraft({ ...bundleDraft, notes: e.target.value })}
                    className="rounded-md border bg-card px-2.5 py-1.5 text-small"
                  />
                </label>
                <div className="flex items-center gap-2 sm:col-span-2">
                  <Button type="submit" size="sm" disabled={pending}>
                    {t("save")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setBundleDraft(null)}
                  >
                    {t("cancel")}
                  </Button>
                </div>
              </form>
            </PanelBody>
          </Panel>
        )}

        <Panel className="overflow-hidden">
          <Table>
            <THead>
              <tr>
                <TH>{t("fields.title")}</TH>
                <TH>{t("fields.contact")}</TH>
                <TH>{t("fields.markets")}</TH>
                {(canWrite || canDelete) && <TH />}
              </tr>
            </THead>
            <tbody>
              {bundleTemplates.map((tpl) => (
                <TR key={tpl.id}>
                  <TD className="font-medium">{tpl.title}</TD>
                  <TD>{tpl.authorityName ?? <span className="text-faint-foreground">–</span>}</TD>
                  <TD className="text-muted-foreground text-tiny">
                    {tpl.markets.length > 0 ? tpl.markets.map((m) => m.name).join(", ") : "–"}
                  </TD>
                  {(canWrite || canDelete) && (
                    <TD className="whitespace-nowrap text-right">
                      <div className="inline-flex gap-1">
                        {canWrite && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={`${t("edit")}: ${tpl.title}`}
                            title={t("edit")}
                            onClick={() =>
                              setBundleDraft({
                                id: tpl.id,
                                title: tpl.title,
                                category: tpl.category,
                                authorityContactId: tpl.authorityContactId ?? "",
                                leadTimeDays: String(tpl.leadTimeDays),
                                applyByMd: mdToGerman(tpl.applyByMd),
                                notes: tpl.notes ?? "",
                                presetIds: tpl.markets.map((m) => m.id),
                              })
                            }
                          >
                            <Pencil className="size-3.5" aria-hidden />
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={`${t("remove")}: ${tpl.title}`}
                            title={t("remove")}
                            disabled={pending}
                            onClick={() =>
                              startTransition(async () => {
                                const res = await callAction(() =>
                                  archiveBundleTemplateAction(tpl.id),
                                );
                                if (!res.ok) {
                                  showError(errorText(res));
                                  return;
                                }
                                router.refresh();
                                showToast({ message: t("removedToast") });
                              })
                            }
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        )}
                      </div>
                    </TD>
                  )}
                </TR>
              ))}
            </tbody>
          </Table>
        </Panel>
      </section>
    </div>
  );
}
