import { getTranslations } from "next-intl/server";
import { Page } from "@/components/shell/page";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/states";

export default async function Loading() {
  const t = await getTranslations("states");
  return (
    <Page crumbs={[{ label: t("loading") }]}>
      <div className="flex flex-col gap-6" aria-busy="true">
        <p role="status" className="sr-only">
          {t("loading")}
        </p>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-6 w-48 max-w-full" />
            <Skeleton className="w-72 max-w-full" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 w-28 rounded-lg" />
            <Skeleton className="h-9 w-32 rounded-lg" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-9 w-64 max-w-full rounded-lg" />
          <Skeleton className="h-8 w-40 rounded-lg" />
          <Skeleton className="h-8 w-36 rounded-lg" />
        </div>
        <Panel>
          <ul className="flex flex-col divide-y divide-border-subtle">
            {[0, 1, 2, 3, 4, 5, 6].map((row) => (
              <li key={row} className="flex items-center gap-3 px-4 py-3">
                <Skeleton className="size-3 shrink-0 rounded-full" />
                <Skeleton className="h-3.5 w-24 shrink-0" />
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="ml-auto hidden h-5 w-20 rounded-full sm:block" />
                <Skeleton className="hidden h-5 w-20 rounded-full md:block" />
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </Page>
  );
}
