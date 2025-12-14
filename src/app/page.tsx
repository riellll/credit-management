"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signOut, useSession } from "@/lib/auth-client";

type Tx = {
  date?: string | null;
  post?: string | null;
  title: string;
  amount?: number | null;
  raw?: string;
};

export default function Home() {
  const router = useRouter();
  const { data: session, isPending } = useSession();
  const [pdfText, setPdfText] = useState<string>("");
  const [transactions, setTransactions] = useState<Tx[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  // Check if user needs onboarding
  useEffect(() => {
    const checkOnboarding = async () => {
      if (session && session.user) {
        try {
          const res = await fetch('/api/user/status');
          if (res.ok) {
            const data = await res.json();
            if (!data.isOnboarded) {
              router.push('/onboarding');
            }
          }
        } catch (error) {
          console.error('Error checking onboarding status:', error);
        }
      }
    };

    checkOnboarding();
  }, [session, router]);

  const onAction = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    setTransactions([]);
    setPdfText("");

    try {
      const formData = new FormData(e.currentTarget);
      const res = await fetch("/api/pdf_extraction", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Failed to parse");
        setLoading(false);
        return;
      }

      if (data.text) setPdfText(data.text);
      if (Array.isArray(data.transactions)) setTransactions(data.transactions);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  function downloadCSV() {
    if (!transactions?.length) return;
    const header = ["date", "post", "title", "amount", "raw"];
    const rows = transactions.map(t =>
      header.map(h => {
        const v = (t as any)[h];
        // escape double quotes
        return typeof v === "string" ? `"${v.replace(/"/g, '""')}"` : (v ?? "");
      }).join(",")
    );
    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "transactions.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const handleSaveToDatabase = async () => {
    if (!transactions?.length) return;

    if (!session?.user?.id) {
      setError("You must be signed in to save transactions");
      return;
    }

    setSaving(true);
    setError(null);
    setSaveSuccess(null);

    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          transactions,
          user_id: session.user.id,
          // transaction_name is optional, will auto-generate
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data?.error || "Failed to save transaction");
        setSaving(false);
        return;
      }

      setSaveSuccess(`Saved successfully as "${data.transaction.transaction_name}"!`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    setTransactions([]);
    setPdfText("");
    setSaveSuccess(null);
  };


  if (isPending) {
    return (
      <div className="font-sans min-h-screen p-8 sm:p-20 flex items-center justify-center">
        <p>Loading...</p>
      </div>
    );
  }

  if (!session) {
    router.push('/login');
    return null;
  }

  return (
    <div className="font-sans min-h-screen p-8 sm:p-20">
      <div className="flex justify-between items-center mb-6 max-w-4xl">
        <div>
          <h1 className="text-xl font-semibold">Welcome, {session.user?.name || session.user?.email}</h1>
          <p className="text-sm text-gray-600">{session.user?.email}</p>
        </div>
        <Button onClick={handleSignOut} variant="outline">
          Sign Out
        </Button>
      </div>

      <form onSubmit={onAction} className="grid grid-cols-1 gap-3 max-w-xl">
        <Input type="file" name="file" accept="application/pdf" required />
        <div className="flex gap-2">
          <Button type="submit" disabled={loading}>{loading ? "Parsing..." : "Upload & Parse"}</Button>
          <Button type="button" onClick={downloadCSV} disabled={!transactions.length}>Download CSV</Button>
          <Button type="button" onClick={handleSaveToDatabase} disabled={!transactions.length || saving}>
            {saving ? "Saving..." : "Save to Database"}
          </Button>
        </div>
      </form>

      {error && <div className="mt-4 text-red-600">{error}</div>}
      {saveSuccess && <div className="mt-4 text-green-600">{saveSuccess}</div>}

      {transactions.length > 0 && (
        <div className="mt-6 max-w-4xl">
          <h3 className="text-lg font-medium mb-2">Parsed Transactions ({transactions.length})</h3>
          <div className="overflow-x-auto border rounded">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="p-2 text-left">Date</th>
                  <th className="p-2 text-left">Post</th>
                  <th className="p-2 text-left">Title</th>
                  <th className="p-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t, i) => (
                  <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-gray-50"}>
                    <td className="p-2">{t.date ?? "-"}</td>
                    <td className="p-2">{t.post ?? "-"}</td>
                    <td className="p-2">{t.title}</td>
                    <td className="p-2 text-right">{typeof t.amount === "number" ? t.amount.toFixed(2) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {pdfText && (
        <div className="mt-6 p-4 border rounded max-w-4xl whitespace-pre-wrap">
          <h4 className="font-medium mb-2">Raw extracted text</h4>
          <div className="text-xs">{pdfText}</div>
        </div>
      )}
    </div>
  );
}
