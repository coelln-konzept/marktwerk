import type { MarketColor, ScheduleRow } from "@marktwerk/core";
import { type DateRule, holiday, nthSundays, sundays, weekendEnding } from "../lib/market-dates";
import type { EventTypeKey, EventTypeRules } from "../types";

export interface PresetBlueprint {
  /** Stable key (`event_preset.key`). Other parts of the dataset refer to markets by it. */
  key: string;
  eventType: EventTypeKey;
  venueKey: string;
  /** The zone of a shared venue the market uses (Stadion: Vorplatz or P6). Informational. */
  zone: string | null;
  name: string;
  /**
   * The market's Kürzel (`event_preset.short_code`, Fahrplan R15; research 13 G3). The wall calendar's magnet letters
   * repeat ("S" is both Rodenkirchen Hauptstraße and Kerpen Stadtfest), so the place goes in front: Rodenkirchen
   * "RS", "RA", "RM"; Kerpen with three letters ("KST", "KWT" …, so none reads as "KW" = Kalenderwoche). "LS" and
   * "P6" are as on the wall; the others get the short form the team would use ("ALT", "NIP"). Unique, 1–4 characters.
   */
  code: string;
  color: MarketColor;
  /** Usual length in days; a single date may differ (Altstadt is 3 days at Easter and Whitsun). */
  durationDays: number;
  /** When the market takes place, see lib/market-dates.ts. */
  dates: DateRule;
  /**
   * Where `dates` come from: the 2027 dates on the public website (research 14, wins over the wall calendar where
   * they differ), or plausible dates for a series that has none published yet.
   */
  datesSource: "website" | "assumed";
  /**
   * Markets this one may share its place with on the same day, because they are held together (Trödelmarkt Kerpen
   * on the Weintage's Sunday, Best of Mädchenkram on the Sunday of the Weintage am Stadion). List it on both.
   */
  sharesPlaceWith?: readonly string[];
  /** False for a paused series (Südstadt "fällt bis auf Weiteres aus"): no dates, kept for when it comes back. */
  active?: boolean;
  /** The rhythm shown on the market page (RFC 5545 subset), or null when the dates are irregular. */
  rrule: string | null;
  pricePerMCents: number;
  /** Changes to the copy of the event type's rules ("Marktregeln", D2-3). */
  rules: Partial<EventTypeRules>;
  /** The market's Zeitplan (ADR 0022), copied into every event. */
  schedule: ScheduleRow[];
}

type Window = [from: string, to: string];

function row(
  audience: ScheduleRow["audience"],
  kind: ScheduleRow["kind"],
  day: ScheduleRow["day"],
  [from, to]: Window,
): ScheduleRow {
  return { audience, kind, day, from, to };
}

/**
 * One Sunday: the team tapes off and marks the stalls (Abflattern, Einzeichnen) before the vendors arrive, the
 * vendors set up until opening and tear down after closing.
 */
function sundaySchedule(
  team: Window,
  setup: Window,
  open: Window,
  teardown: Window,
): ScheduleRow[] {
  return [
    row("team", "setup", "first", team),
    row("vendors", "setup", "first", setup),
    row("visitors", "open", "each", open),
    row("vendors", "teardown", "last", teardown),
  ];
}

const KOELN_FLEA = "FREQ=MONTHLY;BYDAY=SU";

/**
 * A Köln flea market morning as the website describes it (Nippes, Riehl): the team marks the plots before the
 * vendors may drive in at 09:30, the plot must be taken by 10:00. The website gives no visitor hours; 10:30–17:00
 * is assumed.
 */
const lateMorning = (): ScheduleRow[] =>
  sundaySchedule(["08:00", "09:30"], ["09:30", "10:30"], ["10:30", "17:00"], ["17:00", "19:00"]);

/** Antique market outside Köln (Bonn, Siegburg, Bad Honnef): setup 07–09, open 11–17, teardown until 18:00. */
const townAntique = (): ScheduleRow[] =>
  sundaySchedule(["06:00", "07:00"], ["07:00", "09:00"], ["11:00", "17:00"], ["17:00", "18:00"]);

/*
 * The Coelln Konzept series (research 13 §2.1) checked against the public website (research 14): places, setup
 * windows, prices and the 2027 dates are the website's where it has them, and the website wins where it disagrees
 * with the wall calendar (Arda, 2026-12-09). The antique and lifestyle markets outside Köln and the two extra Stadion
 * events come from the website too. Coelln Antik & Design (Neumarkt, Rheinauhafen, Flora, Gürzenich, Lifestyle
 * Rodenkirchen/Rudolfplatz) is a separate company and not here. Names of the markets and places are real,
 * everything about people is fictional. Prices: the per-metre price on Sundays (Saturdays are cheaper at the
 * Altstadt); the Anmeldegebühr is the event type's booking fee.
 */
export const PRESET_BLUEPRINTS: readonly PresetBlueprint[] = [
  {
    key: "altstadt",
    eventType: "antique",
    venueKey: "altstadt",
    zone: null,
    name: "Altstadt",
    code: "ALT",
    color: "brown",
    durationDays: 2,
    // Easter and Whitsun Sa–Mo, otherwise the last weekend Sa–So June to October.
    dates: [
      holiday("easter_sunday", -1, 3),
      holiday("whit_sunday", -1, 3),
      ...[6, 7, 8, 9, 10].map((month) => weekendEnding(month, -1, 1, 2)),
    ],
    datesSource: "website",
    rrule: null,
    // "Flohmarkt Kölner Altstadt", Neuware verboten: 15 € per metre on Sundays and holidays, 10 € on Saturdays.
    pricePerMCents: 1500,
    rules: {},
    // Leihstände and Abflattern the day before, Nachtwache in between, vehicles 05:30–08:30 and the plot taken by
    // 09:00; some vendors leave early on the last morning. Visitor hours are not on the website (assumed).
    schedule: [
      row("team", "setup", "before", ["14:00", "20:00"]),
      row("team", "setup", "first", ["04:30", "05:30"]),
      row("vendors", "setup", "first", ["05:30", "09:00"]),
      row("visitors", "open", "each", ["09:00", "18:00"]),
      row("vendors", "teardown", "last", ["07:00", "09:00"]),
      row("vendors", "teardown", "last", ["18:00", "21:00"]),
      row("team", "teardown", "last", ["18:00", "22:00"]),
    ],
  },
  {
    key: "altstadt-lifestyle",
    eventType: "flea",
    venueKey: "altstadt",
    zone: "Abschnitt E",
    name: "Altstadt Lifestyle",
    code: "LS",
    color: "rose",
    durationDays: 1,
    // "Lifestyle Kölner Altstadt – Markt der schönen Dinge" (Machabäerstraße–Bastei); no dates published.
    dates: sundays([5, 7, 9], 1),
    datesSource: "assumed",
    rrule: "FREQ=YEARLY;BYMONTH=5,7,9;BYDAY=SU;BYSETPOS=1",
    pricePerMCents: 1500,
    // Kunsthandwerk, Mode, Schmuck and design are the point of this market.
    rules: { newGoodsMaxShare: 0.6, bannedGoods: ["Batterien"] },
    schedule: sundaySchedule(
      ["04:30", "05:30"],
      ["05:30", "09:00"],
      ["10:00", "18:00"],
      ["18:00", "20:00"],
    ),
  },
  {
    key: "riehler-guertel",
    eventType: "flea",
    venueKey: "riehler-guertel",
    zone: null,
    name: "Riehler Gürtel",
    code: "RIE",
    color: "petrol",
    durationDays: 1,
    // Monthly April–November, 2nd Sunday; 1st Sunday from September.
    dates: nthSundays({ 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 1, 10: 1, 11: 1 }),
    datesSource: "website",
    rrule: `${KOELN_FLEA};BYMONTH=4,5,6,7,8;BYSETPOS=2`,
    pricePerMCents: 1500,
    rules: {},
    schedule: lateMorning(),
  },
  {
    key: "nippes",
    eventType: "flea",
    venueKey: "nippes",
    zone: null,
    name: "Nippes, Wilhelmplatz",
    code: "NIP",
    color: "olive",
    durationDays: 1,
    // Monthly January–November, 3rd Sunday (4th in April and August), never on Whitsun or Totensonntag.
    dates: nthSundays({ 1: 3, 2: 3, 3: 3, 4: 4, 5: 3, 6: 3, 7: 3, 8: 4, 9: 3, 10: 3, 11: 3 }),
    datesSource: "website",
    rrule: `${KOELN_FLEA};BYMONTH=1,2,3,4,5,6,7,8,9,10,11;BYSETPOS=3`,
    pricePerMCents: 1500,
    rules: {},
    // Einzeichnen and Verkehr regeln on the morning itself (nothing the day before); no driving onto the square.
    schedule: lateMorning(),
  },
  {
    key: "stadion",
    eventType: "flea",
    venueKey: "stadion",
    zone: "Vorplatz",
    name: "RheinEnergie Stadion",
    code: "STA",
    color: "slate",
    durationDays: 1,
    dates: nthSundays({ 3: 2, 4: 3, 5: -1 }),
    datesSource: "website",
    rrule: null,
    // "Floh- & Antikmarkt", 15 € per metre inside and outside.
    pricePerMCents: 1500,
    rules: {},
    // Setup 06:00–09:00.
    schedule: sundaySchedule(
      ["05:00", "06:00"],
      ["06:00", "09:00"],
      ["09:00", "16:00"],
      ["16:00", "18:00"],
    ),
  },
  {
    key: "stadion-p6",
    eventType: "flea",
    venueKey: "stadion",
    zone: "P6",
    name: "P6",
    code: "P6",
    color: "graphite",
    durationDays: 1,
    dates: [...nthSundays({ 4: 1 }), holiday("ascension"), ...nthSundays({ 6: 2, 7: 3 })],
    datesSource: "website",
    rrule: null,
    pricePerMCents: 1500,
    rules: {},
    // Vehicles 08:00–09:00, the plot taken by 09:30, out by 17:00.
    schedule: sundaySchedule(
      ["07:00", "08:00"],
      ["08:00", "09:30"],
      ["09:30", "16:00"],
      ["16:00", "17:00"],
    ),
  },
  {
    key: "suedstadt",
    eventType: "flea",
    venueKey: "suedstadt",
    zone: null,
    name: "Südstadt",
    code: "SÜD",
    color: "cyan",
    durationDays: 1,
    // "Fällt bis auf Weiteres aus" (website, December 2026): no dates. The wall calendar still had three for 2027.
    dates: [],
    datesSource: "website",
    rrule: null,
    pricePerMCents: 1500,
    rules: {},
    schedule: sundaySchedule(
      ["06:00", "07:00"],
      ["07:00", "09:00"],
      ["09:00", "16:00"],
      ["16:00", "18:00"],
    ),
    active: false,
  },
  {
    key: "suedbruecke",
    eventType: "flea",
    venueKey: "suedbruecke",
    zone: null,
    name: "Südbrücke",
    code: "SBR",
    color: "indigo",
    durationDays: 1,
    // Monthly March–October, 1st or 2nd Sunday (often the same day as Riehler Gürtel).
    dates: nthSundays({ 3: 1, 4: 2, 5: 2, 6: 1, 7: 2, 8: 2, 9: 2, 10: 2 }),
    datesSource: "website",
    rrule: `${KOELN_FLEA};BYMONTH=3,4,5,6,7,8,9,10;BYSETPOS=2`,
    pricePerMCents: 1500,
    rules: {},
    // Vehicles 06:30–08:30, the plot taken by 09:00, out by 17:00.
    schedule: sundaySchedule(
      ["05:30", "06:30"],
      ["06:30", "09:00"],
      ["09:00", "16:00"],
      ["16:00", "17:00"],
    ),
  },
  {
    key: "rudolfplatz",
    eventType: "antique",
    venueKey: "rudolfplatz",
    zone: null,
    name: "Antikmarkt Rudolfplatz",
    code: "RUD",
    color: "plum",
    durationDays: 3,
    // Twice a year, Fr–So: the weekend of the 1st Sunday in March and of the 3rd Sunday in September.
    dates: [weekendEnding(3, 1, 2, 3), weekendEnding(9, 3, 2, 3)],
    datesSource: "website",
    rrule: null,
    // Nostalgia and 50s–70s classics; 15 € per metre and day, Leihstand 85/150/210 €.
    pricePerMCents: 1500,
    rules: {},
    // Open 10–18 (website); setup times are not published.
    schedule: [
      row("team", "setup", "before", ["15:00", "19:00"]),
      row("vendors", "setup", "first", ["07:00", "10:00"]),
      row("visitors", "open", "each", ["10:00", "18:00"]),
      row("vendors", "teardown", "last", ["18:00", "21:00"]),
    ],
  },
  {
    key: "rodenkirchen-martinsmarkt",
    eventType: "antique",
    venueKey: "rodenkirchen",
    zone: null,
    name: "Martinsmarkt Rodenkirchen",
    code: "RM",
    color: "sand",
    durationDays: 1,
    // "Martinsmarkt – Antik- und Lifestylemarkt" on the Maternusplatz, once a year in November (7 Nov 2027).
    dates: sundays([11], 1),
    datesSource: "website",
    rrule: "FREQ=YEARLY;BYMONTH=11;BYDAY=SU;BYSETPOS=1",
    pricePerMCents: 1500,
    rules: {},
    // Stands go up on Saturday from 17:00 and on Sunday from 07:00. Visitor hours assumed.
    schedule: [
      row("vendors", "setup", "before", ["17:00", "20:00"]),
      row("vendors", "setup", "first", ["07:00", "10:00"]),
      row("visitors", "open", "each", ["10:00", "17:00"]),
      row("vendors", "teardown", "last", ["17:00", "19:00"]),
    ],
  },
  {
    key: "kerpen-stadtfest",
    eventType: "city_festival",
    venueKey: "kerpen",
    zone: null,
    name: "Kerpen Stadtfest",
    code: "KST",
    color: "rose",
    durationDays: 2,
    // "Großer Lifestylemarkt mit Autoshow", Sa–So, the weekend of the 1st Sunday in July (3–4 Jul 2027).
    dates: [weekendEnding(7, 1, 1, 2)],
    datesSource: "website",
    rrule: null,
    // 15 € per metre and day, promotion stands 20 €.
    pricePerMCents: 1500,
    rules: {},
    schedule: [
      row("team", "setup", "before", ["07:00", "19:00"]),
      row("vendors", "setup", "first", ["08:00", "11:00"]),
      row("visitors", "open", "each", ["11:00", "22:00"]),
      row("vendors", "teardown", "last", ["07:00", "09:00"]),
      row("vendors", "teardown", "last", ["20:00", "23:59"]),
    ],
  },
  {
    key: "kerpen-weintage",
    eventType: "food_wine",
    venueKey: "kerpen",
    zone: "Stiftsplatz",
    name: "Kerpen Weintage",
    code: "KWT",
    color: "plum",
    durationDays: 3,
    // Fr–So on the Stiftsplatz, the weekend of the 1st Sunday in May (30 Apr – 2 May 2027; 2026 was 2–4 July).
    dates: [weekendEnding(5, 1, 2, 3)],
    datesSource: "website",
    rrule: null,
    pricePerMCents: 2500,
    rules: {},
    sharesPlaceWith: ["kerpen-troedelmarkt"],
    // Fr 16–24, Sa 14–24, So 12–18 (one row per day is not possible yet: the evening hours are the common part).
    schedule: [
      row("team", "setup", "before", ["08:00", "18:00"]),
      row("vendors", "setup", "first", ["10:00", "16:00"]),
      row("visitors", "open", "each", ["16:00", "23:59"]),
      row("vendors", "teardown", "last", ["18:00", "23:59"]),
    ],
  },
  {
    key: "kerpen-bauernmarkt",
    eventType: "food_wine",
    venueKey: "kerpen",
    zone: "Stiftsplatz",
    name: "Kerpen Bauernmarkt",
    code: "KBM",
    color: "olive",
    durationDays: 1,
    // Spring and autumn; no dates published (2nd Sunday in May and October assumed: the 1st in May is the
    // Weintage weekend). No Leihstände.
    dates: sundays([5, 10], 2),
    datesSource: "assumed",
    rrule: "FREQ=YEARLY;BYMONTH=5,10;BYDAY=SU;BYSETPOS=2",
    pricePerMCents: 1500,
    // Farmers sell what they grow; booked by phone, one contract per season.
    rules: { newGoodsMaxShare: 1, bannedGoods: ["Trödel", "Neuware ohne regionalen Bezug"] },
    // The shops in the town centre open 12–17.
    schedule: sundaySchedule(
      ["06:00", "07:00"],
      ["07:00", "09:00"],
      ["09:00", "17:00"],
      ["17:00", "18:00"],
    ),
  },
  {
    key: "kerpen-troedelmarkt",
    eventType: "flea",
    venueKey: "kerpen",
    zone: null,
    name: "Kerpener Trödelmarkt",
    code: "KTM",
    color: "slate",
    durationDays: 1,
    // "Großer Trödelmarkt mit Oldtimer-Treffen", once a year on the Weintage's Sunday (2 May 2027). Only with a
    // written application listing the goods; Kerpen residents pay 10 € per metre on the Schulhof.
    dates: sundays([5], 1),
    datesSource: "website",
    rrule: "FREQ=YEARLY;BYMONTH=5;BYDAY=SU;BYSETPOS=1",
    pricePerMCents: 1500,
    rules: { onlineBookingAllowed: false },
    sharesPlaceWith: ["kerpen-weintage"],
    schedule: sundaySchedule(
      ["05:30", "06:30"],
      ["06:30", "08:00"],
      ["08:00", "16:00"],
      ["16:00", "18:00"],
    ),
  },
  {
    key: "hoffnungsthal",
    eventType: "city_festival",
    venueKey: "hoffnungsthal",
    zone: null,
    name: "Hoffnungsthal Kunst&Klaaf",
    code: "HOF",
    color: "petrol",
    durationDays: 1,
    // The Trödelmarkt at the Ortsring's Stadtfest "Kunst&Klaaf", 2nd Sunday in September (12 Sep 2027).
    dates: sundays([9], 2),
    datesSource: "website",
    rrule: "FREQ=YEARLY;BYMONTH=9;BYDAY=SU;BYSETPOS=2",
    pricePerMCents: 1500,
    rules: {},
    // PVBT the evening before; Verkehrssicherung at 09:00 after the fire brigade.
    schedule: [
      row("team", "setup", "before", ["16:00", "20:00"]),
      row("team", "setup", "first", ["06:00", "09:00"]),
      row("vendors", "setup", "first", ["07:00", "10:00"]),
      row("visitors", "open", "each", ["11:00", "18:00"]),
      row("vendors", "teardown", "last", ["18:00", "20:00"]),
      row("team", "teardown", "last", ["18:00", "21:00"]),
    ],
  },

  /* The Stadion's two other events (research 14 §3). */
  {
    key: "weintage-stadion",
    eventType: "food_wine",
    venueKey: "stadion",
    zone: "Vorplatz",
    name: "Weintage am RheinEnergieStadion",
    code: "WST",
    color: "rose",
    durationDays: 4,
    // Wein, Streetfood, Oldtimer. Do–So ending on the last Sunday in July (22–25 Jul 2027, the wall's "Weintage").
    dates: [weekendEnding(7, -1, 3, 4)],
    datesSource: "website",
    rrule: null,
    pricePerMCents: 2500,
    rules: {},
    sharesPlaceWith: ["maedchenkram"],
    // Do/Fr 16–22, Sa 11–22, So 11–20 (the evening hours are the common part).
    schedule: [
      row("team", "setup", "before", ["08:00", "18:00"]),
      row("vendors", "setup", "first", ["10:00", "16:00"]),
      row("visitors", "open", "each", ["16:00", "22:00"]),
      row("vendors", "teardown", "last", ["20:00", "23:59"]),
    ],
  },
  {
    key: "maedchenkram",
    eventType: "flea",
    venueKey: "stadion",
    zone: "Vorplatz",
    name: "Best of Mädchenkram",
    code: "BMK",
    color: "plum",
    durationDays: 1,
    // Schmuck, Kleider, Accessoires on the Weintage's Sunday (25 Jul 2027).
    dates: sundays([7], -1),
    datesSource: "website",
    rrule: null,
    // 10 € per metre, 65 € with a 4 m Leihstand.
    pricePerMCents: 1000,
    rules: { newGoodsMaxShare: 0.6, bannedGoods: ["Batterien"] },
    sharesPlaceWith: ["weintage-stadion"],
    // Setup on Sunday from 07:00, teardown from 17:00.
    schedule: sundaySchedule(
      ["06:00", "07:00"],
      ["07:00", "10:00"],
      ["10:00", "17:00"],
      ["17:00", "19:00"],
    ),
  },

  /* Antique and lifestyle markets outside Köln (research 14 §3). Their dates were the red and black handwriting on the
   * wall calendar. */
  {
    key: "antik-bonn",
    eventType: "antique",
    venueKey: "bonn",
    zone: null,
    name: "Antikmarkt Bonn",
    code: "BN",
    color: "indigo",
    durationDays: 1,
    // 4 Apr, 20 Jun, 22 Aug, 3 Oct 2027: the 1st Sunday in April and October, the 3rd/4th in June and August.
    dates: nthSundays({ 4: 1, 6: 3, 8: 4, 10: 1 }),
    datesSource: "website",
    rrule: null,
    // 20 € per metre, Leihstand 25 €, complete covered 4 m Leihstand 105 €.
    pricePerMCents: 2000,
    rules: {},
    schedule: townAntique(),
  },
  {
    key: "antik-siegburg",
    eventType: "antique",
    venueKey: "siegburg",
    zone: null,
    name: "Antikmarkt Siegburg",
    code: "SU",
    color: "olive",
    durationDays: 1,
    // 4 Jul and 17 Oct 2027: 1st Sunday in July, 3rd in October.
    dates: nthSundays({ 7: 1, 10: 3 }),
    datesSource: "website",
    rrule: null,
    pricePerMCents: 2000,
    rules: {},
    schedule: townAntique(),
  },
  {
    key: "antik-bad-honnef",
    eventType: "antique",
    venueKey: "bad-honnef",
    zone: null,
    name: "Antikmarkt Bad Honnef",
    code: "BH",
    color: "cyan",
    durationDays: 1,
    // 25 Apr and 11 Jul 2027: 4th Sunday in April, 2nd in July.
    dates: nthSundays({ 4: 4, 7: 2 }),
    datesSource: "website",
    rrule: null,
    pricePerMCents: 2000,
    rules: {},
    schedule: townAntique(),
  },
  {
    key: "antik-linz",
    eventType: "antique",
    venueKey: "linz",
    zone: null,
    name: "Antikmarkt Linz am Rhein",
    code: "LZ",
    color: "graphite",
    durationDays: 2,
    // Antik, Lifestyle und Trödel, Sa–So before the 4th Sunday in May and the 2nd in August (22–23 May, 7–8 Aug 2027;
    // 2028: 13–14 May, 12–13 Aug).
    dates: [weekendEnding(5, 4, 1, 2), weekendEnding(8, 2, 1, 2)],
    datesSource: "website",
    rrule: null,
    // 15 € per metre and day plus 10 € Grundgebühr (10 € at the back); Leihstand 150 € for both days.
    pricePerMCents: 1500,
    rules: {},
    schedule: [
      row("vendors", "setup", "first", ["06:00", "09:00"]),
      row("visitors", "open", "each", ["10:00", "18:00"]),
      row("vendors", "teardown", "last", ["18:00", "20:00"]),
    ],
  },
  {
    key: "zeitreise-duisburg",
    eventType: "antique",
    venueKey: "duisburg",
    zone: null,
    name: "Antikmarkt Duisburg (Zeitreise)",
    code: "DU",
    color: "sand",
    durationDays: 2,
    // "Zeitreise durch Themen und Jahrhunderte", Fr–Sa before the 4th Sunday in April and the 3rd in October
    // (23–24 Apr, 15–16 Oct 2027).
    dates: [weekendEnding(4, 4, 2, 2), weekendEnding(10, 3, 2, 2)],
    datesSource: "website",
    rrule: null,
    pricePerMCents: 1500,
    rules: {},
    // Vehicles on Thursday 18–20 and on the market day 06–09, the plot taken by 09:00.
    schedule: [
      row("vendors", "setup", "before", ["18:00", "20:00"]),
      row("vendors", "setup", "first", ["06:00", "09:00"]),
      row("visitors", "open", "each", ["10:00", "18:00"]),
      row("vendors", "teardown", "last", ["18:00", "20:00"]),
    ],
  },
  {
    key: "lifestyle-bad-muenstereifel",
    eventType: "city_festival",
    venueKey: "bad-muenstereifel",
    zone: null,
    name: "Lifestylemarkt Bad Münstereifel",
    code: "BME",
    color: "petrol",
    durationDays: 2,
    // Lifestyle-, Antik- und Kunstmarkt mit Streetfood, Sa–So of the 1st Sunday in June (5–6 Jun 2027).
    dates: [weekendEnding(6, 1, 1, 2)],
    datesSource: "website",
    rrule: null,
    // 20 € per metre incl. Anmeldegebühr, Leihstand 150 €.
    pricePerMCents: 2000,
    rules: {},
    // Vehicles 06:00–08:30, the plot taken by 09:00.
    schedule: [
      row("vendors", "setup", "first", ["06:00", "09:00"]),
      row("visitors", "open", "each", ["10:00", "18:00"]),
      row("vendors", "teardown", "last", ["18:00", "20:00"]),
    ],
  },
  {
    key: "jahrmarkt-kornelimuenster",
    eventType: "city_festival",
    venueKey: "kornelimuenster",
    zone: null,
    name: "Historischer Jahrmarkt Kornelimünster",
    code: "AC",
    color: "brown",
    durationDays: 5,
    // Nostalgic rides, crafts, an antique and lifestyle market. Wed–Sun around Corpus Christi (26–30 May 2027).
    dates: [holiday("corpus_christi", -1, 5)],
    datesSource: "website",
    rrule: null,
    // 15 € per metre and day; only Mi–Do, Fr–So or all five days can be booked. Leihstand 150/200/350 €.
    pricePerMCents: 1500,
    rules: {},
    schedule: [
      row("team", "setup", "before", ["08:00", "18:00"]),
      row("vendors", "setup", "first", ["07:00", "10:00"]),
      row("visitors", "open", "each", ["11:00", "19:00"]),
      row("vendors", "teardown", "last", ["19:00", "22:00"]),
    ],
  },
];
