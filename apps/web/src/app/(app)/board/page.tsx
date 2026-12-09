import { redirect } from "next/navigation";

/** Retired global Kanban board: redirect to Übersicht. */
export default function BoardPage() {
  redirect("/");
}
