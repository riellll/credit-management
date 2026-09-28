"use client";

import { incomeOf, spendOf, type StatementType } from "@/lib/transactions";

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

function buildWeekData(savedTransactions: SavedTransaction[]) {
  const allTxs = savedTransactions.flatMap((s) =>
    s.data.map((t) => ({ ...t, type: t.type ?? s.type }))
  );
  const income = new Array(7).fill(0);
  const spend = new Array(7).fill(0);

  for (const tx of allTxs) {
    if (!tx.date) continue;
    // Try to parse day of week
    const d = new Date(tx.date);
    if (isNaN(d.getTime())) continue;
    const dow = (d.getDay() + 6) % 7; // 0=Mon
    // incomeOf/spendOf account for credit-card statements storing purchases
    // (money out) as positive and payments (money in) as negative — the
    // inverse of debit/cash. A raw amount-sign check misclassifies every
    // credit-card row: purchases counted as income, payments as spend.
    income[dow] += incomeOf(tx.amount, tx.type);
    spend[dow] += spendOf(tx.amount, tx.type);
  }

  // If no data, show illustrative mock
  const hasData = income.some((v) => v > 0) || spend.some((v) => v > 0);
  if (!hasData) {
    return {
      income: [1800, 3200, 2100, 4500, 3800, 1200, 800],
      spend: [900, 1500, 1800, 2200, 1600, 600, 400],
    };
  }
  return { income, spend };
}

export default function ActivityChart({ savedTransactions }: Props) {
  const { income, spend } = buildWeekData(savedTransactions);
  const max = Math.max(...income, ...spend, 1);
  const chartH = 180;

  const yLabels = [0, 1250, 2500, 3750, 5000];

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
      <div className="flex items-center justify-between mb-5">
        <p style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>Activity</p>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5">
            <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#36B76B" }} />
            <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>Credits</span>
          </div>
          <div className="flex items-center gap-1.5">
            <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#F4A13A" }} />
            <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>Debits</span>
          </div>
        </div>
      </div>

      {/* Chart */}
      <div className="flex gap-3">
        {/* Y-axis */}
        <div className="flex flex-col justify-between pb-6" style={{ height: `${chartH + 24}px` }}>
          {[...yLabels].reverse().map((v) => (
            <span key={v} style={{ fontSize: "10px", color: "var(--text-tertiary)", lineHeight: 1 }}>
              {v >= 1000 ? `${v / 1000}k` : v}
            </span>
          ))}
        </div>

        {/* Bars */}
        <div className="flex-1 flex flex-col">
          <div className="flex items-end justify-between" style={{ height: `${chartH}px`, gap: "8px" }}>
            {DAYS.map((day, i) => {
              const incomeH = Math.max(4, (income[i] / max) * chartH);
              const spendH = Math.max(4, (spend[i] / max) * chartH);
              return (
                <div key={day} className="flex-1 flex items-end justify-center gap-[3px]" style={{ animationDelay: `${0.3 + i * 0.1}s` }}>
                  {/* Income bar */}
                  <div
                    style={{
                      width: "14px",
                      height: `${incomeH}px`,
                      backgroundColor: "#36B76B",
                      borderRadius: "3px 3px 0 0",
                      transformOrigin: "bottom",
                      animation: `growUp 0.6s ease-out ${0.3 + i * 0.1}s both`,
                    }}
                    title={`Credits: ₱${income[i].toFixed(0)}`}
                  />
                  {/* Spend bar */}
                  <div
                    style={{
                      width: "14px",
                      height: `${spendH}px`,
                      backgroundColor: "#F4A13A",
                      borderRadius: "3px 3px 0 0",
                      transformOrigin: "bottom",
                      animation: `growUp 0.6s ease-out ${0.35 + i * 0.1}s both`,
                    }}
                    title={`Debits: ₱${spend[i].toFixed(0)}`}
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
    </div>
  );
}
