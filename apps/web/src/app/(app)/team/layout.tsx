import { notFound } from "next/navigation";
import { isModuleHidden } from "@/lib/modules";

/** Module hidden for now (`lib/modules.ts`): `next.config.ts` rewrites every page below to the "noch nicht freigeschaltet" page (UX-D7); this 404 is only the fallback. */
export default function TeamLayout({ children }: LayoutProps<"/team">) {
  if (isModuleHidden("staffPlanning")) notFound();
  return children;
}
