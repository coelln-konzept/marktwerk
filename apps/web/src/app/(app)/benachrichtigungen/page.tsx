import { redirect } from "next/navigation";

/** Retired notification center: Übersicht is the single source of truth. */
export default function NotificationsRedirectPage() {
  redirect("/");
}
