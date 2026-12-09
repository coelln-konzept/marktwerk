"use client";

import { Popover } from "@base-ui/react/popover";
import { MARKET_COLORS } from "@marktwerk/core";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useState } from "react";
import { OptionalMark } from "@/components/ui/label";
import { marketColorClass } from "@/components/ui/market-marker";
import { cn } from "@/lib/utils";

/**
 * The market colour (optional), as one compact field: a select-like button showing the current swatch and
 * its name. It opens a popover with the swatches plus "Keine Farbe"; a line under them says which active
 * markets already use the hovered/focused (else the chosen) colour, so a new colour can be told apart from
 * the others (CF9-4). `usage` maps a colour key to the market names using it; every swatch also names them
 * in its tooltip and label.
 */
export function MarketColorPicker({
  name,
  value,
  onChange,
  usage,
  error,
}: {
  /** Radio group name; unique per form. */
  name: string;
  value: string | null;
  onChange: (value: string | null) => void;
  usage: Record<string, string[]>;
  error?: ReactNode;
}) {
  const t = useTranslations("templates.form.color");
  const uid = useId();
  const labelId = `${uid}-label`;
  const errorId = `${uid}-error`;
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  const colourName = (key: string) => t(`names.${key}` as never);
  const label = (key: string) => {
    const users = usage[key] ?? [];
    return users.length > 0
      ? t("usedBy", { name: colourName(key), markets: users.join(", ") })
      : t("free", { name: colourName(key) });
  };
  const choose = (next: string | null) => {
    onChange(next);
    setOpen(false);
  };
  const shown = preview ?? value;
  const current = value ? colourName(value) : t("none");

  return (
    <div className="flex flex-col gap-1.5 sm:col-span-2">
      <span id={labelId} className="flex gap-2 font-medium text-small">
        {t("legend")}
        <OptionalMark />
      </span>
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setPreview(null);
        }}
      >
        <Popover.Trigger
          aria-describedby={error ? errorId : undefined}
          aria-label={`${t("legend")}: ${current}`}
          className="inline-flex min-h-(--control-h) w-fit min-w-44 cursor-pointer items-center gap-2 rounded-lg border border-input bg-card px-3 py-1 text-small hover:bg-hover focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-1"
        >
          <span
            aria-hidden
            className={cn(
              "size-4 shrink-0 rounded",
              value ? marketColorClass(value) : "border border-input border-dashed bg-transparent",
            )}
          />
          <span className={cn("flex-1 text-left", !value && "text-muted-foreground")}>
            {current}
          </span>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" sideOffset={6} className="z-50">
            <Popover.Popup className="w-[min(300px,calc(100vw-24px))] rounded-xl border bg-popover p-3 text-popover-foreground shadow-pop outline-hidden">
              <div
                role="radiogroup"
                aria-labelledby={labelId}
                className="flex flex-wrap gap-2"
                onMouseLeave={() => setPreview(null)}
              >
                {MARKET_COLORS.map((key) => (
                  <label key={key} className="cursor-pointer" onMouseEnter={() => setPreview(key)}>
                    <input
                      type="radio"
                      name={name}
                      value={key}
                      checked={value === key}
                      onChange={() => choose(key)}
                      onClick={() => value === key && setOpen(false)}
                      onFocus={() => setPreview(key)}
                      className="peer sr-only"
                      aria-label={label(key)}
                    />
                    <span
                      aria-hidden
                      title={label(key)}
                      className={`block size-7 rounded-md ${marketColorClass(key)} ring-offset-2 ring-offset-popover peer-checked:ring-2 peer-checked:ring-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-ring`}
                    />
                  </label>
                ))}
              </div>
              <p className="mt-2.5 mb-0 min-h-[2lh] text-muted-foreground text-tiny">
                {shown ? label(shown) : null}
              </p>
              <label className="mt-1 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-muted-foreground text-small hover:bg-hover has-checked:bg-selected has-checked:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-ring">
                <input
                  type="radio"
                  name={name}
                  value=""
                  checked={value === null}
                  onChange={() => choose(null)}
                  className="sr-only"
                />
                {t("none")}
              </label>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {error && <div id={errorId}>{error}</div>}
    </div>
  );
}
