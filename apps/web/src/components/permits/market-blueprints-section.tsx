"use client";

import type { PermitBlueprintScope, PermitCategory } from "@marktwerk/core";
import { Building2, Landmark, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import {
  archiveMarketBlueprintAction,
  createMarketBlueprintAction,
  updateMarketBlueprintAction,
} from "@/app/(app)/vorlagen/permit-actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel, PanelBody, PanelHeading } from "@/components/ui/panel";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { callAction } from "@/lib/call-action";
import type { MarketBlueprintRow } from "@/server/queries/permits";
import { usePermitErrorText } from "./use-permit-error";

type Draft = {
  id: string | null;
  title: string;
  category: PermitCategory;
  scope: PermitBlueprintScope;
  authorityContactId: string;
  leadTimeDays: string;
  applyByMd: string;
  notes: string;
};

const EMPTY_DRAFT: Draft = {
  id: null,
  title: "",
  category: "city",
  scope: "per_season",
  authorityContactId: "",
  leadTimeDays: "180",
  applyByMd: "",
  notes: "",
};

/** Convert stored `MM-DD` into German `DD.MM.` for the input field. */
function mdToGerman(md: string | null): string {
  if (!md) return "";
  const m = /^(\d{2})-(\d{2})$/.exec(md.trim());
  return m ? `${m[2]}.${m[1]}.` : md;
}

/** Accept German `DD.MM.` (or `D.M.`) as well as `MM-DD` and normalize to `MM-DD`. */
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

/**
 * "Genehmigungen & Buchungen" manager on the Markt page (`/vorlagen/[id]`, ADR 0026).
 */
export function MarketBlueprintsSection({
  presetId,
  rows,
  contacts,
  canWrite,
  canDelete,
}: {
  presetId: string;
  rows: MarketBlueprintRow[];
  contacts: { id: string; name: string }[];
  canWrite: boolean;
  canDelete: boolean;
}) {
  const t = useTranslations("marketBlueprints");
  const tCat = useTranslations("permitCategories");
  const { showToast } = useShell();
  const errorText = usePermitErrorText();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function openNew() {
    setDraft(EMPTY_DRAFT);
    setErrorCode(null);
  }

  function openEdit(r: MarketBlueprintRow) {
    setDraft({
      id: r.id,
      title: r.title,
      category: r.category,
      scope: r.scope,
      authorityContactId: r.authorityContactId ?? "",
      leadTimeDays: String(r.leadTimeDays),
      applyByMd: mdToGerman(r.applyByMd),
      notes: r.notes ?? "",
    });
    setErrorCode(null);
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setErrorCode(null);
    const payload = {
      title: draft.title,
      category: draft.category,
      scope: draft.scope,
      authorityContactId: draft.authorityContactId || null,
      leadTimeDays: Number(draft.leadTimeDays) || 0,
      applyByMd: germanToMd(draft.applyByMd),
      notes: draft.notes.trim() || null,
    };
    startTransition(async () => {
      const id = draft.id;
      const res = id
        ? await callAction(() => updateMarketBlueprintAction(presetId, id, payload))
        : await callAction(() => createMarketBlueprintAction(presetId, payload));
      if (!res.ok) {
        setErrorCode(errorText(res));
        return;
      }
      setDraft(null);
      router.refresh();
      showToast({ message: t("savedToast") });
    });
  }

  function handleArchive(id: string) {
    startTransition(async () => {
      const res = await callAction(() => archiveMarketBlueprintAction(presetId, id));
      if (!res.ok) {
        showToast({ message: t("errorGeneric"), tone: "error" });
        return;
      }
      router.refresh();
      showToast({ message: t("removedToast") });
    });
  }

  return (
    <section aria-labelledby="market-blueprints-title" className="flex flex-col gap-3">
      <div>
        <PanelHeading
          id="market-blueprints-title"
          className="mb-0"
          actions={
            canWrite && !draft ? (
              <Button type="button" size="sm" onClick={openNew}>
                <Plus className="size-4" aria-hidden />
                {t("add")}
              </Button>
            ) : undefined
          }
        >
          {t("title")}
        </PanelHeading>
        <p className="m-0 max-w-[70ch] px-1 text-muted-foreground text-small">{t("description")}</p>
      </div>

      {draft && (
        <Panel>
          <PanelBody>
            <form onSubmit={handleSave} className="flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label htmlFor="bp-title" className="flex flex-col gap-1 text-tiny sm:col-span-2">
                  <span className="font-medium text-foreground-2">{t("fields.title")}</span>
                  <Input
                    id="bp-title"
                    value={draft.title}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    placeholder={t("fields.titlePlaceholder")}
                    required
                  />
                </label>
                <label className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.scope")}</span>
                  <select
                    value={draft.scope}
                    onChange={(e) =>
                      setDraft({ ...draft, scope: e.target.value as PermitBlueprintScope })
                    }
                    className="h-9 rounded-md border bg-card px-2.5 text-small"
                  >
                    <option value="per_season">{t("scopes.per_season")}</option>
                    <option value="per_event">{t("scopes.per_event")}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.category")}</span>
                  <select
                    value={draft.category}
                    onChange={(e) =>
                      setDraft({ ...draft, category: e.target.value as PermitCategory })
                    }
                    className="h-9 rounded-md border bg-card px-2.5 text-small"
                  >
                    <option value="city">{tCat("city")}</option>
                    <option value="external">{tCat("external")}</option>
                  </select>
                </label>
                <label htmlFor="bp-lead-time" className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.leadTimeDays")}</span>
                  <Input
                    id="bp-lead-time"
                    type="number"
                    min={0}
                    max={730}
                    value={draft.leadTimeDays}
                    onChange={(e) => setDraft({ ...draft, leadTimeDays: e.target.value })}
                    required
                  />
                </label>
                <label htmlFor="bp-apply-md" className="flex flex-col gap-1 text-tiny">
                  <span className="font-medium text-foreground-2">{t("fields.applyByMd")}</span>
                  <Input
                    id="bp-apply-md"
                    value={draft.applyByMd}
                    onChange={(e) => setDraft({ ...draft, applyByMd: e.target.value })}
                    placeholder="TT.MM. (z. B. 30.11.)"
                  />
                </label>
                <label className="flex flex-col gap-1 text-tiny sm:col-span-2">
                  <span className="font-medium text-foreground-2">{t("fields.contact")}</span>
                  <select
                    value={draft.authorityContactId}
                    onChange={(e) => setDraft({ ...draft, authorityContactId: e.target.value })}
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
              </div>
              {errorCode && <p className="m-0 text-critical-foreground text-tiny">{errorCode}</p>}
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm" disabled={pending}>
                  {t("save")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setDraft(null)}
                  disabled={pending}
                >
                  {t("cancel")}
                </Button>
              </div>
            </form>
          </PanelBody>
        </Panel>
      )}

      {rows.length === 0 ? (
        <Panel>
          <PanelBody>
            <p className="m-0 font-medium">{t("empty")}</p>
            <p className="m-0 mt-1 text-muted-foreground text-small">{t("emptyHint")}</p>
          </PanelBody>
        </Panel>
      ) : (
        <Panel className="overflow-hidden">
          <Table>
            <THead>
              <tr>
                <TH>{t("cols.title")}</TH>
                <TH>{t("cols.scope")}</TH>
                <TH>{t("cols.deadline")}</TH>
                <TH>{t("cols.contact")}</TH>
                {(canWrite || canDelete) && (
                  <TH>
                    <span className="sr-only">{t("cols.actions")}</span>
                  </TH>
                )}
              </tr>
            </THead>
            <tbody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD>
                    <div className="font-medium">{r.title}</div>
                    <div className="inline-flex items-center gap-1 text-muted-foreground text-tiny">
                      {r.category === "city" ? (
                        <Landmark className="size-3" aria-hidden />
                      ) : (
                        <Building2 className="size-3" aria-hidden />
                      )}
                      {tCat(r.category)}
                    </div>
                  </TD>
                  <TD className="whitespace-nowrap">{t(`scopes.${r.scope}`)}</TD>
                  <TD className="tabular whitespace-nowrap">
                    {r.applyByMd
                      ? t("fixedDeadline", { md: r.applyByMd })
                      : t("leadTime", { days: r.leadTimeDays })}
                  </TD>
                  <TD>{r.authorityName ?? <span className="text-faint-foreground">–</span>}</TD>
                  {(canWrite || canDelete) && (
                    <TD className="whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1">
                        {canWrite && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => openEdit(r)}
                            aria-label={t("edit")}
                          >
                            <Pencil className="size-3.5" aria-hidden />
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => handleArchive(r.id)}
                            aria-label={t("remove")}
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
      )}
    </section>
  );
}
