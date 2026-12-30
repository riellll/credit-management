"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { StatementGroup } from "@/services/transaction.service";
import { monthNumber, ownFunds, spendOf, spendByType, statementTypeLabel, type StatementType } from "@/lib/transactions";
import { plural } from "@/lib/utils";

// ─── Types ────────────────────────────────────────────────────────────────────

type Tx = {
  date?: string | null;
  title: string;
  amount?: number | null;
  type?: StatementType;
};

// ─── Constants ────────────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Most months the Monthly Overview chart shows at once. */
const CHART_MONTHS = 12;

const CATEGORY_COLORS: Record<string, string> = {
  "Food & Dining": "#36B76B",
  "Transport": "#F4A13A",
  "Subscriptions": "#8B5CF6",
  "Shopping": "#3B82F6",
  "Utilities": "#6B7280",
  "Health": "#EF4444",
  "Government": "#10B981",
  "Other": "#D1D5DB",
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function categorise(title: string): string {
  const t = title.toLowerCase();
  if (/grocery|supermarket|food|restaurant|cafe|coffee|mcdonald|kfc|jollibee|pizza/.test(t)) return "Food & Dining";
  if (/transport|uber|grab|lyft|taxi|fuel|gas|petrol|toll|parking/.test(t)) return "Transport";
  if (/netflix|spotify|disney|youtube|subscription|openai|claude|chatgpt|amazon prime|steam|tiktok shop/.test(t)) return "Subscriptions";
  if (/shop|mall|lazada|shopee|amazon|clothing|fashion|apparel/.test(t)) return "Shopping";
  if (/electric|water|internet|telco|globe|smart|meralco|utility|bayad/.test(t)) return "Utilities";
  if (/hospital|pharmacy|clinic|medical|health|doctor/.test(t)) return "Health";
  if (/sss|pagibig|pag-ibig|philhealth|hdmf/.test(t)) return "Government";
  return "Other";
}

function fmt(n: number): string {
  return n >= 1_000_000
    ? `₱${(n / 1_000_000).toFixed(1)}M`
    : n >= 1_000
    ? `₱${(n / 1_000).toFixed(1)}K`
    : `₱${n.toFixed(0)}`;
}

const yearOf = (month: number) => Math.floor(month / 12);

/** "Jan 2026" for a month number from `monthNumber()`. */
function monthLabel(month: number): string {
  return `${MONTHS[month % 12]} ${yearOf(month)}`;
}

function flattenTxs(statements: StatementGroup[]): Tx[] {
  return statements.flatMap((s) =>
    s.data.map((d) => ({ date: d.date, title: d.title, amount: d.amount, type: d.type ?? s.type }))
  );
}

function buildDerivedData(allTxs: Tx[]) {
  const totalSpend = allTxs.reduce((s, t) => s + spendOf(t.amount), 0);
  const bySource = spendByType(allTxs);
  const cardTotal = bySource.credit_card;
  const ownTotal = ownFunds(bySource);

  // Category breakdown (every row is spending)
  const catMap: Record<string, number> = {};
  for (const tx of allTxs) {
    const out = spendOf(tx.amount);
    if (out <= 0) continue;
    const cat = categorise(tx.title);
    catMap[cat] = (catMap[cat] ?? 0) + out;
  }
  const categoryMap = Object.entries(catMap).sort((a, b) => b[1] - a[1]);

  // Monthly spend, split by where it was spent from. There is no income
  // series to compare against — Spendwise tracks outgoings only.
  const byMonth = new Map<number, { card: number; own: number }>();
  for (const tx of allTxs) {
    const m = monthNumber(tx.date);
    if (m === null) continue;
    const spent = byMonth.get(m) ?? { card: 0, own: 0 };
    spent[tx.type === "credit_card" ? "card" : "own"] += spendOf(tx.amount);
    byMonth.set(m, spent);
  }

  return { allTxs, totalSpend, cardTotal, ownTotal, categoryMap, byMonth };
}

// ─── Sub-components ───────────────────────────────────────────────────────────

/** Total spend, split by where it was spent from. */
function RingChart({ card, own }: { card: number; own: number }) {
  const total = card + own || 1;
  const ownPct = (own / total) * 100;
  const cardPct = (card / total) * 100;
  const r = 54;
  const circ = 2 * Math.PI * r;
  const ownDash = (ownPct / 100) * circ;
  const cardDash = (cardPct / 100) * circ;
  const gap = 3;
  // Never negative, which would draw a full ring for a very small share.
  const dash = (length: number) => `${Math.max(length - gap, 0)} ${circ - Math.max(length - gap, 0)}`;
  const grand = card + own;

  return (
    <svg width="140" height="140" viewBox="0 0 140 140">
      <circle cx="70" cy="70" r={r} fill="none" stroke="var(--border-base)" strokeWidth="14" />
      {/* Not drawn for a share of 0, where the round ends would leave a dot. */}
      {card > 0 && <circle
        cx="70" cy="70" r={r}
        fill="none" stroke="#36B76B" strokeWidth="14"
        strokeDasharray={dash(cardDash)}
        strokeDashoffset={circ / 4}
        strokeLinecap="round"
        style={{ animation: "drawRing 1s ease-out 0.3s both", transformOrigin: "center" }}
      />}
      {own > 0 && <circle
        cx="70" cy="70" r={r}
        fill="none" stroke="#F4A13A" strokeWidth="14"
        strokeDasharray={dash(ownDash)}
        strokeDashoffset={circ / 4 - cardDash}
        strokeLinecap="round"
        style={{ animation: "drawRing 1s ease-out 0.5s both", transformOrigin: "center" }}
      />}
      <text x="70" y="65" textAnchor="middle" style={{ fontSize: "11px", fill: "var(--text-tertiary)", fontWeight: 500 }}>Total spend</text>
      <text x="70" y="82" textAnchor="middle" style={{ fontSize: "15px", fill: "var(--text-primary)", fontWeight: 700 }}>
        ₱{grand >= 1000 ? `${(grand / 1000).toFixed(1)}K` : grand.toFixed(0)}
      </text>
    </svg>
  );
}

/** Small ⓘ affordance that reveals a short explanation on hover / focus / tap. */
function InfoDot({ text, flipOnPhone = false }: { text: string; flipOnPhone?: boolean }) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  // What pressed the button last; null for a key press. Read from the press
  // because `click` does not say in every browser.
  const pressedWith = useRef<string | null>(null);

  // Not left to `onBlur`: iPhones never focus a tapped button, so there would
  // be no blur to close the hint. And `pointerup`, not `pointerdown`: a finger
  // that scrolls the page ends in `pointercancel`, so the hint stays open and
  // can be moved clear of whatever covers it.
  useEffect(() => {
    if (!open) return;
    const onPointerUp = (e: PointerEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <span
      ref={wrapperRef}
      style={{ position: "relative", display: "inline-flex" }}
      // Only a real mouse hovers. A tap also sends enter and leave events.
      onPointerEnter={(e) => { if (e.pointerType === "mouse") setOpen(true); }}
      onPointerLeave={(e) => { if (e.pointerType === "mouse") setOpen(false); }}
    >
      <button
        type="button"
        aria-label="What is this?"
        onPointerDown={(e) => { pressedWith.current = e.pointerType; }}
        // A mouse press dragged off the icon never becomes a click to clear this.
        onKeyDown={() => { pressedWith.current = null; }}
        onClick={() => {
          // Hovering has already opened it, so a mouse click must not close it.
          const mouse = pressedWith.current === "mouse";
          pressedWith.current = null;
          setOpen((v) => mouse || !v);
        }}
        // Keyboard focus only. A tap can focus too, just before its click, and
        // the click would then close what the focus had opened.
        onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) setOpen(true); }}
        onBlur={() => setOpen(false)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: "15px",
          height: "15px",
          padding: 0,
          border: "none",
          background: "none",
          color: open ? "var(--text-secondary)" : "var(--text-tertiary)",
          cursor: "pointer",
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="16" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
      </button>
      {open && (
        <span
          role="tooltip"
          // In a left-hand card on a phone, opening leftwards runs off the screen.
          className={flipOnPhone ? "right-0 max-sm:left-0 max-sm:right-auto" : "right-0"}
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            width: "190px",
            padding: "8px 10px",
            fontSize: "11px",
            fontWeight: 400,
            lineHeight: 1.45,
            color: "var(--text-secondary)",
            backgroundColor: "var(--surface)",
            border: "1px solid var(--border-base)",
            borderRadius: "8px",
            boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
            zIndex: 20,
            textAlign: "left",
            whiteSpace: "normal",
          }}
        >
          {text}
        </span>
      )}
    </span>
  );
}

// ─── Main export ──────────────────────────────────────────────────────────────

type PaymentView = "all" | StatementType;
type MonthFilter = number | "all";

export default function AnalyticsCharts({ statements }: { statements: StatementGroup[] }) {
  const [view, setView] = useState<PaymentView>("all");
  const [month, setMonth] = useState<MonthFilter>("all");

  const everyTx = useMemo(() => flattenTxs(statements), [statements]);

  // Which months actually have transactions, newest first — drives the month
  // selector options and which months the chart shows.
  const monthsWithData = useMemo(() => {
    const set = new Set<number>();
    for (const tx of everyTx) {
      const m = monthNumber(tx.date);
      if (m !== null) set.add(m);
    }
    return [...set].sort((a, b) => b - a);
  }, [everyTx]);

  const filteredTxs = useMemo(() => {
    return everyTx.filter((tx) => {
      if (view !== "all" && tx.type !== view) return false;
      return month === "all" || monthNumber(tx.date) === month;
    });
  }, [everyTx, view, month]);

  const { allTxs, totalSpend, cardTotal, ownTotal, categoryMap, byMonth } = useMemo(
    () => buildDerivedData(filteredTxs),
    [filteredTxs]
  );

  // Taken from every transaction, not the filtered ones, so the bars keep their
  // place when a month is chosen. A month older than the latest 12 would have no
  // bar to show, so the chart then ends at that month instead.
  const chosen = month === "all" ? 0 : monthsWithData.indexOf(month);
  const newest = chosen >= CHART_MONTHS ? chosen : 0;
  const bars = monthsWithData
    .slice(newest, newest + CHART_MONTHS)
    .reverse()
    .map((m) => ({ month: m, card: 0, own: 0, ...byMonth.get(m) }));

  const maxMonthly = Math.max(...bars.flatMap((b) => [b.card, b.own]), 1);
  const hasMonthlyData = bars.some((b) => b.card > 0 || b.own > 0);
  // A source last used before the latest 12 months has spending but no bars.
  // The message then names the month to choose in the filter.
  const spentMonths = [...byMonth].filter(([, b]) => b.card > 0 || b.own > 0).map(([m]) => m);
  const lastSpent = !hasMonthlyData && spentMonths.length > 0 ? monthLabel(Math.max(...spentMonths)) : null;
  const chartH = 140;
  const topCategory = categoryMap[0];
  const cardShare = totalSpend > 0 ? (cardTotal / totalSpend) * 100 : 0;

  return (
    <>
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes growUp {
          from { transform: scaleY(0); }
          to { transform: scaleY(1); }
        }
        @keyframes progressFill {
          from { width: 0; }
        }
        @keyframes drawRing {
          from { stroke-dashoffset: 999; }
        }
      `}</style>

      {/* Filter bar — scope every chart below by payment method + month */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 mb-5"
        style={{ animation: "fadeInUp 0.5s ease-out both" }}
      >
        {/* Payment method segmented toggle */}
        <div
          className="flex flex-wrap items-center p-1 rounded-lg"
          style={{ backgroundColor: "var(--surface-hover)", border: "1px solid var(--border-base)" }}
        >
          {([
            { key: "all", label: "All spend" },
            { key: "credit_card", label: "Credit card" },
            { key: "bank", label: "Bank account" },
            { key: "wallet", label: "Wallet" },
            { key: "cash", label: "Cash" },
          ] as const).map((opt) => {
            const active = view === opt.key;
            return (
              <button
                key={opt.key}
                onClick={() => setView(opt.key)}
                style={{
                  padding: "6px 14px",
                  fontSize: "12px",
                  fontWeight: active ? 600 : 500,
                  color: active ? "#FFFFFF" : "var(--text-secondary)",
                  backgroundColor: active ? "#36B76B" : "transparent",
                  border: "none",
                  borderRadius: "7px",
                  cursor: "pointer",
                  transition: "all 0.15s",
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Month selector */}
        <select
          aria-label="Month"
          value={month === "all" ? "all" : String(month)}
          onChange={(e) => setMonth(e.target.value === "all" ? "all" : Number(e.target.value))}
          // Browsers outline a clicked dropdown too, so only the keyboard shows it.
          onPointerDown={(e) => { e.currentTarget.style.outline = "none"; }}
          onKeyDown={(e) => { e.currentTarget.style.outline = ""; }}
          onBlur={(e) => { e.currentTarget.style.outline = ""; }}
          style={{
            padding: "8px 30px 8px 12px",
            fontSize: "12px",
            fontWeight: 500,
            color: "var(--text-primary)",
            backgroundColor: "var(--surface)",
            border: "1px solid var(--border-base)",
            borderRadius: "8px",
            cursor: "pointer",
            appearance: "none",
            WebkitAppearance: "none",
            MozAppearance: "none",
            backgroundImage:
              "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%239CA3AF' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'/></svg>\")",
            backgroundRepeat: "no-repeat",
            backgroundPosition: "right 9px center",
          }}
        >
          <option value="all">All months</option>
          {monthsWithData.map((m) => (
            <option key={m} value={m}>{monthLabel(m)}</option>
          ))}
        </select>
      </div>

      {/* Top row: ring chart + key stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5" style={{ animation: "fadeInUp 0.5s ease-out 0.05s both" }}>
        {/* Ring chart card */}
        <div
          className="p-5 rounded-xl flex flex-col items-center justify-center"
          style={{ position: "relative", backgroundColor: "var(--surface)", border: "1px solid var(--border-base)", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)" }}
        >
          <span style={{ position: "absolute", top: "12px", right: "12px" }}>
            <InfoDot text="Everything you spent for the selected filters, split by where it came from: borrowed on a credit card, or paid out of a bank account, a wallet or cash." />
          </span>
          <RingChart card={cardTotal} own={ownTotal} />
          <div className="flex items-center gap-4 mt-3">
            <div className="flex items-center gap-1.5">
              <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#36B76B" }} />
              <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>Credit Card</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#F4A13A" }} />
              <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>Bank, Wallet &amp; Cash</span>
            </div>
          </div>
        </div>

        {/* Stat cards */}
        <div className="md:col-span-2 grid grid-cols-2 gap-4">
          {[
            { label: "Total Spend", value: fmt(totalSpend), sub: plural(allTxs.filter(t => spendOf(t.amount) > 0).length, "transaction"), color: "#F4A13A", info: "Everything you spent across the selected source and month." },
            { label: "On Credit Card", value: fmt(cardTotal), sub: "borrowed", color: "#36B76B", info: "Spending charged to a credit card — money you owe rather than money you had." },
            { label: "Card Share", value: `${cardShare.toFixed(1)}%`, sub: "of total spend", color: cardShare >= 50 ? "#F4A13A" : "#36B76B", info: "Proportion of your spending that went on a credit card rather than a bank account, a wallet or cash." },
            { label: "Top Category", value: topCategory ? topCategory[0] : "—", sub: topCategory ? fmt(topCategory[1]) + " spent" : "No data yet", color: "#8B5CF6", info: "The category you spent the most on, with the amount that went to it." },
          ].map((s, i) => (
            <div
              key={s.label}
              className="p-4 rounded-xl"
              style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)" }}
            >
              <div className="flex items-center justify-between" style={{ marginBottom: "6px" }}>
                <p style={{ fontSize: "11px", fontWeight: 500, color: "var(--text-secondary)" }}>{s.label}</p>
                <InfoDot text={s.info} flipOnPhone={i % 2 === 0} />
              </div>
              <p style={{ fontSize: "20px", fontWeight: 700, color: s.color, letterSpacing: "-0.03em", lineHeight: 1 }}>{s.value}</p>
              <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "4px" }}>{s.sub}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Monthly bar chart */}
      <div
        className="p-5 rounded-xl mb-5"
        style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)", animation: "fadeInUp 0.5s ease-out 0.15s both" }}
      >
        <div className="flex items-center justify-between mb-5 max-lg:flex-wrap max-lg:gap-3">
          <div>
            <p style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>Monthly Overview</p>
            <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>
              {monthsWithData.length > CHART_MONTHS && newest === 0
                ? `Latest ${CHART_MONTHS} months, split by source`
                : "Spend by month, split by source"}
            </p>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#36B76B" }} />
              <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>Credit Card</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#F4A13A" }} />
              <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>Bank, Wallet &amp; Cash</span>
            </div>
          </div>
        </div>

        {!hasMonthlyData ? (
          <p style={{ fontSize: "13px", color: "var(--text-tertiary)", textAlign: "center", padding: "24px 0" }}>
            {lastSpent === null
              ? "No spend data for the selected filters yet."
              : view === "all"
              ? `No spending in the latest ${CHART_MONTHS} months. Last spending in ${lastSpent}.`
              : `No ${statementTypeLabel(view).toLowerCase()} spending in the latest ${CHART_MONTHS} months. Last used in ${lastSpent}.`}
          </p>
        ) : (
        <div className="flex gap-3 max-sm:gap-2">
          {/* Y-axis */}
          <div className="flex flex-col justify-between pb-6" style={{ height: `${chartH + 24}px` }}>
            {[maxMonthly, maxMonthly * 0.75, maxMonthly * 0.5, maxMonthly * 0.25, 0].map((v, i) => (
              <span key={i} style={{ fontSize: "10px", color: "var(--text-tertiary)", lineHeight: 1 }}>
                {v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v.toFixed(0)}
              </span>
            ))}
          </div>
          {/* Bars */}
          <div className="flex-1 flex flex-col">
            <div className="flex items-end justify-between" style={{ height: `${chartH}px`, gap: "4px" }}>
              {bars.map(({ month, card, own }, i) => {
                const cardH = Math.max(3, (card / maxMonthly) * chartH);
                const ownH = Math.max(3, (own / maxMonthly) * chartH);
                return (
                  <div key={month} className="flex-1 min-w-0 flex items-end justify-center gap-[2px]">
                    <div
                      className="w-full max-w-[10px]"
                      style={{
                        height: `${cardH}px`,
                        backgroundColor: "#36B76B", borderRadius: "2px 2px 0 0",
                        transformOrigin: "bottom",
                        animation: `growUp 0.6s ease-out ${0.2 + i * 0.05}s both`,
                      }}
                      title={`${monthLabel(month)} credit card: ${fmt(card)}`}
                    />
                    <div
                      className="w-full max-w-[10px]"
                      style={{
                        height: `${ownH}px`,
                        backgroundColor: "#F4A13A", borderRadius: "2px 2px 0 0",
                        transformOrigin: "bottom",
                        animation: `growUp 0.6s ease-out ${0.25 + i * 0.05}s both`,
                      }}
                      title={`${monthLabel(month)} bank, wallet & cash: ${fmt(own)}`}
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between pt-2">
              {bars.map(({ month }, i) => (
                <div
                  key={month}
                  className="flex-1 min-w-0 flex flex-col items-center"
                  style={{ fontSize: "10px", color: "var(--text-tertiary)" }}
                >
                  <span>{MONTHS[month % 12]}</span>
                  {/* The year, under the first month and wherever it changes.
                      Smaller on a phone, where two in a row would overlap. */}
                  {(i === 0 || yearOf(month) !== yearOf(bars[i - 1].month)) && (
                    <span className="max-sm:text-[9px] max-sm:tracking-tighter">{yearOf(month)}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
        )}
      </div>

      {/* Spending by category */}
      <div
        className="p-5 rounded-xl"
        style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)", animation: "fadeInUp 0.5s ease-out 0.25s both" }}
      >
        <div className="mb-5">
          <p style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>Spending by Category</p>
          <p style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>Breakdown of everything you spent</p>
        </div>

        {categoryMap.length === 0 ? (
          <p style={{ fontSize: "13px", color: "var(--text-tertiary)", textAlign: "center", padding: "24px 0" }}>
            No spend data yet. Upload a PDF bank statement to get started.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {categoryMap.map(([cat, amount], i) => {
              const pct = totalSpend > 0 ? (amount / totalSpend) * 100 : 0;
              const color = CATEGORY_COLORS[cat] ?? "#D1D5DB";
              return (
                <div key={cat} style={{ animation: `fadeInUp 0.4s ease-out ${0.05 * i}s both` }}>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      <div style={{ width: "10px", height: "10px", borderRadius: "3px", backgroundColor: color, flexShrink: 0 }} />
                      <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-medium)" }}>{cat}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span style={{ fontSize: "11px", color: "var(--text-tertiary)" }}>{pct.toFixed(1)}%</span>
                      <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)", minWidth: "60px", textAlign: "right" }}>
                        {fmt(amount)}
                      </span>
                    </div>
                  </div>
                  <div style={{ height: "6px", borderRadius: "3px", backgroundColor: "var(--surface-hover)", overflow: "hidden" }}>
                    <div
                      style={{
                        height: "100%", borderRadius: "3px",
                        backgroundColor: color, width: `${pct}%`,
                        animation: `progressFill 0.8s ease-out ${0.1 + 0.06 * i}s both`,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
