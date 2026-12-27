"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useTheme } from "next-themes";
import { signOut } from "@/lib/auth-client";
import { useBilling } from "@/hooks/useBilling";
import { useTransactions } from "@/hooks/useTransactions";
import BrandLogo from "@/components/BrandLogo";
import UploadPDFModal from "./UploadPDFModal";
import AddTransactionsModal from "./AddTransactionsModal";
import { downloadExport } from "@/lib/csv-import";

type NavItem = {
  id: string;
  label: string;
  href: string;
  icon: React.ReactNode;
};

const mainNav: NavItem[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    href: "/",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </svg>
    ),
  },
  {
    id: "transactions",
    label: "Transactions",
    href: "/transactions",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M3 7h18M3 12h18M3 17h18" />
      </svg>
    ),
  },
  {
    id: "analytics",
    label: "Analytics",
    href: "/analytics",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      </svg>
    ),
  },
  {
    id: "reports",
    label: "Reports",
    href: "/reports",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="8" y1="13" x2="16" y2="13" />
        <line x1="8" y1="17" x2="16" y2="17" />
      </svg>
    ),
  },
  {
    id: "billing",
    label: "Billing",
    href: "/billing",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="2" y="5" width="20" height="14" rx="2" />
        <line x1="2" y1="10" x2="22" y2="10" />
      </svg>
    ),
  },
];

type ToolItem = {
  id: string;
  label: string;
  icon: React.ReactNode;
};

const toolsNav: ToolItem[] = [
  {
    id: "upload",
    label: "Upload PDF / CSV",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="17 8 12 3 7 8" />
        <line x1="12" y1="3" x2="12" y2="15" />
      </svg>
    ),
  },
  {
    id: "add-manual",
    label: "Add Manually",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <line x1="12" y1="5" x2="12" y2="19" />
        <line x1="5" y1="12" x2="19" y2="12" />
      </svg>
    ),
  },
  {
    id: "export",
    label: "Export Data",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="7 10 12 15 17 10" />
        <line x1="12" y1="15" x2="12" y2="3" />
      </svg>
    ),
  },
];

/** Dot colours for the Latest Access rows, newest first. */
const RECENT_DOTS = ["#36B76B", "#F4A13A", "#9CA3AF"];

/** How many recent statements the Latest Access rail lists. */
const RECENT_LIMIT = 3;

interface Props {
  session: { user?: { name?: string; email?: string } };
  /** Whether the slide-in menu is showing. Has no effect from `lg` up. */
  open: boolean;
  onClose: () => void;
  /** Gets focus back when the slide-in menu closes. */
  menuButtonRef: React.RefObject<HTMLButtonElement | null>;
}

/** Tailwind's `lg`, where the menu stops sliding in and always shows. */
const DESKTOP = "(min-width: 64rem)";

export default function LeftSidebar({ session, open, onClose, menuButtonRef }: Props) {
  const pathname = usePathname();
  const { theme, setTheme } = useTheme();
  const darkMode = theme === 'dark';
  const [showUpload, setShowUpload] = useState(false);
  const [showAddManual, setShowAddManual] = useState(false);
  const [exiting, setExiting] = useState(false);
  const { data: transactions = [], loading, loadFailed } = useTransactions();
  const { data: billing } = useBilling();
  const isDemo = billing?.plan === "demo";
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const menuButton = menuButtonRef.current;
    closeButtonRef.current?.focus({ preventScroll: true });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    // Widening past the breakpoint (rotating a tablet, say) has to close the
    // menu, or the page would stay inert with nothing on screen to close.
    const desktop = window.matchMedia(DESKTOP);
    document.addEventListener("keydown", onKeyDown);
    desktop.addEventListener("change", onClose);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      desktop.removeEventListener("change", onClose);
      menuButton?.focus({ preventScroll: true });
    };
  }, [open, onClose, menuButtonRef]);

  // GET /api/transactions already returns statements newest-first, so the head
  // of the list is the most recent uploads.
  const recentStatements = transactions.slice(0, RECENT_LIMIT);

  /**
   * Deletes the sandbox before leaving, rather than just dropping the session.
   * A signed-out sandbox can never be signed back into, so leaving it behind
   * only holds a slot against the active-sandbox ceiling until the cron sweep.
   * Navigates with a full page load so no cached query data survives.
   */
  const handleExitDemo = async () => {
    setExiting(true);
    try {
      const res = await fetch("/api/demo/exit", { method: "POST" });
      if (!res.ok) throw new Error(`exit failed: ${res.status}`);
    } catch (error) {
      // The purge is what ends the session, so if it failed the session is
      // still live and navigating to /login would only bounce back through
      // middleware — the button would look like it did nothing. Fall back to
      // an ordinary sign-out; the sweep will collect the sandbox later.
      console.error(error);
      await signOut();
    }
    window.location.href = "/login";
  };

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <>
      {/* Dimmed page behind the slide-in menu. Above the chat button's z-50. */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-[60] bg-black/40 transition-opacity duration-200 motion-reduce:transition-none lg:hidden ${
          open ? "" : "pointer-events-none opacity-0"
        }`}
      />

      <aside
        id="main-menu"
        aria-label="Menu"
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        // From lg up: h-full, not h-screen, because the sidebar sits inside a row
        // that the demo banner shortens by its own height. At 100vh it overflowed
        // that row and the parent's overflow-hidden clipped the bottom of this
        // column — which put Sign Out / Exit demo off-screen with no way to
        // scroll to it.
        //
        // Below lg: a slide-in panel that scrolls as a whole. While closed it is
        // `invisible` so Tab skips it. Visibility is only animated on the way out;
        // animating it on the way in leaves the panel unfocusable at first.
        className={`fixed inset-y-0 left-0 z-[60] flex w-[220px] shrink-0 flex-col overflow-y-auto duration-200 motion-reduce:transition-none lg:visible lg:static lg:z-auto lg:h-full lg:translate-none lg:overflow-visible lg:transition-none ${
          open ? "transition-[translate]" : "invisible -translate-x-full transition-[translate,visibility]"
        }`}
        style={{ borderRight: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
      >
        {/* Logo */}
        <div
          className="sticky top-0 z-10 flex items-center justify-between py-5 pl-5 pr-3 lg:static lg:pr-5"
          style={{ backgroundColor: "var(--surface)" }}
        >
          <BrandLogo />
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="-my-1 flex h-10 w-10 items-center justify-center rounded-lg lg:hidden"
            style={{ color: "var(--text-secondary)" }}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {/* Nav groups */}
        <div className="grow shrink-0 px-3 pb-3 lg:shrink lg:basis-0 lg:overflow-y-auto">
          {/* Main Menu */}
          <div className="mb-4">
            <p
              className="px-3 mb-1"
              style={{ fontSize: "10px", fontWeight: 600, color: "var(--text-tertiary)", letterSpacing: "0.06em", textTransform: "uppercase" }}
            >
              Main Menu
            </p>
            {mainNav.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={onClose}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-all duration-150 group"
                  style={{
                    fontSize: "13px",
                    fontWeight: active ? 500 : 400,
                    color: active ? "#36B76B" : "var(--text-secondary)",
                    backgroundColor: active ? "rgba(54,183,107,0.08)" : "transparent",
                    textDecoration: "none",
                    display: "flex",
                  }}
                  onMouseEnter={(e) => {
                    if (!active) (e.currentTarget as HTMLAnchorElement).style.backgroundColor = "var(--surface-hover)";
                  }}
                  onMouseLeave={(e) => {
                    if (!active) (e.currentTarget as HTMLAnchorElement).style.backgroundColor = "transparent";
                  }}
                >
                  <span style={{ color: active ? "#36B76B" : "var(--text-tertiary)" }}>{item.icon}</span>
                  {item.label}
                </Link>
              );
            })}
          </div>

          {/* Tools */}
          <div className="mb-4">
            <p
              className="px-3 mb-1"
              style={{ fontSize: "10px", fontWeight: 600, color: "var(--text-tertiary)", letterSpacing: "0.06em", textTransform: "uppercase" }}
            >
              Tools
            </p>
            {toolsNav.map((item) => (
              <button
                key={item.id}
                // Without loaded data an export would save an empty file.
                disabled={item.id === "export" && (loading || loadFailed)}
                onClick={() => {
                  onClose();
                  if (item.id === "upload") setShowUpload(true);
                  else if (item.id === "add-manual") setShowAddManual(true);
                  else downloadExport(transactions);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-60"
                style={{ fontSize: "13px", fontWeight: 400, color: "var(--text-secondary)", backgroundColor: "transparent" }}
                onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "var(--surface-hover)")}
                onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent")}
              >
                <span style={{ color: "var(--text-tertiary)" }}>{item.icon}</span>
                {item.label}
              </button>
            ))}
          </div>

          {/* Latest Access */}
          <div>
            <p
              className="px-3 mb-1"
              style={{ fontSize: "10px", fontWeight: 600, color: "var(--text-tertiary)", letterSpacing: "0.06em", textTransform: "uppercase" }}
            >
              Latest Access
            </p>
            {recentStatements.length === 0 ? (
              <p className="px-3 py-2" style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>
                {loadFailed ? "Couldn't load your statements" : loading ? "Loading..." : "No statements yet"}
              </p>
            ) : (
              recentStatements.map((statement, i) => (
                <Link
                  key={statement.id}
                  href="/reports"
                  onClick={onClose}
                  // Statement names are user-supplied and routinely longer than a
                  // 220px rail, so the row truncates and carries the full name as
                  // its tooltip rather than wrapping or overflowing.
                  title={statement.transaction_name}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left transition-all duration-150"
                  style={{ fontSize: "13px", color: "var(--text-secondary)", backgroundColor: "transparent" }}
                  onMouseEnter={(e) => ((e.currentTarget as HTMLAnchorElement).style.backgroundColor = "var(--surface-hover)")}
                  onMouseLeave={(e) => ((e.currentTarget as HTMLAnchorElement).style.backgroundColor = "transparent")}
                >
                  <svg width="8" height="8" viewBox="0 0 8 8" className="shrink-0">
                    <circle cx="4" cy="4" r="3" fill={RECENT_DOTS[i] ?? RECENT_DOTS[RECENT_DOTS.length - 1]} />
                  </svg>
                  <span className="truncate">{statement.transaction_name}</span>
                </Link>
              ))
            )}
          </div>
        </div>

        {/* Bottom section */}
        <div style={{ borderTop: "1px solid var(--border-base)" }} className="px-3 py-3">
          {/* User info */}
          <div className="px-3 py-2 mb-1">
            <p style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-primary)" }} className="truncate">
              {session?.user?.name || session?.user?.email}
            </p>
            <p style={{ fontSize: "11px", color: "var(--text-tertiary)" }} className="truncate">
              {/* The generated temp-…@demo.invalid address is machinery, not
                  identity — it tells a demo visitor nothing and looks like a bug. */}
              {isDemo ? "Demo account" : session?.user?.email}
            </p>
          </div>

          {/* Dark mode toggle */}
          <button
            onClick={() => setTheme(darkMode ? 'light' : 'dark')}
            className="w-full flex items-center justify-between px-3 py-2 rounded-lg transition-all"
            style={{ fontSize: "13px", color: "var(--text-secondary)" }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "var(--surface-hover)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent")}
          >
            <div className="flex items-center gap-2.5">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
              Dark Mode
            </div>
            <div
              className="relative transition-all duration-300"
              style={{
                width: "32px", height: "18px", borderRadius: "9px",
                backgroundColor: darkMode ? "#36B76B" : "var(--border-base)",
              }}
            >
              <div
                className="absolute top-1 transition-all duration-300"
                style={{
                  width: "10px", height: "10px", borderRadius: "50%",
                  backgroundColor: "var(--surface)",
                  left: darkMode ? "18px" : "4px",
                }}
              />
            </div>
          </button>

          {/* Help */}
          <button
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-all"
            style={{ fontSize: "13px", color: "var(--text-secondary)" }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "var(--surface-hover)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent")}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            Help & Support
          </button>

          {/* Sign out — or, in a sandbox, tear the sandbox down entirely */}
          <button
            onClick={isDemo ? handleExitDemo : () => signOut()}
            disabled={exiting}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-all disabled:opacity-60"
            style={{ fontSize: "13px", color: "#EF4444" }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "#FEF2F2")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent")}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
            {isDemo ? (exiting ? "Ending demo…" : "Exit demo") : "Sign Out"}
          </button>
        </div>
      </aside>

      {/* Outside the menu, or they would be hidden and slide away with it. */}
      {showUpload && (
        <UploadPDFModal onClose={() => setShowUpload(false)} />
      )}

      {showAddManual && (
        <AddTransactionsModal onClose={() => setShowAddManual(false)} />
      )}
    </>
  );
}
