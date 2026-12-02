import { notFound } from "next/navigation";
import { isModuleHidden } from "@/lib/modules";

/** Module hidden for now (`lib/modules.ts`): `next.config.ts` rewrites every page below to the "noch nicht freigeschaltet" page (UX-D7); this 404 is only the fallback. */
export default function FinanceLayout({ children }: LayoutProps<"/finanzen">) {
  if (isModuleHidden("finance")) notFound();
  return children;
}
