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

  const [name, setName] = useState(contact.name);
  const [contactPerson, setContactPerson] = useState(contact.contactPerson ?? "");
  const [phone, setPhone] = useState(contact.phone ?? "");
  const [email, setEmail] = useState(contact.email ?? "");
  const [street, setStreet] = useState(contact.street ?? "");
  const [postalCode, setPostalCode] = useState(contact.postalCode ?? "");
  const [city, setCity] = useState(contact.city ?? "");
  const [notes, setNotes] = useState(contact.notes ?? "");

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
            setEditing(false);
          }
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${uid}-name`}>{t("form.name")}</Label>
          <Input
            id={`${uid}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${uid}-person`} optional>
            {t("form.contactPerson")}
          </Label>
          <Input
            id={`${uid}-person`}
            value={contactPerson}
            onChange={(e) => setContactPerson(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${uid}-phone`} optional>
              {t("form.phone")}
            </Label>
            <Input id={`${uid}-phone`} value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${uid}-email`} optional>
              {t("form.email")}
            </Label>
            <Input
              id={`${uid}-email`}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1 sm:col-span-3">
            <Label htmlFor={`${uid}-street`} optional>
              {t("form.street")}
            </Label>
            <Input
              id={`${uid}-street`}
              value={street}
              onChange={(e) => setStreet(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${uid}-plz`} optional>
              {t("form.postalCode")}
            </Label>
            <Input
              id={`${uid}-plz`}
              value={postalCode}
              onChange={(e) => setPostalCode(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <Label htmlFor={`${uid}-city`} optional>
              {t("form.city")}
            </Label>
            <Input id={`${uid}-city`} value={city} onChange={(e) => setCity(e.target.value)} />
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
            onChange={(e) => setNotes(e.target.value)}
            className={TEXTAREA_CLASS}
          />
        </div>
        <div className="flex items-center justify-end gap-2 border-border-subtle border-t pt-3">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setEditing(false)}
            disabled={pending}
          >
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
            <Button type="button" onClick={() => setEditing(true)}>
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
