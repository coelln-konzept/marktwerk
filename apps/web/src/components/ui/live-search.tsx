"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { cn } from "@/lib/utils";

/** How long typing pauses before the list follows (UX-038). */
const DEBOUNCE_MS = 300;

type LiveSearchProps = Omit<React.ComponentProps<"input">, "defaultValue" | "type" | "name"> & {
  /** The URL param the text goes to. */
  name?: string;
  /** The URL's current value, as the page read it. A `standalone` field reads the param from the URL itself. */
  defaultValue?: string;
  /** Params a new search drops (the page number, an open Vorschau): a new search starts on page 1. */
  resetKeys?: string[];
  /** Longer text is cut to this many characters before it goes into the URL. */
  maxQueryLength?: number;
  /**
   * Submit the surrounding GET form instead of writing the param into the URL (the form needs an
   * `AutoSubmitSelect`, which turns the submit into a client-side `router.replace`). The URL then holds
   * exactly the form's fields; `resetKeys` and `maxQueryLength` do not apply.
   */
  submitForm?: boolean;
  /**
   * Render the field in its own GET form with a screen-reader label, for a list without a filter form
   * (Kontakte, Orte). `hidden` lists params the plain GET form must keep before the JavaScript has
   * loaded (the client path keeps all params anyway).
   */
  standalone?: {
    label: string;
    hidden?: Record<string, string | undefined>;
    className?: string;
  };
};

/**
 * The search field of a list whose filters live in the URL: the list follows while typing (300 ms after the
 * last key) and the text is written to `?q=` with `replace`, so it survives a reload and Back, can be linked,
 * and Back does not step through every letter. Enter applies at once. Other params stay; the ones in
 * `resetKeys` are dropped.
 *
 * Uncontrolled: when the URL's value changes from elsewhere ("Filter zurücksetzen", Back), the field takes
 * it over unless it has focus.
 */
export function LiveSearch({
  name = "q",
  defaultValue,
  resetKeys = ["seite", "vorschau"],
  maxQueryLength,
  submitForm = false,
  standalone,
  className,
  onKeyDown,
  ...props
}: LiveSearchProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlValue = (standalone ? searchParams.get(name) : defaultValue) ?? "";
  const ref = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // `submitForm`: the text the form was last submitted with, so an unchanged search is not sent again.
  const sent = useRef(urlValue.trim());
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    sent.current = urlValue.trim();
    // In `submitForm` mode the form's AutoSubmitSelect re-syncs the field.
    if (submitForm) return;
    const input = ref.current;
    if (input && document.activeElement !== input) input.value = urlValue;
  }, [urlValue, submitForm]);

  useEffect(() => () => clearTimeout(timer.current), []);

  function apply(text: string) {
    clearTimeout(timer.current);
    const params = new URLSearchParams(window.location.search);
    let value = text.trim();
    if (maxQueryLength !== undefined) value = value.slice(0, maxQueryLength);
    if ((params.get(name) ?? "") === value) return;
    if (value === "") params.delete(name);
    else params.set(name, value);
    for (const key of resetKeys) params.delete(key);
    const query = params.toString();
    startTransition(() =>
      router.replace((query ? `${pathname}?${query}` : pathname) as never, { scroll: false }),
    );
  }

  function submit(input: HTMLInputElement) {
    const value = input.value.trim();
    if (value === sent.current || !input.form) return;
    sent.current = value;
    input.form.requestSubmit();
  }

  const field = (
    <input
      {...props}
      ref={ref}
      id={standalone ? name : props.id}
      type="search"
      name={name}
      defaultValue={urlValue}
      aria-busy={submitForm || standalone ? undefined : pending || undefined}
      autoComplete="off"
      onChange={(event) => {
        const input = event.currentTarget;
        clearTimeout(timer.current);
        timer.current = setTimeout(
          () => (submitForm ? submit(input) : apply(input.value)),
          DEBOUNCE_MS,
        );
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          clearTimeout(timer.current);
          if (submitForm) {
            // The form submits itself (client-side, via its AutoSubmitSelect).
            sent.current = event.currentTarget.value.trim();
          } else {
            // A GET form would reload the page; apply the text client-side instead.
            event.preventDefault();
            apply(event.currentTarget.value);
          }
        }
        onKeyDown?.(event);
      }}
      className={cn(
        "min-h-(--control-h) rounded-lg border border-input bg-card px-3 placeholder:text-faint-foreground",
        standalone && "w-72 max-w-full",
        className,
      )}
    />
  );

  if (!standalone) return field;
  return (
    <form
      method="get"
      action={pathname}
      aria-busy={pending || undefined}
      className={standalone.className ?? "flex flex-wrap items-center gap-2"}
      onSubmit={(event) => {
        event.preventDefault();
        apply(ref.current?.value ?? "");
      }}
    >
      {Object.entries(standalone.hidden ?? {}).map(([key, v]) =>
        v ? <input key={key} type="hidden" name={key} value={v} /> : null,
      )}
      <label className="sr-only" htmlFor={name}>
        {standalone.label}
      </label>
      {field}
    </form>
  );
}
