import "server-only";
import { randomUUID } from "node:crypto";
import {
  type Action,
  allowedDocumentExts,
  can,
  DOCUMENT_MAX_BYTES,
  type DocumentFileType,
  documentFormatsFor,
  extensionsForMime,
  type Resource,
  safeFileName,
  sniffDocumentType,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { document, documentKind, event, task } from "@marktwerk/db/schema";
import { type AnyColumn, and, eq, exists, isNull, type SQL, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import { type Actor, visibleEvents } from "../actor";
import { db } from "../db";
import { getStorage, sha256Hex, storageKeyFor } from "../storage";
import { visibleTasks } from "../task-scope";
import { audit } from "./audit";

export const DOCUMENT_KINDS = documentKind.enumValues;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/**
 * The records a document can hang on (columns of `document`) and the permission that governs them.
 * Writing needs the write grant of the record's module, reading its read grant; a document on several
 * records needs the grant for every one of them. Other modules just pick their link column.
 */
export const DOCUMENT_LINKS = {
  payableId: { resource: "finance", read: "read", write: "write" },
  installmentId: { resource: "finance", read: "read", write: "write" },
  expenseId: { resource: "finance", read: "read", write: "write" },
  permitId: { resource: "permit", read: "read", write: "write" },
  eventId: { resource: "event", read: "read", write: "write" },
  venueId: { resource: "venue", read: "read", write: "write" },
  locationAgreementId: { resource: "venue", read: "read", write: "write" },
  vehicleId: { resource: "company", read: "read", write: "write" },
  vehicleIssueId: { resource: "company", read: "read", write: "write" },
  obligationCompletionId: { resource: "company", read: "read", write: "write" },
  taskId: { resource: "task", read: "read", write: "write" },
  employmentContractId: { resource: "team", read: "read", write: "manage" },
  payrollPeriodId: { resource: "team", read: "read", write: "manage" },
} as const satisfies Record<string, { resource: Resource; read: string; write: string }>;

export type DocumentLinkKey = keyof typeof DOCUMENT_LINKS;
export const DOCUMENT_LINK_KEYS = Object.keys(DOCUMENT_LINKS) as DocumentLinkKey[];
export type DocumentLink = Partial<Record<DocumentLinkKey, string>>;

export type DocumentError =
  | "not_found"
  | "no_link"
  | "invalid_link"
  | "link_not_found"
  | "empty_file"
  | "too_large"
  | "unsupported_type"
  | "invalid_kind"
  | "duplicate"
  | "empty_name"
  | "too_long";

export class DocumentInputError extends Error {
  /** `existing`: on `duplicate`, the name of the file that already hangs on the record. */
  constructor(
    readonly code: DocumentError,
    readonly existing?: string,
  ) {
    super(code);
  }
}

/** Keeps only the known link columns with a valid id; throws when there is none or one is malformed. */
export function parseDocumentLink(link: Record<string, unknown>): DocumentLink {
  const clean: DocumentLink = {};
  for (const key of DOCUMENT_LINK_KEYS) {
    const value = link[key];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || !isUuid(value)) throw new DocumentInputError("invalid_link");
    clean[key] = value;
  }
  if (Object.keys(clean).length === 0) throw new DocumentInputError("no_link");
  return clean;
}

/**
 * Row scope of one document link: whether the actor can see the record it points at. Field users only reach the
 * events they work at and the tasks of those events (plus event-less tasks assigned to them), the same
 * `visibleEvents` / `visibleTasks` rule as every list (decision 2026-10-21). Office roles have no row scope beyond
 * their grants (null). `id` is the record id, or the `document` column when used inside a query.
 * Fail closed: a link kind a field user could read but that has no scope here yet is not visible.
 */
export function documentLinkScope(
  actor: Actor,
  key: DocumentLinkKey,
  id: string | AnyColumn,
): SQL | null {
  if (actor.role !== "field") return null;
  switch (key) {
    case "eventId":
      return exists(
        db
          .select({ one: event.id })
          .from(event)
          .where(and(eq(event.id, id), visibleEvents(actor))),
      );
    case "taskId":
      return exists(
        db
          .select({ one: task.id })
          .from(task)
          .where(and(eq(task.id, id), visibleTasks(actor))),
      );
    default:
      return sql`false`;
  }
}

/** Role grant for every linked record, then (field users) the row scope of every link. */
async function mayAccess(
  actor: Actor,
  link: DocumentLink,
  mode: "read" | "write",
): Promise<boolean> {
  const keys = Object.keys(link) as DocumentLinkKey[];
  const granted = keys.every((key) => {
    const rule = DOCUMENT_LINKS[key];
    return can(actor.role, rule.resource as Resource, rule[mode] as Action<Resource>);
  });
  if (!granted) return false;
  const scopes = keys.flatMap((key) => {
    const scope = documentLinkScope(actor, key, link[key] as string);
    return scope ? [scope] : [];
  });
  if (scopes.length === 0) return true;
  const { rows } = await db.execute<{ ok: boolean }>(sql`select ${and(...scopes)} as ok`);
  return rows[0]?.ok === true;
}

/** The receipt kinds that count as "has a receipt" for payments (Beleg fehlt). */
export const RECEIPT_KINDS = [
  "receipt",
  "invoice",
  "e_invoice_xml",
] as const satisfies readonly DocumentKind[];

const defaultKind = (link: DocumentLink): DocumentKind =>
  link.installmentId || link.expenseId ? "receipt" : link.payableId ? "invoice" : "other";

type DocumentRow = typeof document.$inferSelect;

function linkOf(row: DocumentRow): DocumentLink {
  const link: DocumentLink = {};
  for (const key of DOCUMENT_LINK_KEYS) {
    const value = row[key];
    if (value) link[key] = value;
  }
  return link;
}

/** Documents on the same records as `link` (every link column of it equal); for the duplicate checks. */
function sameLinkAs(link: DocumentLink): SQL[] {
  return Object.entries(link).map(([key, value]) =>
    eq(document[key as DocumentLinkKey], value as string),
  );
}

const isForeignKeyViolation = (error: unknown) => {
  const code = (error as { code?: string; cause?: { code?: string } }) ?? {};
  return code.code === "23503" || code.cause?.code === "23503";
};

export type UploadInput = {
  fileName: string;
  bytes: Uint8Array;
  link: Record<string, unknown>;
  kind?: string | null;
  caption?: string | null;
};

/**
 * Stores a file and creates its `document` row. The bytes are checked (size; content by `sniffDocumentType`,
 * allowed per link by `documentFormatsFor`: PDF, JPEG, PNG, HEIC everywhere, office files on events, permits,
 * Orte, location agreements and tasks; XML only as `e_invoice_xml`), hashed and written to the storage driver
 * as they are; they never change afterwards. Audited as `document.upload`. Needs the write grant of every
 * linked record.
 */
export async function createDocument(
  actor: Actor,
  input: UploadInput,
): Promise<{ id: string; fileName: string; kind: DocumentKind; mime: string }> {
  const link = parseDocumentLink(input.link);
  if (!(await mayAccess(actor, link, "write"))) forbidden();
  if (input.bytes.length === 0) throw new DocumentInputError("empty_file");
  if (input.bytes.length > DOCUMENT_MAX_BYTES) throw new DocumentInputError("too_large");
  const type: DocumentFileType | null = sniffDocumentType(input.bytes, input.fileName);
  if (!type || !allowedDocumentExts(documentFormatsFor(Object.keys(link))).includes(type.ext))
    throw new DocumentInputError("unsupported_type");
  const kind = (input.kind ?? "").trim() === "" ? defaultKind(link) : (input.kind as string);
  if (!(DOCUMENT_KINDS as readonly string[]).includes(kind))
    throw new DocumentInputError("invalid_kind");
  // Only an e-invoice may be XML, and an e-invoice can't be a photo.
  if (type.ext === "xml" && kind !== "e_invoice_xml")
    throw new DocumentInputError("unsupported_type");
  const caption = (input.caption ?? "").trim() === "" ? null : (input.caption as string).trim();
  if (caption !== null && caption.length > 500) throw new DocumentInputError("too_long");

  const fileName = safeFileName(input.fileName, `beleg.${type.ext}`);
  const sha256 = sha256Hex(input.bytes);
  const id = randomUUID();
  const storageKey = storageKeyFor(sha256, id, type.ext);

  // Same file on the same record twice (double tap, retry): refuse instead of storing a copy.
  const [duplicate] = await db
    .select({ id: document.id, fileName: document.fileName })
    .from(document)
    .where(and(eq(document.sha256, sha256), isNull(document.archivedAt), ...sameLinkAs(link)));
  if (duplicate) throw new DocumentInputError("duplicate", duplicate.fileName);

  await getStorage().put(storageKey, input.bytes);
  try {
    await db.transaction(async (tx) => {
      await tx.insert(document).values({
        id,
        kind: kind as DocumentKind,
        fileName,
        mimeType: type.mime,
        sizeBytes: input.bytes.length,
        sha256,
        storageKey,
        caption,
        uploadedByStaffMemberId: actor.staffMemberId,
        ...link,
      });
      await audit(tx, actor.id, [
        {
          action: "document.upload",
          entityType: "document",
          entityId: id,
          diff: { fileName, kind, mime: type.mime, sizeBytes: input.bytes.length, sha256, link },
        },
      ]);
    });
  } catch (error) {
    // The stored file stays behind unreferenced; keys carry the document id, so it is never reused.
    if (isForeignKeyViolation(error)) throw new DocumentInputError("link_not_found");
    throw error;
  }
  return { id, fileName, kind: kind as DocumentKind, mime: type.mime };
}

/** A document the actor may read, with its bytes. Archived documents count as not found. */
export async function readDocument(
  actor: Actor,
  id: string,
): Promise<{ row: DocumentRow; bytes: Uint8Array }> {
  if (!isUuid(id)) throw new DocumentInputError("not_found");
  const [row] = await db
    .select()
    .from(document)
    .where(and(eq(document.id, id), isNull(document.archivedAt)));
  if (!row) throw new DocumentInputError("not_found");
  if (!(await mayAccess(actor, linkOf(row), "read"))) forbidden();
  return { row, bytes: await getStorage().get(row.storageKey) };
}

/**
 * Takes a document off the lists (soft delete: the file and the row stay, with who and why). Audited as
 * `document.archive`; `restoreDocument` is the undo.
 */
export async function archiveDocument(
  actor: Actor,
  id: string,
  reason?: string | null,
): Promise<{ fileName: string }> {
  if (!isUuid(id)) throw new DocumentInputError("not_found");
  const why = (reason ?? "").trim() === "" ? null : (reason as string).trim();
  if (why !== null && why.length > 500) throw new DocumentInputError("too_long");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(document)
      .where(and(eq(document.id, id), isNull(document.archivedAt)))
      .for("update");
    if (!row) throw new DocumentInputError("not_found");
    if (!(await mayAccess(actor, linkOf(row), "write"))) forbidden();
    await tx
      .update(document)
      .set({
        archivedAt: new Date(),
        archivedByStaffMemberId: actor.staffMemberId,
        archiveReason: why,
      })
      .where(eq(document.id, id));
    await audit(tx, actor.id, [
      {
        action: "document.archive",
        entityType: "document",
        entityId: id,
        diff: { fileName: row.fileName, sha256: row.sha256, reason: why },
      },
    ]);
    return { fileName: row.fileName };
  });
}

export type DocumentUpdate = { fileName?: string; caption?: string | null; kind?: string };

/**
 * The extensions a document's name may end in: those of its content (`mimeType`, as sniffed on upload; the
 * first is added when the name has none of them), else, for a type not sniffed here, whatever the current
 * name ends in.
 */
function extensionsOf(row: DocumentRow): string[] {
  const known = extensionsForMime(row.mimeType);
  if (known) return known;
  const current = /\.([a-z0-9]{1,5})$/i.exec(row.fileName)?.[1];
  return current ? [current.toLowerCase()] : [];
}

/**
 * Renames a document, sets its description or changes its kind (the bytes never change). The file extension
 * stays what the content is (`extensionsOf`), so a PDF renamed "Vertrag" or "Vertrag.v2" becomes
 * "Vertrag.pdf" or "Vertrag.v2.pdf". Audited as `document.update` with the
 * changed fields; nothing changed writes nothing. An e-invoice (XML) keeps its kind.
 */
export async function updateDocument(
  actor: Actor,
  id: string,
  input: DocumentUpdate,
): Promise<{ fileName: string }> {
  if (!isUuid(id)) throw new DocumentInputError("not_found");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(document)
      .where(and(eq(document.id, id), isNull(document.archivedAt)))
      .for("update");
    if (!row) throw new DocumentInputError("not_found");
    if (!(await mayAccess(actor, linkOf(row), "write"))) forbidden();

    const next: Partial<Pick<DocumentRow, "fileName" | "caption" | "kind">> = {};
    if (input.fileName !== undefined) {
      const [ext, ...aliases] = extensionsOf(row);
      const typed = safeFileName(input.fileName, "");
      if (typed === "") throw new DocumentInputError("empty_name");
      const fileName =
        ext && ![ext, ...aliases].some((e) => typed.toLowerCase().endsWith(`.${e}`))
          ? `${typed.slice(0, 150 - ext.length - 1)}.${ext}`
          : typed;
      if (fileName !== row.fileName) next.fileName = fileName;
    }
    if (input.caption !== undefined) {
      const caption = (input.caption ?? "").trim() === "" ? null : (input.caption as string).trim();
      if (caption !== null && caption.length > 500) throw new DocumentInputError("too_long");
      if (caption !== row.caption) next.caption = caption;
    }
    if (input.kind !== undefined && input.kind !== row.kind) {
      if (!(DOCUMENT_KINDS as readonly string[]).includes(input.kind))
        throw new DocumentInputError("invalid_kind");
      // `application/xml` only: Word/Excel MIME types contain "openxml" but are no e-invoice.
      if (row.mimeType === "application/xml" || input.kind === "e_invoice_xml")
        throw new DocumentInputError("invalid_kind");
      next.kind = input.kind as DocumentKind;
    }
    if (Object.keys(next).length === 0) return { fileName: row.fileName };

    await tx.update(document).set(next).where(eq(document.id, id));
    const changes = Object.fromEntries(
      Object.entries(next).map(([key, to]) => [key, { from: row[key as keyof typeof next], to }]),
    );
    await audit(tx, actor.id, [
      { action: "document.update", entityType: "document", entityId: id, diff: { changes } },
    ]);
    return { fileName: next.fileName ?? row.fileName };
  });
}

/**
 * Undo of `archiveDocument`. Refused as `duplicate` (with the live file's name) when the same file hangs on the
 * same record again in the meantime (removed, uploaded anew, then restored), like `createDocument`.
 */
export async function restoreDocument(actor: Actor, id: string): Promise<{ fileName: string }> {
  if (!isUuid(id)) throw new DocumentInputError("not_found");
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(document).where(eq(document.id, id)).for("update");
    if (!row?.archivedAt) throw new DocumentInputError("not_found");
    const link = linkOf(row);
    if (!(await mayAccess(actor, link, "write"))) forbidden();
    const [duplicate] = await tx
      .select({ fileName: document.fileName })
      .from(document)
      .where(
        and(eq(document.sha256, row.sha256), isNull(document.archivedAt), ...sameLinkAs(link)),
      );
    if (duplicate) throw new DocumentInputError("duplicate", duplicate.fileName);
    await tx
      .update(document)
      .set({ archivedAt: null, archivedByStaffMemberId: null, archiveReason: null })
      .where(eq(document.id, id));
    await audit(tx, actor.id, [
      {
        action: "document.restore",
        entityType: "document",
        entityId: id,
        diff: { fileName: row.fileName },
      },
    ]);
    return { fileName: row.fileName };
  });
}
