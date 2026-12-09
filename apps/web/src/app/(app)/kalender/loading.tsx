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
            <Skeleton className="h-6 w-40 max-w-full" />
            <Skeleton className="w-64 max-w-full" />
          </div>
          <Skeleton className="h-9 w-36 rounded-lg" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Skeleton className="h-8 w-8 rounded-lg" />
            <Skeleton className="h-8 w-36 rounded-lg" />
            <Skeleton className="h-8 w-8 rounded-lg" />
          </div>
          <Skeleton className="h-8 w-44 rounded-lg" />
        </div>
        <Panel>
          <div className="grid grid-cols-7 divide-x divide-y divide-border-subtle">
            {[
              0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
              24, 25, 26, 27,
            ].map((day) => (
              <div key={day} className="flex min-h-24 flex-col gap-2 p-2">
                <Skeleton className="h-3 w-6" />
                {day % 3 === 0 && <Skeleton className="h-5 w-4/5 rounded" />}
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </Page>
  );
}
