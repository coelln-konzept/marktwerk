import { Skeleton } from "@/components/ui/states";

/** Loading state shaped like the Checkliste: filter pills and phase groups with stacked task rows. */
export function BoardSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-8 w-44 rounded-lg" />
        <Skeleton className="h-8 w-24 rounded-full" />
        <Skeleton className="h-8 w-20 rounded-full" />
        <Skeleton className="h-8 w-28 rounded-full" />
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        {[0, 1].map((phase) => (
          <div key={phase} className="border-border-subtle border-t first:border-t-0">
            <div className="flex items-center justify-between border-border-subtle border-b bg-surface-2 px-4 py-2.5">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-3.5 w-20" />
            </div>
            {[0, 1, 2, 3].map((row) => (
              <div
                key={row}
                className="flex items-center gap-3 border-border-subtle border-b px-3 py-2.5 last:border-b-0"
              >
                <Skeleton className="size-4 rounded-full" />
                <Skeleton className="h-4 flex-1 max-w-md" />
                <Skeleton className="hidden h-3.5 w-20 sm:block" />
                <Skeleton className="hidden h-3.5 w-16 sm:block" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
