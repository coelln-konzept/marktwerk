"use client";

import { ROLES } from "@marktwerk/core";
import { Dices } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { createUserLogin, setUserPassword } from "@/app/(app)/einstellungen/actions";
import { FieldError, FormErrorSummary, useFieldErrors } from "@/components/company/field-errors";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DiscardBar, useBeforeUnload } from "@/components/ui/leave-guard";
import { SELECT_CLASS } from "@/components/ui/native-select";
import { Panel, PanelBody, PanelFooter } from "@/components/ui/panel";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";

const USERS_PATH = "/einstellungen/benutzer";

/** Password length rules of the server (`PASSWORD_LENGTH` in server/auth.ts), passed in by the page. */
export type PasswordRules = { min: number; max: number };

/** Server error code → the field it belongs to; anything else goes to the form footer. */
const FIELD_OF: Record<string, string> = {
  invalid_name: "name",
  invalid_email: "email",
  email_taken: "email",
  invalid_role: "role",
  staff_not_found: "staff",
  staff_taken: "staff",
  password_too_short: "password",
  password_too_long: "password",
};

/** Characters that are hard to mix up when read aloud or copied from paper (no 0/O, 1/l/I). */
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A random password of 16 characters from the browser's crypto source. */
function generatePassword(length = 16): string {
  const limit = 256 - (256 % ALPHABET.length);
  let out = "";
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      // Rejection sampling keeps every character equally likely.
      if (byte < limit && out.length < length) out += ALPHABET[byte % ALPHABET.length];
    }
  }
  return out;
}

function useErrorText(rules: PasswordRules) {
  const t = useTranslations("settings.users");
  const tErrors = useTranslations("errors");
  return (code: string) => {
    if (code === NETWORK_ERROR) return tErrors("network");
    if (code === "password_too_short") return t("errors.password_too_short", { min: rules.min });
    if (code === "password_too_long") return t("errors.password_too_long", { max: rules.max });
    return t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t("errors.generic");
  };
}

/** Same check as the server, answered at the field before sending. */
function passwordError(password: string, rules: PasswordRules): string | null {
  if (password.length < rules.min) return "password_too_short";
  if (password.length > rules.max) return "password_too_long";
  return null;
}

/**
 * The password field with "Erzeugen". Shown as plain text: the owner reads it out or writes it down for
 * the person (no e-mail yet), and a password-type field would make the browser offer to save it as the
 * owner's own password.
 */
function PasswordField({
  id,
  label,
  value,
  onChange,
  rules,
  error,
  invalid,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  rules: PasswordRules;
  error: string | undefined;
  invalid: (field: string, describedBy?: string) => Record<string, unknown>;
}) {
  const t = useTranslations("settings.users.form");
  const [generated, setGenerated] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="text"
          value={value}
          maxLength={rules.max}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="font-mono"
          onChange={(e) => {
            setGenerated(false);
            onChange(e.target.value);
          }}
          {...invalid("password", `${id}-hint`)}
        />
        <Button
          variant="outline"
          aria-label={t("generateLabel")}
          onClick={() => {
            onChange(generatePassword());
            setGenerated(true);
          }}
        >
          <Dices aria-hidden />
          {t("generate")}
        </Button>
      </div>
      <p id={`${id}-hint`} className="text-faint-foreground text-small" aria-live="polite">
        {generated ? t("generated") : t("passwordHint", { min: rules.min })}
      </p>
      <FieldError id={id} text={error} />
    </div>
  );
}

/** Footer of both forms: error summary, Abbrechen (asks inline when there are changes) and submit. */
function FormFooter({
  errors,
  dirty,
  pending,
  submitLabel,
}: {
  errors: Record<string, string>;
  dirty: boolean;
  pending: boolean;
  submitLabel: string;
}) {
  const t = useTranslations("settings.users.form");
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      {leaving && (
        <div className="px-4 pb-3">
          <DiscardBar
            message={t("unsaved")}
            discardLabel={t("discard")}
            keepLabel={t("keepEditing")}
            onDiscard={() => router.push(USERS_PATH as never)}
            onKeep={() => setLeaving(false)}
          />
        </div>
      )}
      <PanelFooter className="justify-between">
        <FormErrorSummary errors={errors} />
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => (dirty ? setLeaving(true) : router.push(USERS_PATH as never))}
          >
            {t("cancel")}
          </Button>
          <Button type="submit" variant="default" aria-busy={pending} disabled={pending}>
            {submitLabel}
          </Button>
        </div>
      </PanelFooter>
    </>
  );
}

export type StaffChoice = { id: string; displayName: string };

/**
 * "Neuer Benutzer": name, e-mail, role, optional linked person (only while Team is shown, like the
 * table; without a choice the server links the person with the same e-mail or adds a new one) and the
 * initial password. Afterwards back to the list with a toast; there is nothing to undo
 * (a login is never deleted, only deactivated).
 */
export function NewLoginForm({
  rules,
  staffOptions,
}: {
  rules: PasswordRules;
  /** People without a login of their own; null hides the field (Team module hidden). */
  staffOptions: StaffChoice[] | null;
}) {
  const t = useTranslations("settings.users");
  const tRoles = useTranslations("roles");
  const router = useRouter();
  const { showToast } = useShell();
  const errorText = useErrorText(rules);
  const [pending, startTransition] = useTransition();
  const uid = useId();
  const f = (key: string) => `${uid}-${key}`;
  const { errors, show, clear, invalid } = useFieldErrors(f);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string>("staff");
  const [staffId, setStaffId] = useState("");
  const [password, setPassword] = useState("");
  const dirty =
    name !== "" || email !== "" || role !== "staff" || staffId !== "" || password !== "";
  useBeforeUnload(dirty && !pending);

  const ORDER = ["name", "email", "role", "staff", "password"] as const;

  function submit() {
    clear();
    const found: Record<string, string> = {};
    if (name.trim() === "") found.name = errorText("invalid_name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) found.email = errorText("invalid_email");
    const pw = passwordError(password, rules);
    if (pw) found.password = errorText(pw);
    if (Object.keys(found).length > 0) return show(found, ORDER);

    startTransition(async () => {
      const result = await callAction(() =>
        createUserLogin({ name, email, role, password, staffMemberId: staffId || null }),
      );
      if (!result.ok) {
        show({ [FIELD_OF[result.error] ?? "form"]: errorText(result.error) }, ORDER);
        return;
      }
      showToast({ message: t("create.created", { name: result.data.name }) });
      router.push(USERS_PATH as never);
    });
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Panel>
        <PanelBody className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={f("name")}>{t("create.name")}</Label>
            <Input
              id={f("name")}
              value={name}
              maxLength={120}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
              {...invalid("name")}
            />
            <FieldError id={f("name")} text={errors.name} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={f("email")}>{t("create.email")}</Label>
            <Input
              id={f("email")}
              type="email"
              value={email}
              maxLength={254}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setEmail(e.target.value)}
              {...invalid("email")}
            />
            <FieldError id={f("email")} text={errors.email} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={f("role")}>{t("create.role")}</Label>
            <select
              id={f("role")}
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className={SELECT_CLASS}
              {...invalid("role", f("role-hint"))}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {tRoles(r)}
                </option>
              ))}
            </select>
            <p id={f("role-hint")} className="text-faint-foreground text-small" aria-live="polite">
              {t(`roleHints.${role as "staff"}`)}
            </p>
            <FieldError id={f("role")} text={errors.role} />
          </div>
          {staffOptions && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={f("staff")} optional>
                {t("create.staff")}
              </Label>
              <select
                id={f("staff")}
                value={staffId}
                onChange={(e) => setStaffId(e.target.value)}
                className={SELECT_CLASS}
                {...invalid("staff", f("staff-hint"))}
              >
                <option value="">{t("create.newStaff")}</option>
                {staffOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.displayName}
                  </option>
                ))}
              </select>
              <p id={f("staff-hint")} className="text-faint-foreground text-small">
                {t("create.staffHint")}
              </p>
              <FieldError id={f("staff")} text={errors.staff} />
            </div>
          )}
          <div className="sm:col-span-2">
            <PasswordField
              id={f("password")}
              label={t("form.password")}
              value={password}
              onChange={setPassword}
              rules={rules}
              error={errors.password}
              invalid={invalid}
            />
          </div>
        </PanelBody>
        <FormFooter
          errors={errors}
          dirty={dirty}
          pending={pending}
          submitLabel={t("create.submit")}
        />
      </Panel>
    </form>
  );
}

/** "Neues Passwort setzen" for one login. Not undoable (the old password is gone), so no undo toast. */
export function SetPasswordForm({
  userId,
  name,
  isMe,
  rules,
}: {
  userId: string;
  name: string;
  isMe: boolean;
  rules: PasswordRules;
}) {
  const t = useTranslations("settings.users");
  const router = useRouter();
  const { showToast } = useShell();
  const errorText = useErrorText(rules);
  const [pending, startTransition] = useTransition();
  const uid = useId();
  const f = (key: string) => `${uid}-${key}`;
  const { errors, show, clear, invalid } = useFieldErrors(f);
  const [password, setPassword] = useState("");
  useBeforeUnload(password !== "" && !pending);

  function submit() {
    clear();
    const pw = passwordError(password, rules);
    if (pw) return show({ password: errorText(pw) }, ["password"]);
    startTransition(async () => {
      const result = await callAction(() => setUserPassword(userId, password));
      if (!result.ok) {
        show({ [FIELD_OF[result.error] ?? "form"]: errorText(result.error) }, ["password"]);
        return;
      }
      showToast({ message: isMe ? t("password.savedSelf") : t("password.saved", { name }) });
      router.push(USERS_PATH as never);
    });
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Panel>
        <PanelBody className="max-w-xl">
          <PasswordField
            id={f("password")}
            label={t("form.newPassword")}
            value={password}
            onChange={setPassword}
            rules={rules}
            error={errors.password}
            invalid={invalid}
          />
        </PanelBody>
        <FormFooter
          errors={errors}
          dirty={password !== ""}
          pending={pending}
          submitLabel={t("password.submit")}
        />
      </Panel>
    </form>
  );
}
