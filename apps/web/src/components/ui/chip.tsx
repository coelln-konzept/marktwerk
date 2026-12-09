import Link from "next/link";
import type * as React from "react";
import { cn } from "@/lib/utils";

const tabBase =
  "-mb-px inline-flex min-h-9 tap:min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-3 py-2 font-medium text-muted-foreground text-small transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 aria-[current=true]:border-primary aria-[current=true]:text-foreground";

const toggleBase =
  "inline-flex min-h-8 tap:min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg border border-input bg-card px-2.5 py-1 font-medium text-muted-foreground text-small transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-[current=true]:border-primary/40 aria-[current=true]:bg-accent-soft aria-[current=true]:text-accent-soft-foreground";

function Count({ value }: { value: number }) {
  return (
    <span className="tabular text-tiny opacity-65 in-aria-[current=true]:opacity-85">{value}</span>
  );
}

/**
 * URL-driven filter option (replaces the history entry so trying filters does not fill Back, UX-065).
 * Default `variant="tab"` renders a quiet underline tab with a muted tabular count; `variant="toggle"`
 * renders a soft-tinted boolean toggle or removable active facet.
 */
export function FilterChip({
  href,
  active,
  count,
  title,
  variant = "tab",
  children,
  className,
}: {
  href: string;
  active?: boolean;
  count?: number;
  /** Tooltip with the definition of the option. */
  title?: string;
  variant?: "tab" | "toggle";
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href as never}
      replace
      scroll={false}
      aria-current={active ? "true" : undefined}
      title={title}
      className={cn(variant === "toggle" ? toggleBase : tabBase, className)}
    >
      {children}
      {count !== undefined && <Count value={count} />}
    </Link>
  );
}
