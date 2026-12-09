import { describe, expect, it } from "vitest";
import { obligationStatus } from "../company/obligations";
import {
  type DigestItem,
  digestUrgency,
  obligationDigestUrgency,
  renderDigest,
  renderImmediate,
} from "./digest";

describe("digestUrgency", () => {
  it("splits overdue, today and the coming week; later is not in the digest", () => {
    expect(digestUrgency("2026-10-20", "2026-10-21")).toBe("overdue");
    expect(digestUrgency("2026-10-21", "2026-10-21")).toBe("today");
    expect(digestUrgency("2026-10-28", "2026-10-21")).toBe("soon");
    expect(digestUrgency("2026-10-29", "2026-10-21")).toBeNull();
  });
});

const items: DigestItem[] = [
  {
    kind: "task",
    title: "Halteverbot aufstellen",
    dueOn: "2026-10-23",
    urgency: "soon",
    href: "/board?detail=task:1",
    context: "Flohmarkt Altstadt",
  },
  {
    kind: "permit",
    title: "Wasser 2027",
    dueOn: "2026-10-18",
    urgency: "overdue",
    href: "/logbuch?genehmigung=2",
  },
  {
    kind: "task",
    title: "Plakate bestellen",
    dueOn: "2026-10-21",
    urgency: "today",
    href: "/board?detail=task:3",
  },
];

describe("renderDigest", () => {
  it("renders nothing without items", () => {
    expect(
      renderDigest({ firstName: "Anna", today: "2026-10-21", items: [], baseUrl: "http://x" }),
    ).toBeNull();
  });

  it("groups by urgency with absolute links and a counting subject", () => {
    const mail = renderDigest({
      firstName: "Anna",
      today: "2026-10-21",
      items,
      baseUrl: "https://marktwerk.example/",
    });
    expect(mail?.subject).toBe(
      "marktwerk · 21.10.2026: 1 überfällig, 1 heute fällig, 1 diese Woche",
    );
    const text = mail?.text ?? "";
    expect(text.startsWith("Guten Morgen Anna,")).toBe(true);
    expect(text.indexOf("Überfällig (1)")).toBeLessThan(text.indexOf("Heute fällig (1)"));
    expect(text.indexOf("Heute fällig (1)")).toBeLessThan(text.indexOf("Diese Woche (1)"));
    expect(text).toContain("- Genehmigung: Wasser 2027 (fällig 18.10.2026)");
    expect(text).toContain(
      "- Aufgabe: Halteverbot aufstellen · Flohmarkt Altstadt (fällig 23.10.2026)",
    );
    expect(text).toContain("https://marktwerk.example/logbuch?genehmigung=2");
  });
});

describe("renderDigest with many items", () => {
  it("cuts a long section off and says how many are left", () => {
    const many: DigestItem[] = Array.from({ length: 20 }, (_, i) => ({
      kind: "task" as const,
      title: `Aufgabe ${String(i).padStart(2, "0")}`,
      dueOn: "2026-10-01",
      urgency: "overdue" as const,
      href: `/board?detail=task:${i}`,
    }));
    const mail = renderDigest({
      firstName: "Anna",
      today: "2026-10-21",
      items: many,
      baseUrl: "http://x",
    });
    expect(mail?.subject).toContain("20 überfällig");
    expect(mail?.text).toContain("Überfällig (20)");
    expect(mail?.text).toContain("Aufgabe 14");
    expect(mail?.text).not.toContain("Aufgabe 15");
    expect(mail?.text).toContain("… und 5 weitere in marktwerk");
  });
});

describe("renderImmediate", () => {
  it("has title, body and an absolute link", () => {
    const mail = renderImmediate({
      title: "Eskaliert: Wasser 2027",
      body: "Seit 3 Tagen überfällig",
      link: "/logbuch?genehmigung=2",
      baseUrl: "http://localhost:3000",
    });
    expect(mail.subject).toBe("marktwerk · Eskaliert: Wasser 2027");
    expect(mail.text).toBe(
      "Eskaliert: Wasser 2027\n\nSeit 3 Tagen überfällig\n\nhttp://localhost:3000/logbuch?genehmigung=2",
    );
  });
});

describe("obligationDigestUrgency (SAI9)", () => {
  const today = "2026-10-21";
  const at = (nextDueOn: string, leadDays: number) =>
    obligationDigestUrgency(obligationStatus({ nextDueOn, nextDueKm: null, leadDays, today }));

  it("follows the Übersicht: overdue, from the 'Erinnerung ab' day on under today, else this week", () => {
    expect(at("2026-10-20", 30)).toBe("overdue");
    expect(at("2026-10-21", 0)).toBe("today");
    // reminder runs from 30 days before 20.11. (21.10. = today)
    expect(at("2026-11-20", 30)).toBe("today");
    // one day before the reminder starts: nothing yet
    expect(at("2026-11-21", 30)).toBeNull();
    // a short lead: due within the week still shows
    expect(at("2026-10-26", 2)).toBe("soon");
    expect(at("2026-10-29", 2)).toBeNull();
  });

  it("km targets: near the target counts as today, past it as overdue", () => {
    const km = (currentKm: number) =>
      obligationDigestUrgency(
        obligationStatus({ nextDueOn: null, nextDueKm: 50_000, leadDays: 14, today, currentKm }),
      );
    expect(km(51_000)).toBe("overdue");
    expect(km(49_500)).toBe("today");
    expect(km(40_000)).toBeNull();
  });

  it("is listed as a Pflicht", () => {
    const mail = renderDigest({
      firstName: "Anna",
      today,
      items: [
        {
          kind: "obligation",
          title: "Betriebshaftpflicht",
          dueOn: "2026-11-20",
          urgency: "today",
          href: "/firma/pflichten/1",
          context: "Ganze Firma",
        },
      ],
      baseUrl: "http://localhost:3000",
    });
    expect(mail?.text).toContain(
      "- Pflicht: Betriebshaftpflicht · Ganze Firma (fällig 20.11.2026)",
    );
  });
});
