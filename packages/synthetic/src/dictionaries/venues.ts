import type { VenueKind } from "../types";

export interface VenueBlueprint {
  key: string;
  /**
   * The Ort's name. Null where the client names the place only by its address: the name is then derived from the
   * address like the app does (`venueNameFromAddress`, "Köln – Riehler Gürtel").
   */
  name: string | null;
  /** How the place is described on the public website, e.g. "am Wilhelmplatz in Köln-Nippes". */
  publicPlace: string;
  kind: VenueKind;
  street: string;
  postalCode: string;
  city: string;
  lat: number;
  lng: number;
  accessInfo: string;
  /** Zones of a venue several markets share (Stadion: Vorplatz and P6). Null: 2–4 generic zones. */
  zones: readonly string[] | null;
  /** Key into CONTACT_BLUEPRINTS of the authority that issues the city permits. */
  cityAuthorityKey: string;
  /** Key of the authority that handles standpipes. Null falls back to the city authority. */
  waterAuthorityKey: string | null;
  /** Key into CONTACT_BLUEPRINTS of the landowner, or null when the city owns the ground. */
  landownerKey: string | null;
}

/*
 * The places of Coelln Konzept's markets: Köln, Kerpen and Rösrath-Hoffnungsthal (research 13 §2.1/§4) plus the
 * antique and lifestyle markets outside Köln that the public website lists (research 14 §3). Place names, addresses,
 * access and setup rules are from www.coelln-konzept.de (December 2026); coordinates are approximate. The places of
 * Coelln Antik & Design (Neumarkt, Rheinauhafen, Flora, Gürzenich) are left out with that company. Landowners of the
 * private grounds are fictional. Linz am Rhein lies in Rheinland-Pfalz; the app only knows NRW holidays so far.
 */
export const VENUE_BLUEPRINTS: readonly VenueBlueprint[] = [
  {
    key: "altstadt",
    name: "Köln Altstadt – Rheinpromenade",
    publicPlace:
      "auf der Rheinpromenade der Kölner Altstadt zwischen Hohenzollernbrücke und Bastei",
    kind: "municipal",
    street: "Konrad-Adenauer-Ufer",
    postalCode: "50668",
    city: "Köln",
    lat: 50.9452,
    lng: 6.9668,
    accessInfo:
      "Fahrzeugeinlass am Markttag 05:30–08:30 Uhr, der Platz muss bis 09:00 Uhr eingenommen sein. Abschnitt A (Hohenzollernbrücke bis Machabäerstraße) nur über das Büro. Parkhaus Rhein Triadem (Einfahrtshöhe 2 m). Kein 32-A-Anschluss.",
    zones: ["Abschnitt A", "Abschnitt E"],
    cityAuthorityKey: "ordnungsamt_koeln",
    waterAuthorityKey: "wasser_koeln_standrohr",
    landownerKey: null,
  },
  {
    key: "riehler-guertel",
    name: null,
    publicPlace: "am Riehler Gürtel in Köln-Riehl, direkt am Zoo",
    kind: "municipal",
    street: "Riehler Gürtel",
    postalCode: "50735",
    city: "Köln",
    lat: 50.9616,
    lng: 6.9726,
    accessInfo:
      "Zwischen Amsterdamer Straße und Stammheimer Straße (Nebeneingang Zoo). Aufbau ab 09:30 Uhr, der Platz muss bis 10:00 Uhr eingenommen sein. Autoplätze begrenzt: so viele Meter buchen, wie das Auto lang ist.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_koeln",
    waterAuthorityKey: "wasser_koeln_standrohr",
    landownerKey: null,
  },
  {
    key: "nippes",
    name: null,
    publicPlace: "auf dem Wilhelmplatz in Köln-Nippes",
    kind: "municipal",
    street: "Wilhelmplatz",
    postalCode: "50733",
    city: "Köln",
    lat: 50.9677,
    lng: 6.9545,
    accessInfo:
      "Aufbau ab 09:30 Uhr, der Platz muss bis 10:00 Uhr eingenommen sein. Der Platz darf zum Ausladen nicht befahren werden. Absolutes Parkverbot rund um den Wilhelmplatz; parken an Neusser Straße / Kempener Straße. Kein Strom.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_koeln",
    waterAuthorityKey: "wasser_koeln_standrohr",
    landownerKey: null,
  },
  {
    key: "stadion",
    name: "RheinEnergie Stadion",
    publicPlace:
      "am RheinEnergieStadion in Köln-Müngersdorf, Eingang Junkersdorfer Straße gegenüber der Jahnwiese",
    kind: "private",
    street: "Junkersdorfer Straße",
    postalCode: "50933",
    city: "Köln",
    lat: 50.9345,
    lng: 6.8738,
    accessInfo:
      "Vorplatz an der Rückseite des Stadions, Eingang Junkersdorfer Straße. P6: Salzburger Weg 13, Einlass 08:00–09:00 Uhr, Ausfahrt 17:00 Uhr. Kostenlos parken auf P5 (Jahnwiese) und P7. Nicht an Spieltagen.",
    zones: ["Vorplatz", "P6"],
    cityAuthorityKey: "ordnungsamt_koeln",
    waterAuthorityKey: null,
    landownerKey: "stadion_flaechen",
  },
  {
    key: "suedstadt",
    name: null,
    publicPlace: "in der Kölner Südstadt am Stadion von Fortuna Köln",
    kind: "municipal",
    street: "Vorgebirgsstraße",
    postalCode: "50969",
    city: "Köln",
    lat: 50.9139,
    lng: 6.9455,
    accessInfo:
      "Der Markt fällt bis auf Weiteres aus. Parken auf dem Großmarkt-Parkplatz am Bischofsweg.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_koeln",
    waterAuthorityKey: "wasser_koeln_standrohr",
    landownerKey: null,
  },
  {
    key: "suedbruecke",
    name: "Unter der Südbrücke",
    publicPlace: "direkt am Rhein unter der Südbrücke in Köln-Bayenthal",
    kind: "private",
    street: "Agrippinaufer",
    postalCode: "50678",
    city: "Köln",
    lat: 50.9208,
    lng: 6.9688,
    accessInfo:
      "Einfahrt über das Agrippinaufer Richtung Rhein (Agrippinawerft), dann rechts Richtung Südbrücke. Fahrzeugeinlass 06:30–08:30 Uhr, Platz bis 09:00 Uhr einnehmen, Ausfahrt 17:00 Uhr. Autoplätze ab 4 m.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_koeln",
    waterAuthorityKey: null,
    landownerKey: "suedbruecke_flaechen",
  },
  {
    key: "rudolfplatz",
    name: null,
    publicPlace: "auf dem Rudolfplatz in der Kölner Innenstadt",
    kind: "municipal",
    street: "Rudolfplatz",
    postalCode: "50674",
    city: "Köln",
    lat: 50.9365,
    lng: 6.9389,
    accessInfo: "Geöffnet 10–18 Uhr. Parkhäuser in der Umgebung, KVB-Haltestelle Rudolfplatz.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_koeln",
    waterAuthorityKey: "wasser_koeln_standrohr",
    landownerKey: null,
  },
  {
    key: "rodenkirchen",
    name: null,
    publicPlace: "auf dem Maternusplatz in Köln-Rodenkirchen",
    kind: "municipal",
    street: "Maternusplatz",
    postalCode: "50996",
    city: "Köln",
    lat: 50.8893,
    lng: 6.9932,
    accessInfo:
      "Standaufbau am Samstag ab 17:00 Uhr und am Sonntag ab 07:00 Uhr. Tiefgarage Maternusplatz.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_koeln",
    waterAuthorityKey: "wasser_koeln_standrohr",
    landownerKey: null,
  },
  {
    key: "kerpen",
    name: "Kerpen Innenstadt",
    publicPlace: "in der Kerpener Innenstadt rund um den Stiftsplatz",
    kind: "municipal",
    street: "Stiftsplatz",
    postalCode: "50171",
    city: "Kerpen",
    lat: 50.8697,
    lng: 6.6964,
    accessInfo:
      "Anlieferung über die Stiftsstraße. Strom aus den Verteilerkästen der Stadt. Beim Trödelmarkt auch Filzengraben, Schulstraße, Schulhof, Alte Landstraße und die Parkplätze P1/P2.",
    zones: ["Stiftsplatz", "Stiftsstraße", "Filzengraben", "Schulhof"],
    cityAuthorityKey: "ordnungsamt_kerpen",
    waterAuthorityKey: "wasser_kerpen_standrohr",
    landownerKey: null,
  },
  {
    key: "hoffnungsthal",
    name: null,
    publicPlace: "auf der Hauptstraße in Rösrath-Hoffnungsthal beim Stadtfest Kunst&Klaaf",
    kind: "municipal",
    street: "Hauptstraße",
    postalCode: "51503",
    city: "Rösrath",
    lat: 50.8828,
    lng: 7.1625,
    accessInfo:
      "Parkverbot 96 Stunden vorher aufstellen. Verkehrssicherung ab 09:00 Uhr nach Abnahme durch die Feuerwehr.",
    zones: ["Hauptstraße", "Festplätze"],
    cityAuthorityKey: "ordnungsamt_roesrath",
    waterAuthorityKey: "wasser_roesrath_standrohr",
    landownerKey: null,
  },
  {
    key: "bonn",
    name: null,
    publicPlace: "auf dem Friedensplatz in Bonn",
    kind: "municipal",
    street: "Friedensplatz",
    postalCode: "53111",
    city: "Bonn",
    lat: 50.7355,
    lng: 7.0965,
    accessInfo: "Aufbau sonntags ab 07:00 Uhr, geöffnet 11–17 Uhr.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_bonn",
    waterAuthorityKey: null,
    landownerKey: null,
  },
  {
    key: "siegburg",
    name: null,
    publicPlace: "auf dem Marktplatz in Siegburg",
    kind: "municipal",
    street: "Marktplatz",
    postalCode: "53721",
    city: "Siegburg",
    lat: 50.7975,
    lng: 7.2055,
    accessInfo:
      "Anfahrt über die Annostraße. Aufbau 07–09 Uhr, Abbau ab 18 Uhr. Parken Mühlentorplatz, Parkhaus am Herrengarten (bis 1,90 m), Tiefgarage S-Carré.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_siegburg",
    waterAuthorityKey: null,
    landownerKey: null,
  },
  {
    key: "bad-honnef",
    name: null,
    publicPlace: "auf der Hauptstraße in Bad Honnef",
    kind: "municipal",
    street: "Hauptstraße",
    postalCode: "53604",
    city: "Bad Honnef",
    lat: 50.6445,
    lng: 7.2265,
    accessInfo:
      "Navi: Hauptstraße 44. Aufbau 07–09 Uhr, Abbau ab 18 Uhr. Parken Rathausplatz, Luisenstraße, Kirchstraße, Am Saynschen Hof.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_bad_honnef",
    waterAuthorityKey: null,
    landownerKey: null,
  },
  {
    key: "linz",
    name: "Linz am Rhein – Altstadt und Viadukte",
    publicPlace: "in der Altstadt von Linz am Rhein und unter den Viadukten",
    kind: "municipal",
    street: "Marktplatz",
    postalCode: "53545",
    city: "Linz am Rhein",
    lat: 50.5703,
    lng: 7.2838,
    accessInfo:
      "Hinterer Bereich günstiger. Die Viadukt-Bögen (1–39) werden ganz oder halb vermietet, Leihstand dazu je 30 €.",
    zones: ["Altstadt", "Viadukte"],
    cityAuthorityKey: "ordnungsamt_linz",
    waterAuthorityKey: null,
    landownerKey: null,
  },
  {
    key: "duisburg",
    name: null,
    publicPlace: "in der Fußgängerzone auf der Königstraße in Duisburg",
    kind: "municipal",
    street: "Königstraße",
    postalCode: "47051",
    city: "Duisburg",
    lat: 51.4333,
    lng: 6.7652,
    accessInfo:
      "Kfz-Kennzeichen bei der Anmeldung angeben. Einfahrt über die Landgerichtsstraße: Donnerstag 18–20 Uhr und am Markttag 06–09 Uhr, Platz bis 09:00 Uhr einnehmen. Parkhaus Duisburger Freiheit (P3).",
    zones: null,
    cityAuthorityKey: "ordnungsamt_duisburg",
    waterAuthorityKey: null,
    landownerKey: null,
  },
  {
    key: "bad-muenstereifel",
    name: "Bad Münstereifel – Fußgängerzone",
    publicPlace: "in der Fußgängerzone von Bad Münstereifel",
    kind: "municipal",
    street: "Orchheimer Straße",
    postalCode: "53902",
    city: "Bad Münstereifel",
    lat: 50.5535,
    lng: 6.7635,
    accessInfo:
      "Fahrzeugeinlass am Markttag 06:00–08:30 Uhr, Platz bis 09:00 Uhr einnehmen. Parken am Bahnhof, unter der Brücke am Werther Tor oder am Outlet-Parkplatz.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_bad_muenstereifel",
    waterAuthorityKey: null,
    landownerKey: null,
  },
  {
    key: "kornelimuenster",
    name: null,
    publicPlace: "im historischen Ortskern von Aachen-Kornelimünster rund um den Korneliusmarkt",
    kind: "municipal",
    street: "Korneliusmarkt",
    postalCode: "52076",
    city: "Aachen",
    lat: 50.7268,
    lng: 6.1775,
    accessInfo: "Stände nur für Mi–Do, Fr–So oder alle fünf Tage buchbar, keine einzelnen Tage.",
    zones: null,
    cityAuthorityKey: "ordnungsamt_aachen",
    waterAuthorityKey: null,
    landownerKey: null,
  },
];

/** Zone names for venues without named zones. */
export const ZONE_NAMES: readonly string[] = [
  "Nordseite",
  "Südseite",
  "Mittelgang",
  "Randstreifen",
];
