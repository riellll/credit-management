"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import BrandLogo from "@/components/BrandLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const LABEL_CLASS = "mb-1.5 block text-[13px] font-medium";

function Optional() {
  return (
    <span className="font-normal" style={{ color: "var(--text-secondary)" }}>
      (optional)
    </span>
  );
}

export default function OnboardingPage() {
  const router = useRouter();
  // null until edited, so the field can start from the name Google gave us.
  const [editedName, setEditedName] = useState<string | null>(null);
  const [company, setCompany] = useState("");
  const [phone, setPhone] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: session, isPending, refetch } = useSession();
  const displayName = editedName ?? session?.user.name ?? "";

  // Middleware only checks that a session cookie exists, so validity and
  // onboarding state are checked here against the real session.
  useEffect(() => {
    if (isPending) return;
    if (!session) router.replace("/login");
    else if (session.user.isOnboarded) router.replace("/");
  }, [session, isPending, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!acceptedTerms) {
      setError("Accept the Terms of Service and Privacy Policy to continue.");
      return;
    }

    if (!displayName.trim()) {
      setError("Display name is required");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          displayName: displayName.trim(),
          company: company.trim() || undefined,
          phone: phone.trim() || undefined,
          acceptedTerms,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data?.error || "Failed to complete onboarding");
        setLoading(false);
        return;
      }

      // The dashboard layout gates on the client-side session, which still
      // holds `isOnboarded: false` until refetched — skipping this bounces the
      // user straight back here.
      await refetch();
      router.push("/");
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  };

  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center px-4 py-10"
      style={{
        backgroundColor: "var(--surface-subtle)",
        color: "var(--text-primary)",
        fontFamily: "var(--font-inter), Inter, sans-serif",
      }}
    >
      <div className="w-full max-w-[440px]">
        <div className="mb-6 flex justify-center">
          <BrandLogo />
        </div>

        <div
          className="rounded-xl p-6 sm:p-8"
          style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border-base)" }}
        >
          <h1 className="text-[22px] font-bold tracking-tight">Set up your profile</h1>
          <p className="mt-1 mb-6 text-[14px]" style={{ color: "var(--text-secondary)" }}>
            You only need to do this once.
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="displayName" className={LABEL_CLASS}>
                Display name
              </label>
              <Input
                id="displayName"
                type="text"
                autoComplete="name"
                placeholder="Juan Dela Cruz"
                value={displayName}
                maxLength={80}
                onChange={(e) => setEditedName(e.target.value)}
                required
              />
            </div>

            <div>
              <label htmlFor="company" className={LABEL_CLASS}>
                Company <Optional />
              </label>
              <Input
                id="company"
                type="text"
                autoComplete="organization"
                value={company}
                maxLength={120}
                onChange={(e) => setCompany(e.target.value)}
              />
            </div>

            <div>
              <label htmlFor="phone" className={LABEL_CLASS}>
                Phone number <Optional />
              </label>
              <Input
                id="phone"
                type="tel"
                autoComplete="tel"
                placeholder="+63 917 123 4567"
                value={phone}
                maxLength={40}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>

            <div className="flex items-start gap-2.5 pt-1">
              <input
                id="terms"
                type="checkbox"
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#36B76B]"
              />
              <label
                htmlFor="terms"
                className="text-[13px] leading-relaxed"
                style={{ color: "var(--text-medium)" }}
              >
                I accept the{" "}
                <a href="/terms" className="font-medium underline underline-offset-2" target="_blank">
                  Terms of Service
                </a>{" "}
                and{" "}
                <a href="/privacy" className="font-medium underline underline-offset-2" target="_blank">
                  Privacy Policy
                </a>
              </label>
            </div>

            {error && (
              <p className="text-[13px] text-[#EF4444]" role="alert">
                {error}
              </p>
            )}

            <Button
              type="submit"
              disabled={loading}
              size="lg"
              className="w-full bg-[#36B76B] text-white hover:bg-[#2FA35E]"
            >
              {loading ? "Setting up…" : "Go to my dashboard"}
            </Button>
          </form>
        </div>

        <p
          className="mt-5 px-2 text-center text-[13px] leading-relaxed"
          style={{ color: "var(--text-secondary)" }}
        >
          Next, upload your first statement from the dashboard. A PDF or CSV from your card or
          e-wallet works.
        </p>
      </div>
    </main>
  );
}
