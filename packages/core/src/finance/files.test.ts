import { describe, expect, it } from "vitest";
import {
  allowedDocumentExts,
  bundleFileName,
  DOCUMENT_ACCEPT,
  DOCUMENT_TYPES,
  documentAcceptFor,
  documentFormatsFor,
  extensionsForMime,
  isInlineType,
  safeFileName,
  slugForFileName,
  sniffDocumentType,
} from "./files";

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(
    parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)),
  );

describe("sniffDocumentType", () => {
  it("recognises PDF, JPEG, PNG, HEIC and XML by their first bytes", () => {
    expect(sniffDocumentType(bytes("%PDF-1.7\n%âãÏÓ"))?.ext).toBe("pdf");
    expect(sniffDocumentType(bytes([0xff, 0xd8, 0xff, 0xe0], "padding-bytes"))?.mime).toBe(
      "image/jpeg",
    );
    expect(
      sniffDocumentType(bytes([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a], "IHDR....")),
    ).toMatchObject({
      mime: "image/png",
    });
    expect(sniffDocumentType(bytes([0, 0, 0, 0x18], "ftypheic", [0, 0, 0, 0]))?.mime).toBe(
      "image/heic",
    );
    expect(sniffDocumentType(bytes([0, 0, 0, 0x18], "ftypmif1", [0, 0, 0, 0]))?.ext).toBe("heic");
    expect(sniffDocumentType(bytes("\n  <?xml version='1.0'?><Invoice/>"))?.mime).toBe(
      "application/xml",
    );
  });

  it("rejects everything else, whatever the extension says", () => {
    expect(
      sniffDocumentType(bytes("MZ\u0090\u0000\u0003\u0000\u0000\u0000\u0004\u0000\u0000\u0000")),
    ).toBeNull();
    expect(sniffDocumentType(bytes("<html><script>alert(1)</script></html>"))).toBeNull();
    expect(sniffDocumentType(bytes("GIF89a\u0001\u0000\u0001\u0000\u0000\u0000\u0000"))).toBeNull();
    expect(sniffDocumentType(new Uint8Array(0))).toBeNull();
    expect(sniffDocumentType(bytes("%PDF"))).toBeNull();
  });
});

const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le32 = (n: number) => [...le16(n & 0xffff), ...le16((n >>> 16) & 0xffff)];

/** A minimal ZIP ("stored" entries, CRC left 0: the sniffer reads structure, not checksums). */
function zip(entries: [name: string, content: string][]): Uint8Array {
  const local: number[] = [];
  const central: number[] = [];
  for (const [name, content] of entries) {
    const offset = local.length;
    const n = [...name].map((c) => c.charCodeAt(0));
    const data = [...content].map((c) => c.charCodeAt(0));
    const common = [...le16(20), ...le16(0), ...le16(0), ...le16(0), ...le16(0), ...le32(0)];
    const sizes = [...le32(data.length), ...le32(data.length), ...le16(n.length), ...le16(0)];
    local.push(...le32(0x04034b50), ...common, ...sizes, ...n, ...data);
    central.push(
      ...le32(0x02014b50),
      ...le16(20),
      ...common,
      ...sizes,
      ...le16(0),
      ...le16(0),
      ...le16(0),
      ...le32(0),
      ...le32(offset),
      ...n,
    );
  }
  const end = [
    ...le32(0x06054b50),
    ...le16(0),
    ...le16(0),
    ...le16(entries.length),
    ...le16(entries.length),
    ...le32(central.length),
    ...le32(local.length),
    ...le16(0),
  ];
  return Uint8Array.from([...local, ...central, ...end]);
}

const utf16 = (text: string) => [...text].flatMap((c) => [c.charCodeAt(0), 0]);
/** An OLE compound file header followed by a directory entry name. */
const ole = (stream: string) =>
  bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], "padding".repeat(10), utf16(stream));

describe("sniffDocumentType: office formats", () => {
  const docx = zip([
    ["[Content_Types].xml", "<Types/>"],
    ["_rels/.rels", "<Relationships/>"],
    ["word/document.xml", "<w:document/>"],
  ]);
  const xlsx = zip([
    ["[Content_Types].xml", "<Types/>"],
    ["xl/workbook.xml", "<workbook/>"],
  ]);

  it("tells Word, Excel and OpenDocument apart by the ZIP's entries, whatever the name says", () => {
    expect(sniffDocumentType(docx, "Vertrag.docx")).toMatchObject({ ext: "docx" });
    expect(sniffDocumentType(docx, "Vertrag.zip")?.mime).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(sniffDocumentType(xlsx, "Liste.xlsx")?.ext).toBe("xlsx");
    const odt = zip([
      ["mimetype", "application/vnd.oasis.opendocument.text"],
      ["content.xml", "<office:document-content/>"],
    ]);
    expect(sniffDocumentType(odt, "a.odt")?.mime).toBe("application/vnd.oasis.opendocument.text");
    const ods = zip([
      ["mimetype", "application/vnd.oasis.opendocument.spreadsheet"],
      ["content.xml", "<x/>"],
    ]);
    expect(sniffDocumentType(ods, "a.ods")?.ext).toBe("ods");
  });

  it("takes any other well-formed ZIP as ZIP, and refuses a broken one", () => {
    expect(sniffDocumentType(zip([["Fotos/1.jpg", "xxxx"]]), "fotos.zip")?.ext).toBe("zip");
    expect(sniffDocumentType(zip([]), "leer.zip")?.ext).toBe("zip");
    // Content types without word/ or xl/ (PowerPoint) is no Word file: plain ZIP.
    expect(
      sniffDocumentType(
        zip([
          ["[Content_Types].xml", "<Types/>"],
          ["ppt/x.xml", "<p/>"],
        ]),
      )?.ext,
    ).toBe("zip");
    // A ZIP header with the end cut off.
    expect(sniffDocumentType(docx.subarray(0, docx.length - 30), "a.docx")).toBeNull();
  });

  it("takes legacy .doc and .xls only with a Word or Excel stream", () => {
    expect(sniffDocumentType(ole("WordDocument"), "alt.doc")?.mime).toBe("application/msword");
    expect(sniffDocumentType(ole("Workbook"), "alt.xls")?.ext).toBe("xls");
    expect(sniffDocumentType(ole("Book"), "alt.xls")?.ext).toBe("xls");
    // An installer or Outlook message (also OLE) renamed .doc.
    expect(sniffDocumentType(ole("SummaryInformation"), "setup.doc")).toBeNull();
  });

  it("takes text by its extension: .txt, .csv, .eml (with mail headers)", () => {
    expect(sniffDocumentType(bytes("Hallo"), "notiz.txt")).toEqual({
      mime: "text/plain",
      ext: "txt",
    });
    const csv = new TextEncoder().encode("Name;Länge\nMüller;300\n");
    expect(sniffDocumentType(csv, "standliste.CSV")?.mime).toBe("text/csv");
    // Windows-1252 (Excel's CSV): "Länge" with ä = 0xE4.
    expect(sniffDocumentType(bytes("L", [0xe4], "nge;1\r\n"), "a.csv")?.ext).toBe("csv");
    expect(sniffDocumentType(bytes([0xef, 0xbb, 0xbf], "a;b\n"), "bom.csv")?.ext).toBe("csv");
    const mail = "Received: by x\r\nFrom: Amt <a@b.de>\r\nSubject: Genehmigung\r\n\r\nText";
    expect(sniffDocumentType(bytes(mail), "Mail vom Amt.eml")?.mime).toBe("message/rfc822");
    expect(sniffDocumentType(bytes("Return-Path: <a@b.de>\r\n"), "a.eml")?.ext).toBe("eml");
  });

  it("refuses executables, markup and binary data dressed up as office or text files", () => {
    const exe = bytes("MZ", [0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff]);
    for (const name of ["x.docx", "x.xlsx", "x.txt", "x.csv", "x.zip", "x.doc", "x.eml"])
      expect(sniffDocumentType(exe, name)).toBeNull();
    expect(sniffDocumentType(bytes("<html><body>hi</body></html>"), "x.txt")).toBeNull();
    expect(sniffDocumentType(bytes("  <!DOCTYPE html><p>x"), "x.txt")).toBeNull();
    expect(sniffDocumentType(bytes("\n<script>alert(1)</script>"), "x.csv")).toBeNull();
    expect(sniffDocumentType(bytes("<svg onload=alert(1)>"), "x.txt")).toBeNull();
    expect(sniffDocumentType(bytes("<SCRIPT>x</SCRIPT>"), "x.eml")).toBeNull();
    // NUL bytes (UTF-16 or binary) are no text.
    expect(sniffDocumentType(bytes(utf16("Hallo")), "x.txt")).toBeNull();
    // Text without a mail header is no .eml; text with an unknown extension is refused.
    expect(sniffDocumentType(bytes("Hallo Welt"), "x.eml")).toBeNull();
    expect(sniffDocumentType(bytes("Hallo Welt"), "x.html")).toBeNull();
    expect(sniffDocumentType(bytes("Hallo Welt"), "x.js")).toBeNull();
    expect(sniffDocumentType(bytes("Hallo Welt"))).toBeNull();
    // "PK…" text is text, not a broken ZIP.
    expect(sniffDocumentType(bytes("PKW-Liste: 3"), "pkw.txt")?.ext).toBe("txt");
  });

  it("never lets an office type open inline", () => {
    for (const mime of Object.values(DOCUMENT_TYPES))
      expect(isInlineType(mime)).toBe(
        ["application/pdf", "image/jpeg", "image/png"].includes(mime),
      );
  });
});

describe("formats per link", () => {
  it("takes office files on events, permits, Orte, location agreements and tasks", () => {
    for (const key of ["eventId", "permitId", "venueId", "locationAgreementId", "taskId"]) {
      expect(documentFormatsFor([key])).toBe("office");
      expect(allowedDocumentExts(documentFormatsFor([key]))).toContain("docx");
    }
    expect(documentFormatsFor(["eventId", "taskId"])).toBe("office");
  });

  it("stays strict on finance and every other record, and when a finance link is among them", () => {
    for (const key of [
      "payableId",
      "installmentId",
      "expenseId",
      "vehicleId",
      "employmentContractId",
    ]) {
      expect(documentFormatsFor([key])).toBe("strict");
    }
    expect(documentFormatsFor(["eventId", "payableId"])).toBe("strict");
    expect(documentFormatsFor([])).toBe("strict");
    expect(allowedDocumentExts("strict")).toEqual(["pdf", "jpg", "png", "heic", "xml"]);
  });

  it("widens the file picker only for office records", () => {
    expect(documentAcceptFor(["installmentId"])).toBe(DOCUMENT_ACCEPT);
    const office = documentAcceptFor(["permitId"]);
    expect(office.startsWith(DOCUMENT_ACCEPT)).toBe(true);
    for (const ext of [".docx", ".xlsx", ".odt", ".ods", ".doc", ".xls", ".zip", ".csv", ".eml"])
      expect(office.split(",")).toContain(ext);
  });

  it("knows the extensions per stored type", () => {
    expect(extensionsForMime("image/jpeg")).toEqual(["jpg", "jpeg"]);
    expect(extensionsForMime(DOCUMENT_TYPES.docx)).toEqual(["docx"]);
    expect(extensionsForMime("text/csv")).toEqual(["csv"]);
    expect(extensionsForMime("application/x-unknown")).toBeNull();
  });
});

describe("file names", () => {
  it("strips paths and control characters", () => {
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName("C:\\Users\\x\\Beleg 1.pdf")).toBe("Beleg 1.pdf");
    expect(safeFileName('a"b<c>.pdf')).toBe("abc.pdf");
    expect(safeFileName("..")).toBe("datei");
    expect(safeFileName("")).toBe("datei");
  });

  it("makes ASCII slugs with umlaut transliteration", () => {
    expect(slugForFileName("Müller & Söhne GmbH")).toBe("Mueller-Soehne-GmbH");
    expect(slugForFileName("Café Straße")).toBe("Cafe-Strasse");
    expect(slugForFileName("")).toBe("");
  });

  it("builds the tax advisor bundle name and leaves empty parts out", () => {
    expect(
      bundleFileName({
        date: "2026-10-05",
        counterparty: "Dixi Toiletten",
        amountCents: 90_000,
        event: "Stadtfest Neuss",
        ext: "pdf",
      }),
    ).toBe("2026-10-05_Dixi-Toiletten_900.00_Stadtfest-Neuss.pdf");
    expect(bundleFileName({ date: "2026-10-05", amountCents: 6420, ext: "jpg" })).toBe(
      "2026-10-05_64.20.jpg",
    );
  });
});
