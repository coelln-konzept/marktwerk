# Research 14 — What the public website says about the markets (December 2026)

*Session 2026-12-09. Source: every market page of www.coelln-konzept.de (41 pages under `/markt/`), the date table
`termine.php` (2026 remainder, 2027, 2028), `leihstand.php` and `anmeldung.php`, scraped on 2026-12-09. The site is
what vendors read, so its places, times and prices are the client's public truth. Where it disagrees with the wall
calendar (research 13 §2.2) both are listed; the client decides. Nothing about people is taken from the site.*

## 1. General rules (all markets)

| Topic | Website |
|---|---|
| Booking | Online Platzkarten-Vorverkauf, by phone (office 0221-235365) or on site. **Online sale ends 5 days before** the market. A plot is only held once the Platzkarte is paid. |
| Fees | **Anmeldegebühr 5,00 €** per booking (online "Bearbeitungsgebühr" 5,00 €). **Buchung am Veranstaltungstag: +5,00 €** on the stand price. |
| Price per metre | **15,00 €/lfm/Tag** on almost every Köln flea market; 10,00 € on Saturdays (Altstadt) and at Best of Mädchenkram; 20,00 € at antique markets outside Köln and for "Sonderstände"/promotion. |
| Leihstand | 4 m wide, 2 m deep, 2,70 m high, sales area 400 × 120 cm. Typical: **85 € one day, 150 € two days, 190–210 € three days, incl. Anmeldegebühr**. Hire share 10–20 €/day. No liability for storm/water damage; only staff may change a Leihstand. |
| Nebenkosten | Pauschale 10 € per event (some markets) · Strom Händler 15 €/day (Schuko 230 V) · Gastro 15/30/50 €/day (Schuko / CEE 16 A / CEE 32 A) · Wasseranschlusspauschale 20 €. |
| Setup | "Fahrzeugeinlass zum Aufbau am Tag der Veranstaltung" with a window; **"Der Platz muss bis … eingenommen sein, sonst erlischt der Anspruch."** Some markets have an exit time (17:00). |
| Car plots | "Autoplätze erst ab einer Buchung von 4 Metern" (Südbrücke), "ab 3 m" (P6), "so viele Meter wie das Auto lang ist" (Riehl). |
| Food | Gastro/food trucks apply by e-mail with truck size, power needs and menu. |
| Neuware | "Neuware verboten" on Altstadt, Nippes, Riehl, Südbrücke, Südstadt, Stadion, P6, Martinsmarkt, Duisburg. |

## 2. The markets already in the dataset

| Dataset key | Website name | What the site says | Dataset today (main) |
|---|---|---|---|
| `altstadt` | Flohmarkt Kölner Altstadt | "Einer der ältesten Flohmärkte von NRW", 150+ vendors. **Rheinpromenade, Konrad-Adenauer-Ufer, 50668**, between Hohenzollernbrücke and Bastei. Abschnitt A (Hohenzollernbrücke–Machabäerstraße, office booking only) and E. 15 €/lfm (Sa 10 €), Leihstand 85/150/190–210 €. Vehicles 05:30–08:30, plot taken by 09:00. Parking Rhein Triadem. No 32 A. 2027 dates = wall calendar. | Heumarkt + Alter Markt, 50667; 25 €/m; zones Heumarkt/Alter Markt; vendors 07:00–10:00 |
| `altstadt-lifestyle` | Lifestyle Kölner Altstadt – "Markt der schönen Dinge" | Kunsthandwerk, Mode, Schmuck, Design. Rheinpromenade Machabäerstraße–Bastei. Sa 10 €/Su 15 €/lfm, Leihstand 60/80/130 €. **No dates listed.** | Same venue (Heumarkt), 22 €/m, invented May/Jul/Sep dates |
| `riehler-guertel` | Flohmarkt Riehler Gürtel ("Riehl/Zoo") | Books, collectibles, Trödel in a tree-lined avenue, 150+ vendors. **Between Amsterdamer Str. and Stammheimer Str.** (Zoo side entrance). **Setup from 09:30, plot taken by 10:00.** 15 €/lfm. Dates = wall (9 May "geplant"). | Vendors 06:00–08:00, open 08:00–16:00 |
| `nippes` | Flohmarkt Köln-Nippes | Wilhelmplatz, 150+ vendors. **Setup from 09:30, plot taken by 10:00**, no driving onto the square. 15 €/lfm + 5 €; day-of price 1 m 25 €, 2 m 40 €, 3 m 55 €, 4 m 70 €. No power. Strict no-parking around the square. Dates = wall. | Vendors 06:30–08:00, open 08:00–15:00; access "über die Florastraße" |
| `suedbruecke` | Flohmarkt Südbrücke | **Köln-Bayenthal, 50678**, Rheinufer under the bridge; entry via Agrippinaufer → Agrippinawerft. Vehicles 06:30–08:30, plot taken by 09:00, **exit 17:00**. 15 €/lfm, Leihstand 85 €. 2027: **11 Jul** (wall: 4 Jul), other dates = wall. | Köln-Poll, 51105, Alfred-Schütte-Allee; 14 €/m |
| `stadion` | Flohmarkt am RheinEnergieStadion (Floh- & Antikmarkt) | Vorplatz at the **back of the stadium, entrance Junkersdorfer Str., opposite the Jahnwiese**. Setup 06:00–09:00. 15 €/lfm (inside/outside), Leihstand 85 €. Free parking P5/P7. 2027 = wall; also 6 Dec 2026. | 12 €/m; vendors 05:00–07:00 |
| `stadion-p6` | Flohmarkt P6 | **Salzburger Weg 13, 50858 Köln**, behind the Jahnwiese. Antiques, records, 50s/60s glass. Vehicles **08:00–09:00, plot taken by 09:30, exit 17:00**. 15 €/lfm (car plot from 3 m). 2027 = wall, "weitere Termine folgen". | Zone of the Stadion venue; 12 €/m; vendors 05:00–07:00 |
| `suedstadt` | Flohmarkt Kölner Südstadt | **"fällt bis auf Weiteres aus!"** Place: at the Fortuna Köln stadium, **Vorgebirgsstraße, 50969**. 15 €/lfm, Leihstand 80 €. No dates. | Chlodwigplatz; 3 wall dates in 2027 |
| `rudolfplatz` | **Antikmarkt** Rudolfplatz | Nostalgia and 50s–70s classics. **Open 10–18**. 15 €/lfm/Tag + 5 €; Leihstand 85/150/210 €. Fr–So, 2027 = wall. | Event type Food & Wine, open 12:00–21:00, 25 €/m |
| `rodenkirchen-*` | **Martinsmarkt** – Antik- und Lifestylemarkt, Maternusplatz | So **7 Nov 2027**. Setup Sa from 17:00 and Su from 07:00. 15 €/lfm, Leihstand 80 €, Neuware verboten. (Lifestyle Rodenkirchen, 6–7 May and 19 Sep, belongs to Cölln Antik & Design.) **No Hauptstraße market on the site.** | Three invented series: Hauptstraße (Whitsun), Antik, Trödel |
| `kerpen-stadtfest` | Stadtfest in Kerpen – "Großer Lifestylemarkt mit Autoshow" | Stiftsplatz. **Sa/So 3–4 Jul 2027.** 15 €/lfm/Tag, promotion 20 €. | Fr–So, weekend of the 2nd Sunday in June |
| `kerpen-weintage` | Weintage in Kerpen | Stiftsplatz. **Fr 30 Apr – So 2 May 2027** ("geplant"); 2026 was 2–4 Jul. Fr 16–24, Sa 14–24, So 12–18. | Do–So ending on the last Sunday in July (= the Stadion Weintage, see §3) |
| `kerpen-bauernmarkt` | Bauernmarkt in Kerpen | Stiftsplatz. Fruit, vegetables, bread, cheese, wine, honey, crafts. Shops open 12–17. 15 €/lfm, **no Leihstände**. No date. | 1st Sunday May + October |
| `kerpen-troedelmarkt` | Trödelmarkt Kerpen (mit Oldtimer-Treffen) | **Once a year, So 2 May 2027.** Only with a written application listing the goods. Area Stiftsstr. – Stiftsplatz – Filzengraben – Schulstr. – Schulhof – Alte Landstr. – P1 – P2. 10 €/lfm + 10 € Müllkaution for Kerpen residents (Schulstr./Schulhof), 15 €/lfm + 10 € elsewhere, Leihstand 90 €, Parknische mit Leihstand 130 €; children free on the Schulhof. | 3rd Sunday of Apr, Aug, Oct |
| `hoffnungsthal` | Hoffnungsthal **Kunst&Klaaf** | "Wir veranstalten auf dem Stadtfest Kunst&Klaaf in Hoffnungsthal einen Trödelmarkt." Hauptstraße, 51503 Rösrath. **12 Sep 2027.** 15 €/lfm. | Same date; event type Stadtfest |

The Kerpen venue in the dataset ("rund um den Stiftsplatz", zones Stiftsplatz/Stiftsstraße/Marienplatz) fits; the
Trödelmarkt uses Filzengraben, Schulstraße/Schulhof, Alte Landstraße and car parks P1/P2 instead of Marienplatz.

## 3. Coelln Konzept markets that are not in the dataset

Markets on the site without the Cölln Antik & Design marker ("Anmeldung unter www.coelln-antik-design.de"):

| Market | Place | 2027 dates | Price |
|---|---|---|---|
| **Weintage am RheinEnergieStadion** (Wein, Streetfood, Oldtimer) | Stadion, Junkersdorfer Str. | **Do 22 – So 25 Jul** (the wall calendar's "Weintage") · Do/Fr 16–22, Sa 11–22, So 11–20 | — |
| Best of Mädchenkram (jewellery, clothes, accessories) | Stadion, Junkersdorfer Str. | So 25 Jul · setup Su from 07:00, teardown from 17:00 | 10 €/lfm, 65 € with Leihstand |
| Antikmarkt Bonn | Friedensplatz, 53111 Bonn | So 4 Apr, 20 Jun, 22 Aug, 3 Oct · 11–17 | 20 €/lfm, complete 105 € |
| Antikmarkt Siegburg | Marktplatz (Annostr.), 53721 Siegburg | So 4 Jul, 17 Oct · setup 07–09, teardown 18:00 | 20 €/lfm, 105 € |
| Antikmarkt Bad Honnef | Hauptstr. 44, 53604 Bad Honnef | So 25 Apr, 11 Jul · setup 07–09 | 20 €/lfm, 105 € |
| Antikmarkt Linz am Rhein | 53545 Linz am Rhein (Viadukte) | Sa/So 22–23 May, 7–8 Aug (2028: 13–14 May, 12–13 Aug) | 15 €/lfm + 10 €, Viadukt arches 150–440 € |
| Antikmarkt Duisburg ("Zeitreise") | Königstraße, 47051 Duisburg | Fr/Sa 23–24 Apr, 15–16 Oct · vehicles Thu 18–20 and on the day 06–09 | 15 €/lfm + 5 €, Leihstand 85/150 € |
| Lifestylemarkt Bad Münstereifel | Fußgängerzone, 53902 | Sa/So 5–6 Jun · vehicles 06:00–08:30 | 20 €/lfm, Leihstand 150 € |
| Historischer Jahrmarkt Aachen-Kornelimünster | Korneliusmarkt, 52076 Aachen | Mi 26 – So 30 May (bookable Mi–Do, Fr–So or all 5 days) | 15 €/lfm/Tag, Leihstand 150/200/350 € |
| Lifestyle Neuss | Neuss | Fr 11 – So 13 Jun ("geplant", page empty) | — |
| Antik- und Sammlermarkt Stadthalle Köln-Mülheim | Jan-Wellem-Str. 2, 51065 | none | tables 15–90 €, entry 5 € |
| Bücher- und Kunstmarkt Apostelnkloster | Apostelnkloster 2–4, 50672 | none | 15 €/lfm, 80 € with Leihstand |
| Antikmarkt Königswinter · Zeitreise Solingen · Antikmarkt Bonn-Beuel · Antikmarkt Rheinauhafen | — | none | 15–20 €/lfm |

These also explain most of research 13's **unidentified wall-calendar tags**: "Duis…" 22–23 Apr = Duisburg; pink
11–12 Jun = Lifestyle Neuss; red Bonn / Siegburg / Bad Honnef dates = the three antique markets (dates match);
"Lind…" 22–23 May = **Linz**; Bad Münstereifel 5–6 Jun; Kerpen 2 May = Trödelmarkt + Weintage; black 31 Jul/1 Aug
"KL" = the 50er–70er Jahre Festival (Antik & Design); light-blue "A" with "Bonn-Beuel" 15 Aug = Antikmarkt Bonn-Beuel.
So the red ink is **not** other people's events (research 13 G10) but the company's own markets outside Köln.

Cölln Antik & Design (out of scope, research 13): Antik&Design Flora, Gürzenich, Neumarkt; Lifestyle Rheinauhafen,
Rodenkirchen, Rudolfplatz; 50er–70er Jahre Festival; Großes Hafenfest. The Weihnachtsschiff page is from 2011.

## 4. Conflicts for the client

1. **Südstadt**: the site says cancelled until further notice and lists no date; the wall calendar has 18 Apr,
   27 May, 20 Jun 2027, and the place is the Fortuna stadium (Vorgebirgsstraße), not Chlodwigplatz.
2. **Südbrücke July**: site 11 Jul, wall 4 Jul 2027.
3. **Rodenkirchen**: the wall legend has three Rodenkirchen series (Haupt…, Ma… A, Ma… M); the site has only the
   Martinsmarkt (Maternusplatz, November) for Coelln Konzept.
4. **Kerpen Weintage**: site 30 Apr–2 May 2027 (Fr–So); the wall's 22–25 Jul Weintage is the Stadion one.

**Decided (Arda, 2026-12-09):** the website wins in all four, and every dated Coelln Konzept market of §3 goes into
the dataset (see `docs/open-questions.md`).

## 5. What changed in the synthetic dataset

- **Places** (`dictionaries/venues.ts`): Altstadt moves to the Rheinpromenade (zones Abschnitt A/E), Südbrücke to
  Bayenthal (Agrippinaufer), Südstadt to the Vorgebirgsstraße, the Stadion to the Junkersdorfer Straße, Rodenkirchen
  to the Maternusplatz only; access texts carry the website's setup windows, parking and car-plot rules. Seven new
  places (Bonn, Siegburg, Bad Honnef, Linz, Duisburg, Bad Münstereifel, Aachen-Kornelimünster) with their
  Ordnungsamt as a new contact and Erlaubnis + Festsetzung as permits.
- **Markets** (`dictionaries/presets.ts`): 24 series. Prices are the website's (15 € per metre almost everywhere,
  20 € at the antique markets outside Köln, 10 € at Mädchenkram); the Anmeldegebühr is 5 € (was 2,50 €).
  Zeitpläne follow the published setup windows (Nippes and Riehl from 09:30, Südbrücke and P6 out by 17:00);
  visitor hours the website does not give are assumed and marked. Rudolfplatz is an antique market (10–18), not
  Food & Wine. Südstadt is inactive without dates. `datesSource` says whether a series' dates are the website's
  or assumed (Altstadt Lifestyle, Bauernmarkt have none published).
- **Scheduling**: markets held together may share a place on one day (`sharesPlaceWith`: Kerpen Trödelmarkt +
  Weintage, Mädchenkram + Weintage am Stadion). A season now has 69 events, about 70 % starting on a Sunday.
- **Checklists** (Jerome's sheets, research 13): the Grundvorlage and the four client sheets (Altstadt, Riehler
  Gürtel, Nippes, Hoffnungsthal) keep their tasks. Two things change around them:
  - **Market-day times follow the market's Zeitplan** (`alignToSchedule` in `generators/tasks.ts`), since the sheets
    give no times: Einzeichnen when the team starts, Einweisen and Verkehr regeln when the vendors drive in,
    Nachkassieren once their plots are taken, Tageswache and Flyer from opening, Reinigung, PVBT/Werbung abhängen,
    Leihstände and Strom/Wasser abbauen after teardown. Nippes: Einzeichnen 08:00, Einweisen 09:30 (was 05:30/07:00).
  - **Markets without a sheet** still get the Grundvorlage plus their event type's assumed items, now adjusted per
    market by the website (`WEBSITE_ASSUMPTIONS` in `checklist-items.ts`, marked "Annahme … (Website: …)"): no PVBT
    on the Stadion's, P6's and the Südbrücke's private ground; Leihstände where the website rents them out; no
    Leihstände at the Bauernmarkt; a Nachtwache where Leihstände stay overnight (Rudolfplatz, Linz, Duisburg);
    material transport to the towns outside Köln; written applications at the Kerpen Trödelmarkt; Kfz-Kennzeichen
    for Duisburg; the Schaustellerliste and GEMA at the Jahrmarkt Kornelimünster (both per-date permits there).
- **Not modelled yet**: per-weekday opening hours (Weintage Fr 16–24, Sa 14–24, So 12–18 is stored as the common
  evening window), the day-of surcharge (+5 €) and day-of prices, Saturday prices, Leihstand prices, and Linz's
  Rheinland-Pfalz holidays (the app only knows NRW).
