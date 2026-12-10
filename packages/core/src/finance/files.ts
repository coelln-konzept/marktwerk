/**
 * Uploaded documents (receipts, invoices, permits, photos, office files). Pure checks on the bytes: the server
 * never trusts the file name or the declared type alone, it looks at the content (magic numbers, ZIP entries).
 * Files are stored as they came (no re-encoding), so a HEIC photo stays a HEIC photo.
 */

/** Largest accepted upload (a phone photo is 2–8 MB). */
export const DOCUMENT_MAX_BYTES = 15 * 1024 * 1024;

/** Every type the server recognises, by its canonical extension, with the MIME type it is stored and served as. */
export const DOCUMENT_TYPES = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  xml: "application/xml",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  zip: "application/zip",
  csv: "text/csv",
  txt: "text/plain",
  eml: "message/rfc822",
} as const;

export type DocumentExt = keyof typeof DOCUMENT_TYPES;

export type DocumentFileType = {
  [E in DocumentExt]: { mime: (typeof DOCUMENT_TYPES)[E]; ext: E };
}[DocumentExt];

/**
 * The extensions a file of this stored MIME type may end in (the first is the one added on rename); null for a
 * type not recognised here.
 */
export function extensionsForMime(mime: string): string[] | null {
  if (mime === "image/jpeg") return ["jpg", "jpeg"];
  if (mime === "image/heic") return ["heic", "heif"];
  const ext = (Object.keys(DOCUMENT_TYPES) as DocumentExt[]).find(
    (e) => DOCUMENT_TYPES[e] === mime,
  );
  return ext ? [ext] : null;
}

/**
 * Which formats a record takes (decision 2026-12-01). `strict`: PDF and photos (XML only as an e-invoice, which
 * the service checks), for finance (receipts, payables, e-invoices) and every record not listed below. `office`:
 * events, permits, Orte, location agreements and tasks also take Word, Excel, OpenDocument, legacy .doc/.xls,
 * CSV, TXT, e-mails (.eml) and ZIP. Those are always served as a download (`isInlineType`).
 */
export type DocumentFormats = "strict" | "office";

/** The document link columns whose records take office files. */
export const OFFICE_DOCUMENT_LINKS = [
  "eventId",
  "permitId",
  "venueId",
  "locationAgreementId",
  "taskId",
] as const;

const STRICT_EXTS: readonly DocumentExt[] = ["pdf", "jpg", "png", "heic", "xml"];
const OFFICE_ONLY_EXTS: readonly DocumentExt[] = [
  "docx",
  "xlsx",
  "odt",
  "ods",
  "doc",
  "xls",
  "zip",
  "csv",
  "txt",
  "eml",
];

/**
 * The formats for a document on these link columns: `office` only when every link is an office link, so a file
 * that also hangs on a payment (or a vehicle, a contract …) stays strict.
 */
export function documentFormatsFor(linkKeys: readonly string[]): DocumentFormats {
  return linkKeys.length > 0 &&
    linkKeys.every((key) => (OFFICE_DOCUMENT_LINKS as readonly string[]).includes(key))
    ? "office"
    : "strict";
}

/** The (canonical) extensions of the types a record with these formats takes. */
export function allowedDocumentExts(formats: DocumentFormats): readonly DocumentExt[] {
  return formats === "office" ? [...STRICT_EXTS, ...OFFICE_ONLY_EXTS] : STRICT_EXTS;
}

/** Types shown in the file picker (`accept`). XML is only for e-invoices (ZUGFeRD/XRechnung). */
export const DOCUMENT_ACCEPT =
  "application/pdf,image/jpeg,image/png,image/heic,image/heif,.heic,.xml";

/** The file picker's `accept` for records that take office files (extensions and MIME types). */
export const DOCUMENT_ACCEPT_OFFICE = [
  DOCUMENT_ACCEPT,
  ...OFFICE_ONLY_EXTS.map((ext) => `.${ext}`),
  ...OFFICE_ONLY_EXTS.map((ext) => DOCUMENT_TYPES[ext]),
].join(",");

/** `accept` for the file picker of a record with these link columns. */
export function documentAcceptFor(linkKeys: readonly string[]): string {
  return documentFormatsFor(linkKeys) === "office" ? DOCUMENT_ACCEPT_OFFICE : DOCUMENT_ACCEPT;
}

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/** HEIF brands that Apple/Android cameras write. */
const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

const u16 = (bytes: Uint8Array, at: number) => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u32 = (bytes: Uint8Array, at: number) => (u16(bytes, at) | (u16(bytes, at + 2) << 16)) >>> 0;

/** Lower-case extension of a file name ("Bericht.DOCX" → "docx"), "" when there is none. */
const extensionOf = (fileName: string) =>
  /\.([a-z0-9]{1,5})$/i.exec(fileName)?.[1]?.toLowerCase() ?? "";

const startsWith = (bytes: Uint8Array, magic: readonly number[]) =>
  magic.every((b, i) => bytes[i] === b);

const ZIP_LOCAL = [0x50, 0x4b, 0x03, 0x04];
const ZIP_EMPTY = [0x50, 0x4b, 0x05, 0x06];
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/**
 * The entry names of a ZIP file from its central directory (the end record sits in the last 64 KB), plus the
 * first local entry's name and, if stored uncompressed, the start of its content (ODF puts its `mimetype` there).
 * Null when the ZIP is not well-formed.
 */
function zipEntries(
  bytes: Uint8Array,
): { names: string[]; firstName: string; firstData: string } | null {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (u32(bytes, at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) return null;
  const count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) return null;
    const nameLength = u16(bytes, at + 28);
    names.push(ascii(bytes, at + 46, at + 46 + nameLength));
    at += 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  if (count === 0) return { names, firstName: "", firstData: "" };
  const nameLength = u16(bytes, 26);
  const dataAt = 30 + nameLength + u16(bytes, 28);
  const stored = u16(bytes, 8) === 0;
  return {
    names,
    firstName: ascii(bytes, 30, 30 + nameLength),
    firstData: stored ? ascii(bytes, dataAt, dataAt + Math.min(u32(bytes, 18), 100)) : "",
  };
}

/** Word, Excel, OpenDocument text/spreadsheet, else a plain ZIP, by the ZIP's entries. */
function sniffZip(bytes: Uint8Array): DocumentFileType | null {
  const zip = zipEntries(bytes);
  if (!zip) return null;
  if (zip.firstName === "mimetype") {
    if (zip.firstData === DOCUMENT_TYPES.odt) return { mime: DOCUMENT_TYPES.odt, ext: "odt" };
    if (zip.firstData === DOCUMENT_TYPES.ods) return { mime: DOCUMENT_TYPES.ods, ext: "ods" };
  }
  if (zip.names.includes("[Content_Types].xml")) {
    if (zip.names.some((n) => n.startsWith("word/")))
      return { mime: DOCUMENT_TYPES.docx, ext: "docx" };
    if (zip.names.some((n) => n.startsWith("xl/")))
      return { mime: DOCUMENT_TYPES.xlsx, ext: "xlsx" };
  }
  return { mime: DOCUMENT_TYPES.zip, ext: "zip" };
}

/** Whether `text` (ASCII) appears in the bytes as UTF-16LE, as OLE directory entries name their streams. */
function hasUtf16(bytes: Uint8Array, text: string): boolean {
  const first = text.charCodeAt(0);
  outer: for (let at = 0; at + text.length * 2 <= bytes.length; at++) {
    if (bytes[at] !== first || bytes[at + 1] !== 0) continue;
    for (let i = 1; i < text.length; i++)
      if (bytes[at + i * 2] !== text.charCodeAt(i) || bytes[at + i * 2 + 1] !== 0) continue outer;
    return true;
  }
  return false;
}

/**
 * Legacy Word/Excel (OLE compound file): only with a `WordDocument` resp. `Workbook`/`Book` stream, so an
 * installer (.msi), an Outlook .msg or PowerPoint renamed .doc is refused.
 */
function sniffOle(bytes: Uint8Array): DocumentFileType | null {
  if (hasUtf16(bytes, "WordDocument")) return { mime: DOCUMENT_TYPES.doc, ext: "doc" };
  if (hasUtf16(bytes, "Workbook") || hasUtf16(bytes, "Book"))
    return { mime: DOCUMENT_TYPES.xls, ext: "xls" };
  return null;
}

/** Starts of markup a browser would run or render; never accepted as text. */
const MARKUP_START =
  /^<(!doctype|html|head|body|script|style|svg|iframe|object|embed|meta|link|\?xml|xml)\b/i;

/** Header names that open a saved e-mail (RFC 5322). */
const MAIL_HEADER =
  /^(from|to|cc|subject|date|received|return-path|message-id|mime-version|delivered-to|reply-to|sender|x-[a-z0-9-]+):/i;

/**
 * The start of a text file, or null when it is no text: NUL or other control bytes (apart from tab, line breaks,
 * form feed and a final Ctrl-Z), or markup (HTML, SVG, XML) at the start. UTF-8 and single-byte encodings
 * (Latin-1 / Windows-1252, as Excel writes CSV) both pass; UTF-16 does not (it is full of NUL bytes).
 */
function textStart(bytes: Uint8Array): string | null {
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] as number;
    if (b === 0x7f) return null;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c) {
      if (b === 0x1a && i === bytes.length - 1) continue;
      return null;
    }
  }
  const head = bytes.subarray(0, 1024);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(head);
  } catch {
    // Not UTF-8 (or cut inside a character at 1 KB): Latin-1 reads any byte.
    text = new TextDecoder("latin1").decode(head);
  }
  // trimStart also drops a byte order mark (U+FEFF counts as white space).
  const start = text.trimStart();
  return MARKUP_START.test(start) ? null : start;
}

/**
 * Recognises a file by its content; null for anything else. Binary formats are told apart by their bytes alone:
 * PDF, JPEG, PNG, HEIC, XML, ZIP (Word .docx, Excel .xlsx and OpenDocument .odt/.ods by the ZIP's entries, any
 * other ZIP as ZIP) and legacy Word/Excel (.doc/.xls). Text has no magic number, so the file name's extension
 * picks among `.txt`, `.csv` and `.eml` (an `.eml` must start with a mail header); text under any other name
 * is refused. Which of these a record takes is `allowedDocumentExts`. The result's `mime` is what gets stored
 * and served, regardless of what the browser claimed.
 */
export function sniffDocumentType(bytes: Uint8Array, fileName = ""): DocumentFileType | null {
  if (bytes.length === 0) return null;
  if (bytes.length >= 12) {
    if (ascii(bytes, 0, 5) === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
      return { mime: "image/jpeg", ext: "jpg" };
    if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      return { mime: "image/png", ext: "png" };
    if (ascii(bytes, 4, 8) === "ftyp" && HEIC_BRANDS.has(ascii(bytes, 8, 12)))
      return { mime: "image/heic", ext: "heic" };
    // XML: optional UTF-8 BOM, optional whitespace, then "<?xml" or a root element.
    let at = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
    while (
      at < bytes.length &&
      (bytes[at] === 0x20 || bytes[at] === 0x0a || bytes[at] === 0x0d || bytes[at] === 0x09)
    )
      at++;
    if (ascii(bytes, at, at + 5) === "<?xml") return { mime: "application/xml", ext: "xml" };
  }
  if (startsWith(bytes, ZIP_LOCAL) || startsWith(bytes, ZIP_EMPTY)) return sniffZip(bytes);
  if (startsWith(bytes, OLE_MAGIC)) return sniffOle(bytes);
  const ext = extensionOf(fileName);
  if (ext !== "txt" && ext !== "csv" && ext !== "eml") return null;
  const text = textStart(bytes);
  if (text === null) return null;
  if (ext === "eml") return MAIL_HEADER.test(text) ? { mime: "message/rfc822", ext: "eml" } : null;
  return ext === "csv" ? { mime: "text/csv", ext: "csv" } : { mime: "text/plain", ext: "txt" };
}

/** Whether a browser can show the type inline; everything else is offered as a download. */
export function isInlineType(mime: string): boolean {
  return mime === "application/pdf" || mime === "image/jpeg" || mime === "image/png";
}

/** A file name safe for a Content-Disposition header and a zip entry: no paths, no control characters. */
export function safeFileName(name: string, fallback = "datei"): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const printable = [...base]
    .filter((c) => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127)
    .join("");
  const cleaned = printable
    .replace(/["<>:|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 150);
  return cleaned === "" || cleaned === "." || cleaned === ".." ? fallback : cleaned;
}

const TRANSLITERATION: Record<string, string> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  Ä: "Ae",
  Ö: "Oe",
  Ü: "Ue",
  ß: "ss",
};

/** "Müller & Söhne GmbH" → "Mueller-Soehne-GmbH": ASCII only, for file names in the tax advisor bundle. */
export function slugForFileName(text: string, maxLength = 40): string {
  return text
    .replace(/[äöüÄÖÜß]/g, (c) => TRANSLITERATION[c] ?? c)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
}

/**
 * `YYYY-MM-DD_Lieferant_Betrag_Veranstaltung.ext`: the name receipts get in the monthly bundle for the tax
 * advisor (research 07). Empty parts are left out.
 */
export function bundleFileName(input: {
  date: string;
  counterparty?: string | null;
  amountCents: number;
  event?: string | null;
  ext: string;
}): string {
  const amount = (input.amountCents / 100).toFixed(2);
  const parts = [
    input.date,
    slugForFileName(input.counterparty ?? ""),
    amount,
    slugForFileName(input.event ?? ""),
  ].filter((p) => p !== "");
  return `${parts.join("_")}.${input.ext}`;
}
