"use client";

import { useTranslations } from "next-intl";
import { NETWORK_ERROR } from "@/lib/call-action";

/** Text for an error code from the venue services (or a client-side check). */
export function useErrorText() {
  const t = useTranslations("venues.manage.errors");
  const tErrors = useTranslations("errors");
  return (code: string) =>
    code === NETWORK_ERROR
      ? tErrors("network")
      : t.has(code as never)
        ? t(code as never)
        : t("generic");
}

/** The form field an error code belongs to, so it can be marked and focused. */
export function fieldOfVenueError(code: string): string | null {
  switch (code) {
    case "invalid_name":
      return "venue-name";
    case "invalid_kind":
      return "venue-kind";
    case "invalid_street":
      return "venue-street";
    case "invalid_postal_code":
      return "venue-postal";
    case "invalid_city":
      return "venue-city";
    case "invalid_bundesland":
      return "venue-bundesland";
    case "invalid_access_info":
      return "venue-access";
    case "invalid_capacity":
      return "venue-capacity";
    case "invalid_coordinates":
    case "invalid_lat":
    case "lat_missing":
      return "venue-lat";
    case "invalid_lng":
    case "lng_missing":
      return "venue-lng";
    case "invalid_landowner":
    case "landowner_kind":
    case "landowner_kind_other":
      return "venue-landowner";
    default:
      return null;
  }
}
