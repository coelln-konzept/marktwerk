"use client";

import { DOCUMENT_ACCEPT, DOCUMENT_MAX_BYTES } from "@marktwerk/core";
import { Camera, FileText, Image as ImageIcon, Paperclip, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { documentErrorText } from "./error-text";
import type { UploadFailure } from "./upload";

/** "240 KB" / "1.2 MB" (client copy of `kb` in document-list.tsx, which is a server module). */
const size = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const sameFile = (a: File, b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/**
 * Files chosen inside a form whose record does not exist yet ("Erledigt" proofs, "Mangel melden" photos): they
 * are only kept here and sent with `uploadDocumentFiles` once the form saved the record. Choose files or (phones)
 * take a photo; each chosen file can be taken out again. Files over 15 MB are refused on the spot.
 */
export function PendingFilesField({
  label,
  hint,
  files,
  onChange,
  accept = DOCUMENT_ACCEPT,
  disabled = false,
  optional = true,
}: {
  label: string;
  hint?: string;
  files: File[];
  onChange: (files: File[]) => void;
  accept?: string;
  disabled?: boolean;
  optional?: boolean;
}) {
  const t = useTranslations("documents");
  const uid = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [refused, setRefused] = useState<string[]>([]);

  function add(picked: FileList | null) {
    const next = [...files];
    const tooLarge: string[] = [];
    for (const file of picked ?? []) {
      if (file.size > DOCUMENT_MAX_BYTES) tooLarge.push(file.name);
      else if (!next.some((f) => sameFile(f, file))) next.push(file);
    }
    setRefused(tooLarge);
    onChange(next);
    for (const input of [fileInput.current, cameraInput.current]) if (input) input.value = "";
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label id={`${uid}-label`} optional={optional}>
        {label}
      </Label>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={accept}
        aria-labelledby={`${uid}-label`}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => add(e.target.files)}
      />
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label={t("photo")}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => add(e.target.files)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={disabled}
          aria-describedby={hint ? `${uid}-hint` : undefined}
          onClick={() => fileInput.current?.click()}
        >
          <Paperclip aria-hidden />
          {t("pending.choose")}
        </Button>
        <Button
          disabled={disabled}
          onClick={() => cameraInput.current?.click()}
          className="hidden touch:inline-flex"
        >
          <Camera aria-hidden />
          {t("photo")}
        </Button>
      </div>
      {files.length > 0 && (
        <ul aria-label={t("pending.chosen")} className="m-0 flex list-none flex-col gap-1 p-0">
          {files.map((file, index) => {
            const Icon = file.type.startsWith("image/") ? ImageIcon : FileText;
            return (
              <li
                key={`${file.name}-${file.size}-${file.lastModified}`}
                className="flex min-w-0 items-center gap-2 text-small"
              >
                <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate" title={file.name}>
                  {file.name}
                </span>
                <span className="tabular shrink-0 text-muted-foreground text-tiny">
                  {size(file.size)}
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t("pending.remove", { name: file.name })}
                  title={t("pending.remove", { name: file.name })}
                  onClick={() => onChange(files.filter((_, i) => i !== index))}
                  className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45 touch:size-11"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {refused.length > 0 && (
        <p role="alert" className="m-0 text-small text-status-critical">
          {refused.map((name) => `${name}: ${documentErrorText(t, "too_large")}`).join(" ")}
        </p>
      )}
      {hint && (
        <p id={`${uid}-hint`} className="m-0 text-faint-foreground text-small">
          {hint}
        </p>
      )}
    </div>
  );
}

/** One line per file that `uploadDocumentFiles` could not store ("name: reason"). */
export function FailedUploads({ failures }: { failures: UploadFailure[] }) {
  const t = useTranslations("documents");
  if (failures.length === 0) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-status-critical-dot/30 bg-status-critical-bg/40 p-2.5 text-small"
    >
      <p className="m-0 font-medium text-status-critical">
        {t("failedTitle", { count: failures.length })}
      </p>
      <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">
        {failures.map((f) => (
          <li key={f.key} className="break-words">
            <span className="font-medium">{f.name}</span>:{" "}
            {documentErrorText(t, f.error, f.existing)}
          </li>
        ))}
      </ul>
    </div>
  );
}
