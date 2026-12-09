"use client";

import type { PermitCategory, PermitScope } from "@marktwerk/core";
import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { updatePermitAction } from "@/app/(app)/genehmigungen/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { callAction } from "@/lib/call-action";
import { usePermitErrorText } from "./use-permit-error";

export function PermitEditForm({
  permitId,
  scope,
  eventId,
  contacts,
  markets,
  initial,
  titleId,
  heading,
  children,
}: {
  permitId: string;
  scope: PermitScope;
  eventId?: string | null;
  contacts: { id: string; name: string }[];
  markets: { id: string; name: string }[];
  titleId?: string;
  heading?: string;
  children?: React.ReactNode;
  initial: {
    title: string;
    category: PermitCategory;
    authorityContactId: string;
    applyBy: string;
    appliedAt: string;
    expectedDecisionOn: string;
    grantedAt: string;
    validFrom: string;
    validUntil: string;
    referenceNo: string;
    notes: string;
    bundleMarketIds: string[];
  };
}) {
  const t = useTranslations("permitDrawer");
  const tCat = useTranslations("permitCategories");
  const { showToast } = useShell();
  const errorText = usePermitErrorText();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const [title, setTitle] = useState(initial.title);
  const [category, setCategory] = useState<PermitCategory>(initial.category);
  const [authorityContactId, setAuthorityContactId] = useState(initial.authorityContactId);
  const [applyBy, setApplyBy] = useState(initial.applyBy);
  const [appliedAt, setAppliedAt] = useState(initial.appliedAt);
  const [expectedDecisionOn, setExpectedDecisionOn] = useState(initial.expectedDecisionOn);
  const [grantedAt, setGrantedAt] = useState(initial.grantedAt);
  const [validFrom, setValidFrom] = useState(initial.validFrom);
  const [validUntil, setValidUntil] = useState(initial.validUntil);
  const [referenceNo, setReferenceNo] = useState(initial.referenceNo);
  const [notes, setNotes] = useState(initial.notes);
  const [bundleMarketIds, setBundleMarketIds] = useState<string[]>(initial.bundleMarketIds);

  if (!open) {
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {heading && (
            <h3 id={titleId} className="m-0 font-semibold text-foreground-2 text-small">
              {heading}
            </h3>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setOpen(true)}
            className="h-7 gap-1.5 px-2 text-tiny"
          >
            <Pencil className="size-3.5" aria-hidden />
            {t("edit")}
          </Button>
        </div>
        {children}
      </>
    );
  }

  function toggleMarket(id: string) {
    setBundleMarketIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorCode(null);
    startTransition(async () => {
      const res = await callAction(() =>
        updatePermitAction(
          permitId,
          {
            title,
            category,
            authorityContactId: authorityContactId || null,
            applyBy: applyBy || null,
            appliedAt: appliedAt || null,
            expectedDecisionOn: expectedDecisionOn || null,
            grantedAt: grantedAt || null,
            validFrom: validFrom || null,
            validUntil: validUntil || null,
            referenceNo: referenceNo || null,
            notes: notes || null,
            ...(scope === "season_bundle" ? { presetIds: bundleMarketIds } : {}),
          },
          eventId,
        ),
      );
      if (!res.ok) {
        setErrorCode(errorText(res));
        return;
      }
      setOpen(false);
      router.refresh();
      showToast({ message: t("savedToast"), key: `permit:${permitId}` });
    });
  }

  function resetAndClose() {
    setTitle(initial.title);
    setCategory(initial.category);
    setAuthorityContactId(initial.authorityContactId);
    setApplyBy(initial.applyBy);
    setAppliedAt(initial.appliedAt);
    setExpectedDecisionOn(initial.expectedDecisionOn);
    setGrantedAt(initial.grantedAt);
    setValidFrom(initial.validFrom);
    setValidUntil(initial.validUntil);
    setReferenceNo(initial.referenceNo);
    setNotes(initial.notes);
    setBundleMarketIds(initial.bundleMarketIds);
    setErrorCode(null);
    setOpen(false);
  }

  return (
    <form
      data-editing="true"
      onSubmit={handleSubmit}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          resetAndClose();
        }
      }}
      className="flex w-full flex-col gap-3 rounded-md border bg-surface-2 p-3"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label htmlFor="pe-title" className="flex flex-col gap-1 text-tiny sm:col-span-2">
          <span className="font-medium text-foreground-2">{t("fields.title")}</span>
          <Input id="pe-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label className="flex flex-col gap-1 text-tiny">
          <span className="font-medium text-foreground-2">{t("fields.category")}</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as PermitCategory)}
            className="h-9 rounded-md border bg-card px-2.5 text-small"
          >
            <option value="city">{tCat("city")}</option>
            <option value="external">{tCat("external")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-tiny">
          <span className="font-medium text-foreground-2">{t("fields.contact")}</span>
          <select
            value={authorityContactId}
            onChange={(e) => setAuthorityContactId(e.target.value)}
            className="h-9 rounded-md border bg-card px-2.5 text-small"
          >
            <option value="">{t("none")}</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="pe-apply-by" className="flex flex-col gap-1 text-tiny">
          <span className="font-medium text-foreground-2">{t("fields.applyBy")}</span>
          <Input
            id="pe-apply-by"
            type="date"
            value={applyBy}
            onChange={(e) => setApplyBy(e.target.value)}
          />
        </label>
        <label htmlFor="pe-ref-no" className="flex flex-col gap-1 text-tiny">
          <span className="font-medium text-foreground-2">{t("fields.referenceNo")}</span>
          <Input
            id="pe-ref-no"
            value={referenceNo}
            onChange={(e) => setReferenceNo(e.target.value)}
          />
        </label>
        <label htmlFor="pe-applied-at" className="flex flex-col gap-1 text-tiny">
          <span className="font-medium text-foreground-2">{t("fields.appliedAt")}</span>
          <Input
            id="pe-applied-at"
            type="date"
            value={appliedAt}
            onChange={(e) => setAppliedAt(e.target.value)}
          />
        </label>
        <label htmlFor="pe-expected" className="flex flex-col gap-1 text-tiny">
          <span className="font-medium text-foreground-2">{t("fields.expectedDecisionOn")}</span>
          <Input
            id="pe-expected"
            type="date"
            value={expectedDecisionOn}
            onChange={(e) => setExpectedDecisionOn(e.target.value)}
          />
        </label>
        <label htmlFor="pe-granted-at" className="flex flex-col gap-1 text-tiny">
          <span className="font-medium text-foreground-2">{t("fields.grantedAt")}</span>
          <Input
            id="pe-granted-at"
            type="date"
            value={grantedAt}
            onChange={(e) => setGrantedAt(e.target.value)}
          />
        </label>
        <label htmlFor="pe-valid-until" className="flex flex-col gap-1 text-tiny">
          <span className="font-medium text-foreground-2">{t("fields.validUntil")}</span>
          <Input
            id="pe-valid-until"
            type="date"
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
          />
        </label>
        <label htmlFor="pe-valid-from" className="flex flex-col gap-1 text-tiny sm:col-span-2">
          <span className="font-medium text-foreground-2">{t("fields.validFrom")}</span>
          <Input
            id="pe-valid-from"
            type="date"
            value={validFrom}
            onChange={(e) => setValidFrom(e.target.value)}
          />
        </label>
      </div>

      {scope === "season_bundle" && markets.length > 0 && (
        <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
          <legend className="mb-1 font-medium text-foreground-2 text-tiny">
            {t("fields.coveredMarkets")}
          </legend>
          <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto rounded-md border bg-card p-2">
            {markets.map((m) => (
              <label key={m.id} className="flex cursor-pointer items-center gap-2 text-tiny">
                <input
                  type="checkbox"
                  checked={bundleMarketIds.includes(m.id)}
                  onChange={() => toggleMarket(m.id)}
                />
                <span className="truncate">{m.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <label className="flex flex-col gap-1 text-tiny">
        <span className="font-medium text-foreground-2">{t("fields.notes")}</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          className="rounded-md border bg-card px-2.5 py-1.5 text-small"
        />
      </label>

      {errorCode && <p className="m-0 text-critical-foreground text-tiny">{errorCode}</p>}

      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={resetAndClose}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
