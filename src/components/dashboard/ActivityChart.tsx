"use client";

import { dayNumber, newestWeek, spendOf, weekLabel, type StatementType } from "@/lib/transactions";

type Tx = {
  date?: string | null;
  amount?: number | null;
  title: string;
  type?: StatementType;
};

type SavedTransaction = {
  id: string;
  data: Tx[];
  type?: StatementType;
  createdAt: string;
};

interface Props {
  savedTransactions: SavedTransaction[];
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Spending per day of the newest week that has any. `monday` is null if none has. */
function buildWeekData(savedTransactions: SavedTransaction[]) {
  const allTxs = savedTransactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type })));
  const monday = newestWeek(allTxs);
  // Every row is spending, so the two series split by *source* rather than by
  // direction. Reading the old sign here left the second bar permanently at
  // zero once amounts became positive magnitudes.
  const card = new Array(7).fill(0);
  const own = new Array(7).fill(0);

  for (const tx of allTxs) {
    const day = dayNumber(tx.date);
    if (monday === null || day === null) continue;
    const dow = day - monday; // 0=Mon
    if (dow < 0 || dow > 6) continue;
    if (tx.type === "credit_card") card[dow] += spendOf(tx.amount);
    else own[dow] += spendOf(tx.amount);
  }

  return { monday, card, own };
}

export default function ActivityChart({ savedTransactions }: Props) {
  const { monday, card, own } = buildWeekData(savedTransactions);
  const hasRows = savedTransactions.some((s) => s.data.length > 0);
  const max = Math.max(...card, ...own, 1);
  const chartH = 180;

  // Derived from the same `max` the bars are scaled against, so the axis
  // always matches what the bars actually show — a fixed [0, 1250, ...,
  // 5000] scale disagreed with `max` for any week that didn't top out near
  // ₱5k, making the chart misleading in both directions.
  const yLabels = [0, max * 0.25, max * 0.5, max * 0.75, max];

  return (
    <div
      className="mb-5 p-5 rounded-xl"
      style={{
        backgroundColor: "var(--surface)",
        border: "1px solid var(--border-base)",
        boxShadow: "0px 1px 2px rgba(0,0,0,0.05)",
        animation: "fadeInUp 0.5s ease-out 0.2s both",
      }}
    >
      <style>{`
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes growUp {
          from { transform: scaleY(0); }
          to { transform: scaleY(1); }
        }
      `}</style>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 mb-5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <p style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>Activity</p>
          {monday !== null && (
            <p style={{ fontSize: "12px", color: "var(--text-secondary)" }}>{weekLabel(monday)}</p>
          )}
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

      {/* Chart */}
      {monday === null ? (
        <p style={{ fontSize: "13px", color: "var(--text-tertiary)", textAlign: "center", padding: "24px 0" }}>
          {hasRows
            ? "No spending dated up to today. Check the dates of your transactions."
            : "No spend data yet. Upload a PDF bank statement to get started."}
        </p>
      ) : (
      <div className="flex gap-3">
        {/* Y-axis */}
        <div className="flex flex-col justify-between pb-6" style={{ height: `${chartH + 24}px` }}>
          {[...yLabels].reverse().map((v, i) => (
            <span key={i} style={{ fontSize: "10px", color: "var(--text-tertiary)", lineHeight: 1 }}>
              {v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0)}
            </span>
          ))}
        </div>

        {/* Bars */}
        <div className="flex-1 flex flex-col">
          <div className="flex items-end justify-between" style={{ height: `${chartH}px`, gap: "8px" }}>
            {DAYS.map((day, i) => {
              const cardH = Math.max(4, (card[i] / max) * chartH);
              const ownH = Math.max(4, (own[i] / max) * chartH);
              return (
                <div key={day} className="flex-1 min-w-0 flex items-end justify-center gap-[3px]" style={{ animationDelay: `${0.3 + i * 0.1}s` }}>
                  {/* Credit card */}
                  <div
                    className="w-full max-w-[14px]"
                    style={{
                      height: `${cardH}px`,
                      backgroundColor: "#36B76B",
                      borderRadius: "3px 3px 0 0",
                      transformOrigin: "bottom",
                      animation: `growUp 0.6s ease-out ${0.3 + i * 0.1}s both`,
                    }}
                    title={`Credit card: ₱${card[i].toFixed(0)}`}
                  />
                  {/* Bank, wallet & cash */}
                  <div
                    className="w-full max-w-[14px]"
                    style={{
                      height: `${ownH}px`,
                      backgroundColor: "#F4A13A",
                      borderRadius: "3px 3px 0 0",
                      transformOrigin: "bottom",
                      animation: `growUp 0.6s ease-out ${0.35 + i * 0.1}s both`,
                    }}
                    title={`Bank, wallet & cash: ₱${own[i].toFixed(0)}`}
                  />
                </div>
              );
            })}
          </div>
          {/* X-axis labels */}
          <div className="flex justify-between pt-2">
            {DAYS.map((day) => (
              <div key={day} className="flex-1 flex justify-center">
                <span style={{ fontSize: "10px", color: "var(--text-tertiary)" }}>{day}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
