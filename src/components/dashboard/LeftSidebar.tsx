"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useTheme } from "next-themes";
import { signOut } from "@/lib/auth-client";
import { useBilling } from "@/hooks/useBilling";
import { useTransactions, type SavedTransaction } from "@/hooks/useTransactions";
import UploadPDFModal from "./UploadPDFModal";
import AddTransactionsModal from "./AddTransactionsModal";
import { neutralizeCsvFormula } from "@/lib/utils";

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
    label: "Upload PDF",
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
}

function exportTransactionsCSV(transactions: SavedTransaction[]) {
  if (transactions.length === 0) return;

  const rows: string[][] = [["Statement", "Date", "Post Date", "Title", "Amount"]];
  for (const tx of transactions) {
    for (const item of tx.data) {
      rows.push([
        neutralizeCsvFormula(tx.transaction_name ?? ""),
        item.date ?? "",
        item.post ?? "",
        `"${neutralizeCsvFormula(item.title ?? "").replace(/"/g, '""')}"`,
        item.amount != null ? String(item.amount) : "",
      ]);
    }
  }

  const csv = rows.map((r) => r.join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `spendwise_export_${new Date().toISOString().split("T")[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function LeftSidebar({ session }: Props) {
  const pathname = usePathname();
  const { theme, setTheme } = useTheme();
  const darkMode = theme === 'dark';
  const [showUpload, setShowUpload] = useState(false);
  const [showAddManual, setShowAddManual] = useState(false);
  const [exiting, setExiting] = useState(false);
  const { data: transactions = [] } = useTransactions();
  const { data: billing } = useBilling();
  const isDemo = billing?.plan === "demo";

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
    <aside
      // h-full, not h-screen: the sidebar sits inside a row that the demo
      // banner shortens by its own height. At 100vh it overflowed that row and
      // the parent's overflow-hidden clipped the bottom of this column — which
      // put Sign Out / Exit demo off-screen with no way to scroll to it.
      className="flex flex-col h-full shrink-0"
      style={{ width: "220px", borderRight: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
    >
      {/* Logo */}
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div
          className="flex items-center justify-center shrink-0"
          style={{ width: "32px", height: "32px", borderRadius: "8px", backgroundColor: "#36B76B" }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
          </svg>
        </div>
        <span style={{ fontSize: "17px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.01em" }}>
          Spendwise
        </span>
      </div>

      {/* Nav groups */}
      <div className="flex-1 overflow-y-auto px-3 pb-3">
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
              onClick={() => {
                if (item.id === "upload") setShowUpload(true);
                else if (item.id === "add-manual") setShowAddManual(true);
                else exportTransactionsCSV(transactions);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left transition-all duration-150"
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
              No statements yet
            </p>
          ) : (
            recentStatements.map((statement, i) => (
              <Link
                key={statement.id}
                href="/reports"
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
            {isDemo ? "Temporary sandbox" : session?.user?.email}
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

      {showUpload && (
        <UploadPDFModal onClose={() => setShowUpload(false)} />
      )}

      {showAddManual && (
        <AddTransactionsModal onClose={() => setShowAddManual(false)} />
      )}
    </aside>
  );
}
