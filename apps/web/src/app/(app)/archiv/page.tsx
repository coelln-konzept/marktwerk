import { redirect } from "next/navigation";
import { ARCHIVE_PATHS } from "@/components/archive/archive-frame";

/** `/archiv` opens the global document vault first. */
export default function ArchivePage(): never {
  redirect(ARCHIVE_PATHS.documents as never);
}
