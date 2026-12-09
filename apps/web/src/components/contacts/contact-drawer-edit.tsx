"use client";

import { Archive, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import {
  archiveContactAction,
  unarchiveContactAction,
  updateContactAction,
} from "@/app/(app)/kontakte/actions";
import { TEXTAREA_CLASS } from "@/components/event-detail/textarea-class";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DiscardBar, useBeforeUnload } from "@/components/ui/leave-guard";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
import type { ContactInput } from "@/server/services/contacts";

export type InlineContact = {
  id: string;
  kind: ContactInput["kind"];
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
  notes: string | null;
  updatedAt: string;
};

/**
 * Inline edit + archive inside the Contact Drawer: keeps the list and filters visible behind the
 * drawer instead of jumping to a separate `/kontakte/[id]/bearbeiten` page.
 */
export function ContactDrawerBody({
  contact,
  closeHref,
  canWrite,
  canArchive,
  readOnlyView,
}: {
  contact: InlineContact;
  closeHref: string;
  canWrite: boolean;
  canArchive: boolean;
  readOnlyView: React.ReactNode;
}) {
  const t = useTranslations("contacts");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const { showToast, showError } = useShell();
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();

  // The form state, filled from the stored contact; "Abbrechen"/"Verwerfen" put it back (no stale typing
  // when the form is opened again).
  const stored = {
    name: contact.name,
    contactPerson: contact.contactPerson ?? "",
    phone: contact.phone ?? "",
    email: contact.email ?? "",
    street: contact.street ?? "",
    postalCode: contact.postalCode ?? "",
    city: contact.city ?? "",
    notes: contact.notes ?? "",
  };
  type Values = typeof stored;
  const [values, setValues] = useState<Values>(stored);
  const [leaving, setLeaving] = useState(false);
  const set = (field: keyof Values) => (e: { target: { value: string } }) =>
    setValues((prev) => ({ ...prev, [field]: e.target.value }));
  const { name, contactPerson, phone, email, street, postalCode, city, notes } = values;

  // Unsaved changes (UX-002): the browser asks on close/reload, "Abbrechen" and Esc ask inline.
  const dirty =
    editing && (Object.keys(stored) as (keyof Values)[]).some((k) => values[k] !== stored[k]);
  useBeforeUnload(dirty && !pending);

  function startEditing() {
    setValues(stored);
    setLeaving(false);
    setEditing(true);
  }

  function stopEditing() {
    setValues(stored);
    setLeaving(false);
    setEditing(false);
  }

  function cancel() {
    if (dirty) setLeaving(true);
    else stopEditing();
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await callAction(() =>
        updateContactAction(
          contact.id,
          {
            kind: contact.kind,
            name: name.trim(),
            contactPerson: contactPerson.trim() || undefined,
            phone: phone.trim() || undefined,
            email: email.trim() || undefined,
            street: street.trim() || undefined,
            postalCode: postalCode.trim() || undefined,
            city: city.trim() || undefined,
            notes: notes.trim() || undefined,
          },
          contact.updatedAt,
        ),
      );
      if (!res.ok) {
        showError(res.error === NETWORK_ERROR ? tErrors("network") : t("toast.failed"));
        return;
      }
      setLeaving(false);
      setEditing(false);
      router.refresh();
      showToast({ message: t("toast.saved") });
    });
  }

  function archive() {
    startTransition(async () => {
      const result = await callAction(() => archiveContactAction(contact.id));
      if (!result.ok) {
        showError(result.error === NETWORK_ERROR ? tErrors("network") : t("toast.failed"));
        return;
      }
      router.replace(closeHref as never, { scroll: false });
      showToast({
        message: t("toast.archived", { name: result.data.name }),
        actionLabel: t("toast.undo"),
        onAction: async () => {
          const undone = await callAction(() => unarchiveContactAction(contact.id));
          if (undone.ok) {
            router.refresh();
            showToast({ message: t("toast.restored", { name: undone.data.name }) });
          } else {
            showError(undone.error === NETWORK_ERROR ? tErrors("network") : t("toast.failed"));
          }
        },
      });
    });
  }

  if (editing) {
    return (
      <form
        onSubmit={save}
        data-editing="true"
        className="flex flex-col gap-3"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            cancel();
          }
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${uid}-name`}>{t("form.name")}</Label>
          <Input id={`${uid}-name`} value={name} onChange={set("name")} required />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${uid}-person`} optional>
            {t("form.contactPerson")}
          </Label>
          <Input id={`${uid}-person`} value={contactPerson} onChange={set("contactPerson")} />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${uid}-phone`} optional>
              {t("form.phone")}
            </Label>
            <Input id={`${uid}-phone`} value={phone} onChange={set("phone")} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${uid}-email`} optional>
              {t("form.email")}
            </Label>
            <Input id={`${uid}-email`} type="email" value={email} onChange={set("email")} />
          </div>
        </div>
        {/* Street over PLZ + Stadt; PLZ keeps a fixed width so the two line up at every width. */}
        <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3">
          <div className="col-span-2 flex flex-col gap-1">
            <Label htmlFor={`${uid}-street`} optional>
              {t("form.street")}
            </Label>
            <Input id={`${uid}-street`} value={street} onChange={set("street")} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${uid}-plz`} optional>
              {t("form.postalCode")}
            </Label>
            <Input
              id={`${uid}-plz`}
              inputMode="numeric"
              className="tabular"
              value={postalCode}
              onChange={set("postalCode")}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${uid}-city`} optional>
              {t("form.city")}
            </Label>
            <Input id={`${uid}-city`} value={city} onChange={set("city")} />
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${uid}-notes`} optional>
            {t("form.notes")}
          </Label>
          <textarea
            id={`${uid}-notes`}
            rows={3}
            value={notes}
            onChange={set("notes")}
            className={TEXTAREA_CLASS}
          />
        </div>
        {leaving && (
          <DiscardBar
            message={t("form.unsaved")}
            discardLabel={t("form.discard")}
            keepLabel={t("form.keepEditing")}
            onDiscard={stopEditing}
            onKeep={() => setLeaving(false)}
          />
        )}
        <div className="flex items-center justify-end gap-2 border-border-subtle border-t pt-3">
          <Button type="button" variant="ghost" onClick={cancel} disabled={pending}>
            {t("form.cancel")}
          </Button>
          <Button type="submit" variant="default" disabled={pending}>
            {t("form.save")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <>
      {readOnlyView}
      {(canWrite || canArchive) && (
        <div className="flex flex-wrap items-center gap-2 border-border-subtle border-t pt-3">
          {canWrite && (
            <Button type="button" onClick={startEditing}>
              <Pencil aria-hidden className="size-4" />
              {t("edit")}
            </Button>
          )}
          {canArchive && (
            <Button type="button" disabled={pending} aria-busy={pending} onClick={archive}>
              <Archive aria-hidden className="size-4" />
              {t("archive")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
