"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function OnboardingPage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [company, setCompany] = useState("");
  const [phone, setPhone] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: session, isPending, refetch } = useSession();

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
      setError("You must accept the terms and conditions");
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
    <div className="font-sans min-h-screen p-8 sm:p-20 flex items-center justify-center">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold mb-2">Welcome to Credit Management!</h1>
          <p className="text-gray-600">Let&#39;s set up your profile to get started</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Display Name */}
          <div>
            <label htmlFor="displayName" className="block text-sm font-medium mb-1">
              Display Name <span className="text-red-500">*</span>
            </label>
            <Input
              id="displayName"
              type="text"
              placeholder="John Doe"
              value={displayName}
              maxLength={80}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>

          {/* Company */}
          <div>
            <label htmlFor="company" className="block text-sm font-medium mb-1">
              Company <span className="text-gray-400">(optional)</span>
            </label>
            <Input
              id="company"
              type="text"
              placeholder="Acme Inc."
              value={company}
              maxLength={120}
              onChange={(e) => setCompany(e.target.value)}
            />
          </div>

          {/* Phone */}
          <div>
            <label htmlFor="phone" className="block text-sm font-medium mb-1">
              Phone Number <span className="text-gray-400">(optional)</span>
            </label>
            <Input
              id="phone"
              type="tel"
              placeholder="+1 (555) 123-4567"
              value={phone}
              maxLength={40}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>

          {/* Terms and Conditions */}
          <div className="flex items-start space-x-2">
            <input
              id="terms"
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => setAcceptedTerms(e.target.checked)}
              className="mt-1"
            />
            <label htmlFor="terms" className="text-sm">
              I accept the{" "}
              <a href="/terms" className="text-blue-600 hover:underline" target="_blank">
                Terms and Conditions
              </a>{" "}
              and{" "}
              <a href="/privacy" className="text-blue-600 hover:underline" target="_blank">
                Privacy Policy
              </a>
            </label>
          </div>

          {error && <div className="text-red-600 text-sm">{error}</div>}

          <Button type="submit" disabled={loading} className="w-full">
            {loading ? "Completing Setup..." : "Complete Setup"}
          </Button>
        </form>
      </div>
    </div>
  );
}
