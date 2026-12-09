import { getTranslations } from "next-intl/server";
import { Page } from "@/components/shell/page";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/states";

export default async function Loading() {
  const t = await getTranslations("states");
  return (
    <Page wide crumbs={[{ label: t("loading") }]}>
      <div className="flex flex-col gap-6" aria-busy="true">
        <p role="status" className="sr-only">
          {t("loading")}
        </p>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-6 w-56 max-w-full" />
            <Skeleton className="w-80 max-w-full" />
          </div>
          <Skeleton className="h-9 w-36 rounded-lg" />
        </div>
        <div className="flex flex-wrap items-center gap-4 border-b pb-2">
          {[0, 1, 2, 3, 4].map((tab) => (
            <Skeleton key={tab} className="h-5 w-24" />
          ))}
        </div>
        <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <Panel>
            <ul className="flex flex-col divide-y divide-border-subtle">
              {[0, 1, 2, 3, 4].map((item) => (
                <li key={item} className="flex items-center gap-2.5 px-3 py-2.5">
                  <Skeleton className="size-2.5 shrink-0 rounded-full" />
                  <Skeleton className="h-3.5 flex-1" />
                </li>
              ))}
            </ul>
          </Panel>
          <Panel>
            <ul className="flex flex-col divide-y divide-border-subtle">
              {[0, 1, 2, 3, 4, 5].map((row) => (
                <li key={row} className="flex items-center gap-3 px-4 py-3">
                  <Skeleton className="h-3.5 w-28 shrink-0" />
                  <Skeleton className="h-6 w-24 rounded-full" />
                  <Skeleton className="h-6 w-24 rounded-full" />
                  <Skeleton className="hidden h-6 w-24 rounded-full sm:block" />
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </Page>
  );
}
