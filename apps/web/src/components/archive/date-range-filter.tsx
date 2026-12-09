"use client";

import { useRef } from "react";
import { DateField } from "@/components/ui/date-field";

/**
 * "Von … bis …" in a GET filter form (Archiv › Aktivität): two date fields that apply as soon as a date is
 * set or cleared. The submit goes through the form, so its `AutoSubmitSelect` turns it into a client-side
 * navigation and the other filters stay as the form has them.
 */
export function DateRangeFilter({
  from,
  to,
  fromLabel,
  toLabel,
}: {
  /** The URL's days ("YYYY-MM-DD"). */
  from?: string;
  to?: string;
  fromLabel: string;
  toLabel: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // After the field's own render, so its hidden input already holds the new day.
  const apply = () => {
    setTimeout(() => ref.current?.closest("form")?.requestSubmit(), 0);
  };
  return (
    <div ref={ref} className="flex flex-wrap items-start gap-2">
      <div className="flex flex-col gap-1">
        <label className="font-medium text-muted-foreground text-tiny" htmlFor="von">
          {fromLabel}
        </label>
        <DateField
          id="von"
          name="von"
          defaultValue={from ?? null}
          max={to}
          onValueChange={apply}
          className="w-48"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="font-medium text-muted-foreground text-tiny" htmlFor="bis">
          {toLabel}
        </label>
        <DateField
          id="bis"
          name="bis"
          defaultValue={to ?? null}
          min={from}
          onValueChange={apply}
          className="w-48"
        />
      </div>
    </div>
  );
}
