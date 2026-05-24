import { redirect } from "next/navigation";
import { getTransactions } from "@/lib/data";
import AnalyticsCharts from "@/components/analytics/AnalyticsCharts";

export default async function AnalyticsPage() {
  const statements = await getTransactions();
console.log(statements[0].data, "statements in analytics page");
  if (statements === null) redirect("/login");
  // console.log(statements[0].data);
  return (
    <main className="flex-1 overflow-y-auto">
      <div className="max-w-[900px] mx-auto px-6 py-6">

        {/* Header */}
        <div className="mb-6">
          <h1 style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.025em", lineHeight: 1.2 }}>
            Analytics
          </h1>
          <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
            {`Insights from ${statements.flatMap((s) => s.data).length} transactions`}
          </p>
        </div>
        <AnalyticsCharts statements={statements} />
      </div>
    </main>
  );
}
