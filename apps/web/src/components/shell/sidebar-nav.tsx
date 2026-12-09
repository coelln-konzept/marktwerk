"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { useShell } from "./shell-context";

export type NavEntry = {
  href: string;
  label: string;
  icon: React.ReactNode;
  badge?: number;
  /** Spoken explanation of the badge (what the number counts). */
  badgeLabel?: string;
  /** Further pages that belong to this entry (it is marked current there too), e.g. a market's Vorlage. */
  also?: string[];
  /** Pages under `href` that belong to another entry (Einstellungen → Bibliothek is "Märkte & Vorlagen"). */
  except?: string[];
};

/** A collapsible group of less frequent entries (Stammdaten). */
export type NavGroup = {
  label: string;
  items: NavEntry[];
  defaultOpen: boolean;
  /** Spoken on the collapsed group when the current page is inside it. */
  activeLabel: string;
};

const DESKTOP = "(min-width: 1024px)";

/** From 1024 px the sidebar is a fixed column; below that it is a panel over the page. */
function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(DESKTOP);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(DESKTOP).matches,
    () => true,
  );
}

/** Focusable, visible controls of the panel, for the focus trap. */
function tabStops(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")].filter(
    (el) => el.getClientRects().length > 0 && el.tabIndex >= 0,
  );
}

function isUnder(pathname: string, target: string) {
  // An entry may link with a query (Genehmigungen → its work list); the page is what counts.
  const href = target.split("?")[0] ?? target;
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

function isActive(pathname: string, item: NavEntry) {
  if (item.except?.some((path) => isUnder(pathname, path))) return false;
  return [item.href, ...(item.also ?? [])].some((path) => isUnder(pathname, path));
}

/** The icon of a link; it pulses while the page behind the link loads (so it must sit inside the Link). */
function NavIcon({ icon }: { icon: React.ReactNode }) {
  const { pending } = useLinkStatus();
  return (
    <span
      data-pending={pending ? "" : undefined}
      className={cn("inline-grid place-items-center", pending && "animate-pulse")}
    >
      {icon}
    </span>
  );
}

function NavLink({ item, pathname }: { item: NavEntry; pathname: string }) {
  const active = isActive(pathname, item);
  return (
    <Link
      href={item.href as never}
      aria-current={active ? "page" : undefined}
      title={item.badge && item.badgeLabel ? `${item.label}: ${item.badgeLabel}` : undefined}
      className={cn(
        "flex min-h-8 items-center gap-3 rounded-lg px-2 py-1 font-medium text-foreground-2 hover:bg-hover has-data-[pending]:bg-hover [&_svg]:size-4 [&_svg]:text-muted-foreground",
        active &&
          "bg-card font-semibold text-foreground shadow-[0_0_0_1px_var(--border)] [&_svg]:text-accent-soft-foreground",
      )}
    >
      <NavIcon icon={item.icon} />
      <span className="truncate">{item.label}</span>
      {item.badge ? (
        <span className="tabular ml-auto inline-grid h-5 min-w-5 place-items-center rounded-full bg-status-critical-dot px-1.5 font-bold text-[11px] text-on-critical">
          {item.badge}
          {item.badgeLabel && <span className="sr-only"> {item.badgeLabel}</span>}
        </span>
      ) : null}
    </Link>
  );
}

/**
 * Labelled module navigation. Fixed 232 px column from 1024 px; below that it slides in over the page
 * from the top bar's menu button (a dialog while open: focus moves in and stays, Esc closes and hands
 * focus back; inert while closed). The daily entries, then one collapsible group (Stammdaten) whose
 * state is remembered; it opens by itself when the current page is inside it. `bottom` entries
 * (Einstellungen) sit at the foot of the navigation, right above the profile menu (UX-D12).
 */
export function SidebarNav({
  brand,
  items,
  group,
  bottom = [],
  navLabel,
  closeLabel,
  hideLabel,
  footer,
}: {
  brand: string;
  items: NavEntry[];
  group: NavGroup | null;
  bottom?: NavEntry[];
  navLabel: string;
  closeLabel: string;
  /** The button at the top right: hides the sidebar on wide screens, closes it on phones. */
  hideLabel: string;
  footer: React.ReactNode;
}) {
  const pathname = usePathname();
  const { navOpen, setNavOpen, sidebarHidden, setSidebarHidden } = useShell();
  const groupId = useId();
  const isDesktop = useIsDesktop();
  const mobileOpen = navOpen && !isDesktop;
  const panelRef = useRef<HTMLDivElement>(null);
  const [peeking, setPeeking] = useState(false);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPeekTimers = () => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const schedulePeekOpen = () => {
    clearPeekTimers();
    openTimerRef.current = setTimeout(() => setPeeking(true), 150);
  };

  const schedulePeekClose = () => {
    clearPeekTimers();
    closeTimerRef.current = setTimeout(() => {
      // Keep the peeked sidebar open while its profile menu is open.
      if (panelRef.current?.querySelector("[role=menu]")) return;
      setPeeking(false);
    }, 180);
  };

  // Close mobile navigation and desktop hover-peek after navigating.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on route change only
  useEffect(() => {
    setNavOpen(false);
    setPeeking(false);
    clearPeekTimers();
  }, [pathname]);

  // Reset peek state whenever sidebar is pinned open or switches to mobile.
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears timers on state transition
  useEffect(() => {
    if (!sidebarHidden || !isDesktop) {
      setPeeking(false);
      clearPeekTimers();
    }
    return clearPeekTimers;
  }, [sidebarHidden, isDesktop]);

  // Opening the panel moves focus in and keeps it there; Esc or closing hands it back to the menu button.
  useEffect(() => {
    if (!mobileOpen) return;
    const panel = panelRef.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The panel is still `visibility: hidden` in this frame (it transitions in); focus the next one.
    const frame = requestAnimationFrame(() =>
      (panel?.querySelector<HTMLElement>("nav a") ?? panel)?.focus({ preventScroll: true }),
    );
    function onKey(event: KeyboardEvent) {
      // An open menu (profile) and a key it already used are not ours.
      if (event.defaultPrevented || document.querySelector("[role=menu]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setNavOpen(false);
      } else if (event.key === "Tab" && panel) {
        const stops = tabStops(panel);
        const first = stops[0];
        const last = stops.at(-1);
        const inside = panel.contains(document.activeElement);
        if (event.shiftKey && (document.activeElement === first || !inside)) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !inside)) {
          event.preventDefault();
          first?.focus();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [mobileOpen, setNavOpen]);

  return (
    <>
      {isDesktop && sidebarHidden && !peeking && (
        <div
          aria-hidden
          onMouseEnter={schedulePeekOpen}
          onMouseLeave={clearPeekTimers}
          className="fixed inset-y-0 left-0 z-30 hidden w-3 lg:block print:hidden"
        />
      )}
      {navOpen && (
        <button
          type="button"
          aria-label={closeLabel}
          tabIndex={-1}
          className="fixed inset-0 z-30 bg-scrim lg:hidden"
          onClick={() => setNavOpen(false)}
        />
      )}
      {/* A labelled complementary landmark (a dialog while the phone panel is open), so the logo row is inside a landmark too. */}
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: a dialog only while the phone panel is open */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only listens for clicks on the links inside it */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link fires the same click */}
      <div
        ref={panelRef}
        tabIndex={-1}
        inert={(!isDesktop && !navOpen) || (isDesktop && sidebarHidden && !peeking)}
        role={mobileOpen ? "dialog" : "complementary"}
        aria-modal={mobileOpen ? true : undefined}
        aria-label={navLabel}
        data-closed={navOpen ? undefined : ""}
        onMouseEnter={() => {
          if (isDesktop && sidebarHidden && peeking) clearPeekTimers();
        }}
        onMouseLeave={() => {
          if (isDesktop && sidebarHidden && peeking) schedulePeekClose();
        }}
        // A tap on the entry of the page already shown (or the logo on the Übersicht) changes no route, so the
        // route effect above never closes the phone panel: close it here (AU25).
        onClick={(event) => {
          const link = (event.target as Element).closest("a[href]");
          if (link instanceof HTMLAnchorElement) {
            if (link.pathname === window.location.pathname) setNavOpen(false);
            if (peeking) setPeeking(false);
          }
        }}
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-[232px] shrink-0 flex-col gap-0.5 border-sidebar-border border-r bg-sidebar px-2 py-3 text-sidebar-foreground transition-[transform,visibility] duration-200 ease-out focus:outline-none motion-reduce:transition-none max-lg:data-[closed]:invisible print:hidden",
          navOpen ? "translate-x-0" : "-translate-x-full",
          sidebarHidden
            ? peeking
              ? "lg:fixed lg:inset-y-0 lg:left-0 lg:h-svh lg:translate-x-0 lg:visible lg:shadow-overlay"
              : "lg:fixed lg:inset-y-0 lg:left-0 lg:h-svh lg:-translate-x-full lg:invisible"
            : "lg:sticky lg:top-0 lg:h-svh lg:translate-x-0",
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <Link
            href="/"
            className="flex items-center gap-2 px-2 pt-1 pb-4 font-bold text-[15px] tracking-tight"
          >
            <span className="grid size-6 place-items-center rounded-md bg-primary text-primary-foreground">
              <svg
                aria-hidden
                viewBox="0 0 16 16"
                className="size-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
              >
                <path d="M2.5 6.5 8 2.5l5.5 4v7h-11z" />
                <path d="M6 13.5V9.5h4v4" />
              </svg>
            </span>
            {brand}
          </Link>
          <button
            type="button"
            aria-label={hideLabel}
            title={hideLabel}
            data-sidebar-hide
            onClick={() => {
              if (window.matchMedia(DESKTOP).matches) {
                if (sidebarHidden) {
                  setSidebarHidden(false);
                  setPeeking(false);
                } else {
                  setSidebarHidden(true);
                  setPeeking(false);
                  // The button disappears with the sidebar: focus goes to its counterpart in the top bar.
                  requestAnimationFrame(() =>
                    document.querySelector<HTMLElement>("[data-sidebar-show]")?.focus(),
                  );
                }
              } else setNavOpen(false);
            }}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            {sidebarHidden && peeking ? (
              <PanelLeftOpen aria-hidden className="size-4" />
            ) : (
              <PanelLeftClose aria-hidden className="size-4" />
            )}
          </button>
        </div>
        <nav aria-label={navLabel} className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
          {items.map((item) => (
            <NavLink key={item.href} item={item} pathname={pathname} />
          ))}
          {group && group.items.length > 0 && (
            <div className="mt-3 flex flex-col gap-0.5 border-sidebar-border border-t pt-2.5">
              <div className="px-2 pb-1 font-medium text-muted-foreground text-tiny">
                {group.label}
              </div>
              <div id={groupId} className="flex flex-col gap-0.5">
                {group.items.map((item) => (
                  <NavLink key={item.href} item={item} pathname={pathname} />
                ))}
              </div>
            </div>
          )}
          {bottom.length > 0 && (
            <div className="mt-auto flex flex-col gap-0.5 pt-3">
              {bottom.map((item) => (
                <NavLink key={item.href} item={item} pathname={pathname} />
              ))}
            </div>
          )}
        </nav>
        <div className="border-sidebar-border border-t pt-2">{footer}</div>
      </div>
    </>
  );
}
