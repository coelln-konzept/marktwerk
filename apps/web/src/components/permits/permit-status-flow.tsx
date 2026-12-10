"use client";

import {
  PERMIT_FLOW_STEPS,
  type PermitCategory,
  type PermitStatus,
  splitPermitTransitions,
} from "@marktwerk/core";
import { Check, CheckCircle2, Mail, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import {
  markPermitDatesNotifiedAction,
  restorePermitStatusAction,
  setPermitStatusAction,
} from "@/app/(app)/genehmigungen/actions";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { callAction } from "@/lib/call-action";
import { permitStatusKey } from "@/lib/permit-status";
import { cn } from "@/lib/utils";
import { CopyDatesButton } from "./copy-dates-button";
import { usePermitErrorText } from "./use-permit-error";

export function PermitStatusFlow({
  permitId,
  status,
  category,
  canWrite,
  today,
  datesChangedAt,
  eventId,
  copyText,
  authorityEmail,
  authorityName,
  dates,
}: {
  permitId: string;
  status: PermitStatus;
  category: PermitCategory;
  canWrite: boolean;
  today: string;
  datesChangedAt: string | null;
  eventId?: string | null;
  copyText?: string;
  authorityEmail?: string | null;
  authorityName?: string | null;
  dates: {
    appliedAt: string | null;
    expectedDecisionOn: string | null;
    grantedAt: string | null;
    validFrom: string | null;
    validUntil: string | null;
    referenceNo: string | null;
  };
}) {
  const t = useTranslations("permitDrawer");
  const tStatus = useTranslations("permitStatus");
  const { showToast } = useShell();
  const errorText = usePermitErrorText();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [detailStep, setDetailStep] = useState<"applied" | "granted" | null>(null);
  const [appliedAt, setAppliedAt] = useState(dates.appliedAt ?? today);
  const [expectedDecisionOn, setExpectedDecisionOn] = useState(dates.expectedDecisionOn ?? "");
  const [grantedAt, setGrantedAt] = useState(dates.grantedAt ?? today);
  const [validFrom, setValidFrom] = useState(dates.validFrom ?? "");
  const [validUntil, setValidUntil] = useState(dates.validUntil ?? "");
  const [referenceNo, setReferenceNo] = useState(dates.referenceNo ?? "");
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const { primary, secondary, menu } = splitPermitTransitions(status);
  const currentIdx = PERMIT_FLOW_STEPS.indexOf(status as (typeof PERMIT_FLOW_STEPS)[number]);
  const allowedTargets = new Set<PermitStatus>([
    ...(primary ? [primary] : []),
    ...secondary,
    ...menu,
  ]);
  // Targets outside the 3 steps (e.g. "Nicht nötig") stay as quiet buttons below the steps.
  const isFlowStep = (s: PermitStatus) => (PERMIT_FLOW_STEPS as readonly string[]).includes(s);
  const offFlow = menu.filter((s) => !isFlowStep(s));

  function runTransition(
    to: PermitStatus,
    stepDetails?: {
      appliedAt?: string | null;
      expectedDecisionOn?: string | null;
      grantedAt?: string | null;
      validFrom?: string | null;
      validUntil?: string | null;
      referenceNo?: string | null;
    },
  ) {
    setErrorCode(null);
    startTransition(async () => {
      const res = await callAction(() => setPermitStatusAction(permitId, to, stepDetails, eventId));
      if (!res.ok) {
        setErrorCode(errorText(res));
        return;
      }
      setDetailStep(null);
      router.refresh();
      if (res.data.changed) {
        const label = tStatus(permitStatusKey(to, category));
        showToast({
          message: t("statusChanged", { status: label }),
          key: `permit:${permitId}`,
          actionLabel: t("undo"),
          onAction: async () => {
            const undone = await callAction(() => restorePermitStatusAction(permitId, to, eventId));
            // Somebody changed the permit since: nothing is written back (AU11).
            if (!undone.ok) showToast({ message: t("undoConflict"), tone: "error" });
            router.refresh();
          },
        });
      }
    });
  }

  function handleStepClick(to: PermitStatus) {
    if (to === "applied") {
      runTransition("applied", { appliedAt: dates.appliedAt ?? today });
      return;
    }
    if (to === "granted") {
      runTransition("granted", { grantedAt: dates.grantedAt ?? today });
      return;
    }
    runTransition(to);
  }

  function openStepDetails(to: "applied" | "granted") {
    setDetailStep((prev) => (prev === to ? null : to));
    setErrorCode(null);
  }

  function handleMarkNotified() {
    startTransition(async () => {
      const res = await callAction(() => markPermitDatesNotifiedAction(permitId, eventId));
      if (!res.ok) {
        showToast({ message: t("errorGeneric"), tone: "error" });
        return;
      }
      router.refresh();
      showToast({ message: t("datesNotifiedToast"), key: `permit-notified:${permitId}` });
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {datesChangedAt && (
        <div className="flex flex-col gap-2.5 rounded-md border border-warn-border bg-warn-soft px-3 py-2.5 text-small">
          <div className="flex items-start gap-2 text-warn-soft-foreground">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div>
              <p className="m-0 font-semibold">{t("datesChangedTitle")}</p>
              <p className="m-0 text-tiny opacity-90">{t("datesChangedHint")}</p>
            </div>
          </div>
          {(canWrite || copyText || authorityEmail) && (
            <div className="flex flex-wrap items-center gap-2">
              {canWrite && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={handleMarkNotified}
                  className="gap-1.5 bg-card"
                >
                  <CheckCircle2 className="size-3.5" aria-hidden />
                  {t("markDatesNotified")}
                </Button>
              )}
              {copyText && <CopyDatesButton text={copyText} />}
              {authorityEmail && (
                <a
                  href={`mailto:${authorityEmail}`}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 font-medium text-foreground text-tiny hover:bg-card/80 hover:underline"
                >
                  <Mail className="size-3.5" aria-hidden />
                  {t("emailAuthority", { name: authorityName ?? authorityEmail })}
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {/* The 3 steps double as the status switch: click a step to move there (forward or back). */}
      <ol className="m-0 grid list-none grid-cols-3 gap-1.5 p-0">
        {PERMIT_FLOW_STEPS.map((step, idx) => {
          const done = currentIdx >= 0 && idx < currentIdx;
          const active = status === step;
          const label = tStatus(permitStatusKey(step, category));
          const tile = cn(
            "flex w-full items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-center font-medium text-tiny",
            active && "border-primary bg-accent-soft text-accent-soft-foreground",
            done && "border-ok-border bg-ok-soft text-ok-soft-foreground",
            !active && !done && "border-border-subtle bg-surface-2 text-muted-foreground",
          );
          const content = (
            <>
              {done && <Check className="size-3 shrink-0" aria-hidden />}
              <span>{label}</span>
            </>
          );
          return (
            <li key={step} aria-current={active ? "step" : undefined}>
              {canWrite && allowedTargets.has(step) ? (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => handleStepClick(step)}
                  title={t(`action.${permitStatusKey(step, category)}`)}
                  className={cn(
                    tile,
                    "cursor-pointer transition-colors hover:border-primary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-wait disabled:opacity-60",
                  )}
                >
                  {content}
                </button>
              ) : (
                <div className={tile}>{content}</div>
              )}
            </li>
          );
        })}
      </ol>

      {canWrite && (primary === "applied" || primary === "granted" || offFlow.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {(primary === "applied" || primary === "granted") && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => openStepDetails(primary)}
            >
              {t("withDetailsFor", { step: tStatus(permitStatusKey(primary, category)) })}
            </Button>
          )}
          {offFlow.map((step) => (
            <Button
              key={step}
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => runTransition(step)}
              className="text-muted-foreground"
            >
              {status === "not_required" && step === "open"
                ? t("action.reopenRequired")
                : t(`action.${permitStatusKey(step, category)}`)}
            </Button>
          ))}
        </div>
      )}

      {/* Optional inline details when moving to applied / granted */}
      {detailStep === "applied" && (
        <form
          data-editing="true"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setDetailStep(null);
            }
          }}
          onSubmit={(e) => {
            e.preventDefault();
            runTransition("applied", {
              appliedAt: appliedAt || today,
              expectedDecisionOn: expectedDecisionOn || null,
            });
          }}
          className="flex flex-col gap-3 rounded-md border bg-surface-2 p-3"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label htmlFor="pf-applied-at" className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("fields.appliedAt")}</span>
              <Input
                id="pf-applied-at"
                type="date"
                value={appliedAt}
                onChange={(e) => setAppliedAt(e.target.value)}
                required
              />
            </label>
            <label htmlFor="pf-expected" className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">
                {t("fields.expectedDecisionOn")}
              </span>
              <Input
                id="pf-expected"
                type="date"
                value={expectedDecisionOn}
                onChange={(e) => setExpectedDecisionOn(e.target.value)}
              />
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
              disabled={pending}
              onClick={() => setDetailStep(null)}
            >
              {t("cancel")}
            </Button>
          </div>
        </form>
      )}

      {detailStep === "granted" && (
        <form
          data-editing="true"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setDetailStep(null);
            }
          }}
          onSubmit={(e) => {
            e.preventDefault();
            runTransition("granted", {
              grantedAt: grantedAt || today,
              validFrom: validFrom || null,
              validUntil: validUntil || null,
              referenceNo: referenceNo || null,
            });
          }}
          className="flex flex-col gap-3 rounded-md border bg-surface-2 p-3"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label htmlFor="pf-granted-at" className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("fields.grantedAt")}</span>
              <Input
                id="pf-granted-at"
                type="date"
                value={grantedAt}
                onChange={(e) => setGrantedAt(e.target.value)}
              />
            </label>
            <label htmlFor="pf-ref-no" className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("fields.referenceNo")}</span>
              <Input
                id="pf-ref-no"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder={t("fields.referenceNoPlaceholder")}
              />
            </label>
            <label htmlFor="pf-valid-from" className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("fields.validFrom")}</span>
              <Input
                id="pf-valid-from"
                type="date"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </label>
            <label htmlFor="pf-valid-until" className="flex flex-col gap-1 text-tiny">
              <span className="font-medium text-foreground-2">{t("fields.validUntil")}</span>
              <Input
                id="pf-valid-until"
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
              />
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
              disabled={pending}
              onClick={() => setDetailStep(null)}
            >
              {t("cancel")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
