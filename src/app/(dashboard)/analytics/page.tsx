"use client";

import { useState, useEffect, useMemo } from "react";
import { useSession } from "@/lib/auth-client";

type Tx = {
  date?: string | null;
  title: string;
  amount?: number | null;
};

type SavedTransaction = {
  id: string;
  data: Tx[];
  transaction_name: string;
  createdAt: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Rough keyword-based category bucketing
function categorise(title: string): string {
  const t = title.toLowerCase();
  if (/grocery|supermarket|food|restaurant|cafe|coffee|mcdonald|kfc|jollibee|pizza/.test(t)) return "Food & Dining";
  if (/transport|uber|grab|lyft|taxi|fuel|gas|petrol|toll|parking/.test(t)) return "Transport";
  if (/netflix|spotify|disney|youtube|subscription|amazon prime/.test(t)) return "Subscriptions";
  if (/shop|mall|lazada|shopee|amazon|clothing|fashion|apparel/.test(t)) return "Shopping";
  if (/electric|water|internet|telco|globe|smart|meralco|utility/.test(t)) return "Utilities";
  if (/hospital|pharmacy|clinic|medical|health|doctor/.test(t)) return "Health";
  if (/salary|payroll|deposit|income|transfer in/.test(t)) return "Income";
  return "Other";
}

const CATEGORY_COLORS: Record<string, string> = {
  "Food & Dining": "#36B76B",
  "Transport": "#F4A13A",
  "Subscriptions": "#8B5CF6",
  "Shopping": "#3B82F6",
  "Utilities": "#6B7280",
  "Health": "#EF4444",
  "Income": "#10B981",
  "Other": "#D1D5DB",
};

function RingChart({ spend, income }: { spend: number; income: number }) {
  const total = spend + income || 1;
  const spendPct = (spend / total) * 100;
  const incomePct = (income / total) * 100;
  const r = 54;
  const circ = 2 * Math.PI * r;
  const spendDash = (spendPct / 100) * circ;
  const incomeDash = (incomePct / 100) * circ;
  const gap = 3;

  return (
    <svg width="140" height="140" viewBox="0 0 140 140">
      {/* Track */}
      <circle cx="70" cy="70" r={r} fill="none" stroke="#F3F4F6" strokeWidth="14" />
      {/* Income arc */}
      <circle
        cx="70" cy="70" r={r}
        fill="none"
        stroke="#36B76B"
        strokeWidth="14"
        strokeDasharray={`${incomeDash - gap} ${circ - (incomeDash - gap)}`}
        strokeDashoffset={circ / 4}
        strokeLinecap="round"
        style={{ animation: "drawRing 1s ease-out 0.3s both", transformOrigin: "center" }}
      />
      {/* Spend arc */}
      <circle
        cx="70" cy="70" r={r}
        fill="none"
        stroke="#F4A13A"
        strokeWidth="14"
        strokeDasharray={`${spendDash - gap} ${circ - (spendDash - gap)}`}
        strokeDashoffset={circ / 4 - incomeDash}
        strokeLinecap="round"
        style={{ animation: "drawRing 1s ease-out 0.5s both", transformOrigin: "center" }}
      />
      {/* Center text */}
      <text x="70" y="65" textAnchor="middle" style={{ fontSize: "11px", fill: "#9CA3AF", fontWeight: 500 }}>Net flow</text>
      <text x="70" y="82" textAnchor="middle" style={{ fontSize: "15px", fill: income >= spend ? "#36B76B" : "#EF4444", fontWeight: 700 }}>
        {income >= spend ? "+" : "-"}${Math.abs(income - spend) >= 1000 ? `${(Math.abs(income - spend) / 1000).toFixed(1)}K` : Math.abs(income - spend).toFixed(0)}
      </text>
    </svg>
  );
}

export default function AnalyticsPage() {
  const { data: session } = useSession();
  const [savedTransactions, setSavedTransactions] = useState<SavedTransaction[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!session) return;
    (async () => {
      try {
        const res = await fetch("/api/transactions");
        const data = await res.json();
        if (res.ok && data.success) setSavedTransactions(data.transactions);
      } finally {
        setLoading(false);
      }
    })();
  }, [session]);

  const allTxs = useMemo(() => savedTransactions.flatMap((s) => s.data), [savedTransactions]);

  const totalIncome = allTxs.reduce((s, t) => s + (t.amount && t.amount > 0 ? t.amount : 0), 0);
  const totalSpend = allTxs.reduce((s, t) => s + (t.amount && t.amount < 0 ? Math.abs(t.amount) : 0), 0);

  // Category breakdown (debits only)
  const categoryMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const tx of allTxs) {
      if (!tx.amount || tx.amount >= 0) continue;
      const cat = categorise(tx.title);
      map[cat] = (map[cat] ?? 0) + Math.abs(tx.amount);
    }
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [allTxs]);

  // Monthly income vs spend
  const monthlyData = useMemo(() => {
    const income = new Array(12).fill(0);
    const spend = new Array(12).fill(0);
    for (const tx of allTxs) {
      if (!tx.date || !tx.amount) continue;
      const d = new Date(tx.date);
      if (isNaN(d.getTime())) continue;
      const m = d.getMonth();
      if (tx.amount > 0) income[m] += tx.amount;
      else spend[m] += Math.abs(tx.amount);
    }
    const hasData = income.some((v) => v > 0) || spend.some((v) => v > 0);
    if (!hasData) {
      // Illustrative mock
      return {
        income: [3200, 3100, 3400, 3300, 3600, 3200, 3500, 3700, 3400, 3600, 3800, 4000],
        spend:  [2100, 1900, 2300, 2000, 2500, 2100, 2400, 2300, 2000, 2200, 2600, 2800],
      };
    }
    return { income, spend };
  }, [allTxs]);

  const maxMonthly = Math.max(...monthlyData.income, ...monthlyData.spend, 1);
  const chartH = 140;

  const fmt = (n: number) =>
    n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `$${(n / 1_000).toFixed(1)}K` : `$${n.toFixed(0)}`;

  const topCategory = categoryMap[0];
  const savingsRate = totalIncome > 0 ? Math.max(0, ((totalIncome - totalSpend) / totalIncome) * 100) : 0;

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

      <main className="flex-1 overflow-y-auto">
        <div className="max-w-[900px] mx-auto px-6 py-6">

          {/* Header */}
          <div className="mb-6" style={{ animation: "fadeInUp 0.5s ease-out both" }}>
            <h1 style={{ fontSize: "22px", fontWeight: 700, color: "#111827", letterSpacing: "-0.025em", lineHeight: 1.2 }}>
              Analytics
            </h1>
            <p style={{ fontSize: "13px", color: "#6B7280", marginTop: "4px" }}>
              {loading ? "Loading..." : `Insights from ${allTxs.length} transactions`}
            </p>
          </div>

          {/* Top row: ring chart + key stats */}
          <div className="grid grid-cols-3 gap-4 mb-5" style={{ animation: "fadeInUp 0.5s ease-out 0.05s both" }}>
            {/* Ring chart card */}
            <div
              className="p-5 rounded-xl flex flex-col items-center justify-center"
              style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EB", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)" }}
            >
              <RingChart spend={totalSpend} income={totalIncome} />
              <div className="flex items-center gap-4 mt-3">
                <div className="flex items-center gap-1.5">
                  <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#36B76B" }} />
                  <span style={{ fontSize: "11px", color: "#6B7280" }}>Credits</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#F4A13A" }} />
                  <span style={{ fontSize: "11px", color: "#6B7280" }}>Debits</span>
                </div>
              </div>
            </div>

            {/* Stat cards */}
            <div className="col-span-2 grid grid-cols-2 gap-4">
              {[
                { label: "Total Credits", value: fmt(totalIncome), sub: `${allTxs.filter(t => t.amount && t.amount > 0).length} credits`, color: "#36B76B", iconBg: "rgba(54,183,107,0.1)" },
                { label: "Total Debits", value: fmt(totalSpend), sub: `${allTxs.filter(t => t.amount && t.amount < 0).length} debits`, color: "#F4A13A", iconBg: "rgba(244,161,58,0.1)" },
                { label: "Credit Rate", value: `${savingsRate.toFixed(1)}%`, sub: "of total credits remaining", color: savingsRate >= 20 ? "#36B76B" : "#F4A13A", iconBg: savingsRate >= 20 ? "rgba(54,183,107,0.1)" : "rgba(244,161,58,0.1)" },
                { label: "Top Category", value: topCategory ? topCategory[0] : "—", sub: topCategory ? fmt(topCategory[1]) + " spent" : "No data yet", color: "#8B5CF6", iconBg: "rgba(139,92,246,0.1)" },
              ].map((s) => (
                <div
                  key={s.label}
                  className="p-4 rounded-xl"
                  style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EB", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)" }}
                >
                  <p style={{ fontSize: "11px", fontWeight: 500, color: "#6B7280", marginBottom: "6px" }}>{s.label}</p>
                  <p style={{ fontSize: "20px", fontWeight: 700, color: s.color, letterSpacing: "-0.03em", lineHeight: 1 }}>
                    {loading ? "—" : s.value}
                  </p>
                  <p style={{ fontSize: "11px", color: "#9CA3AF", marginTop: "4px" }}>{s.sub}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Monthly bar chart */}
          <div
            className="p-5 rounded-xl mb-5"
            style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EB", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)", animation: "fadeInUp 0.5s ease-out 0.15s both" }}
          >
            <div className="flex items-center justify-between mb-5">
              <div>
                <p style={{ fontSize: "14px", fontWeight: 600, color: "#111827" }}>Monthly Overview</p>
                <p style={{ fontSize: "11px", color: "#9CA3AF", marginTop: "2px" }}>Credits vs debits by month</p>
              </div>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-1.5">
                  <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#36B76B" }} />
                  <span style={{ fontSize: "11px", color: "#6B7280" }}>Credits</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div style={{ width: "8px", height: "8px", borderRadius: "2px", backgroundColor: "#F4A13A" }} />
                  <span style={{ fontSize: "11px", color: "#6B7280" }}>Debits</span>
                </div>
              </div>
            </div>

            <div className="flex gap-3">
              {/* Y-axis */}
              <div className="flex flex-col justify-between pb-6" style={{ height: `${chartH + 24}px` }}>
                {[maxMonthly, maxMonthly * 0.75, maxMonthly * 0.5, maxMonthly * 0.25, 0].map((v, i) => (
                  <span key={i} style={{ fontSize: "10px", color: "#9CA3AF", lineHeight: 1 }}>
                    {v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v.toFixed(0)}
                  </span>
                ))}
              </div>
              {/* Bars */}
              <div className="flex-1 flex flex-col">
                <div className="flex items-end justify-between" style={{ height: `${chartH}px`, gap: "4px" }}>
                  {MONTHS.map((month, i) => {
                    const incomeH = Math.max(3, (monthlyData.income[i] / maxMonthly) * chartH);
                    const spendH = Math.max(3, (monthlyData.spend[i] / maxMonthly) * chartH);
                    return (
                      <div key={month} className="flex-1 flex items-end justify-center gap-[2px]">
                        <div
                          style={{
                            width: "10px", height: `${incomeH}px`,
                            backgroundColor: "#36B76B", borderRadius: "2px 2px 0 0",
                            transformOrigin: "bottom",
                            animation: `growUp 0.6s ease-out ${0.2 + i * 0.05}s both`,
                          }}
                          title={`${month} credits: ${fmt(monthlyData.income[i])}`}
                        />
                        <div
                          style={{
                            width: "10px", height: `${spendH}px`,
                            backgroundColor: "#F4A13A", borderRadius: "2px 2px 0 0",
                            transformOrigin: "bottom",
                            animation: `growUp 0.6s ease-out ${0.25 + i * 0.05}s both`,
                          }}
                          title={`${month} debits: ${fmt(monthlyData.spend[i])}`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-between pt-2">
                  {MONTHS.map((m) => (
                    <div key={m} className="flex-1 flex justify-center">
                      <span style={{ fontSize: "10px", color: "#9CA3AF" }}>{m}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Spending by category */}
          <div
            className="p-5 rounded-xl"
            style={{ backgroundColor: "#FFFFFF", border: "1px solid #E5E7EB", boxShadow: "0px 1px 2px rgba(0,0,0,0.05)", animation: "fadeInUp 0.5s ease-out 0.25s both" }}
          >
            <div className="mb-5">
              <p style={{ fontSize: "14px", fontWeight: 600, color: "#111827" }}>Spending by Category</p>
              <p style={{ fontSize: "11px", color: "#9CA3AF", marginTop: "2px" }}>Breakdown of debit transactions</p>
            </div>

            {loading ? (
              <div className="flex items-center justify-center py-8 gap-2">
                <div className="w-4 h-4 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
                <span style={{ fontSize: "12px", color: "#9CA3AF" }}>Analysing...</span>
              </div>
            ) : categoryMap.length === 0 ? (
              <p style={{ fontSize: "13px", color: "#9CA3AF", textAlign: "center", padding: "24px 0" }}>
                No spend data yet. Upload a PDF bank statement to get started.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {categoryMap.map(([cat, amount], i) => {
                  const pct = totalSpend > 0 ? (amount / totalSpend) * 100 : 0;
                  const color = CATEGORY_COLORS[cat] ?? "#D1D5DB";
                  return (
                    <div
                      key={cat}
                      style={{ animation: `fadeInUp 0.4s ease-out ${0.05 * i}s both` }}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center gap-2">
                          <div style={{ width: "10px", height: "10px", borderRadius: "3px", backgroundColor: color, flexShrink: 0 }} />
                          <span style={{ fontSize: "12px", fontWeight: 500, color: "#374151" }}>{cat}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span style={{ fontSize: "11px", color: "#9CA3AF" }}>{pct.toFixed(1)}%</span>
                          <span style={{ fontSize: "12px", fontWeight: 600, color: "#111827", minWidth: "60px", textAlign: "right" }}>
                            {fmt(amount)}
                          </span>
                        </div>
                      </div>
                      <div style={{ height: "6px", borderRadius: "3px", backgroundColor: "#F3F4F6", overflow: "hidden" }}>
                        <div
                          style={{
                            height: "100%",
                            borderRadius: "3px",
                            backgroundColor: color,
                            width: `${pct}%`,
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

        </div>
      </main>
    </>
  );
}
