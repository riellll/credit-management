"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import BrandLogo from "@/components/BrandLogo";
import { Button } from "@/components/ui/button";
import { authClient, signIn, useSession } from "@/lib/auth-client";
import BrandPanel from "./BrandPanel";

const OFFLINE_MESSAGE = "Could not connect. Check your internet connection and try again.";

type Props = {
  /** Whether this deployment offers a demo sandbox. */
  demoAvailable: boolean;
};

export default function LoginForm({ demoAvailable }: Props) {
  // Keeps the shared session store subscribed so starting a demo refreshes it
  // for the dashboard. The page has already checked the session server-side, so
  // there is nothing to wait for before showing the form.
  useSession();
  const router = useRouter();
  const [startingDemo, setStartingDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The auth client returns server errors but throws when the request never
  // gets through, so both handlers need the catch as well as the error check.
  const handleGoogleSignIn = async () => {
    setError(null);
    try {
      const { error: signInError } = await signIn.social({
        provider: "google",
        callbackURL: "/",
      });
      if (signInError) setError("Could not reach Google sign-in. Please try again.");
    } catch {
      setError(OFFLINE_MESSAGE);
    }
  };

  const handleDemo = async () => {
    setStartingDemo(true);
    setError(null);

    try {
      const { error: demoError } = await authClient.signIn.anonymous();
      if (demoError) {
        setStartingDemo(false);
        setError(
          "The demo is at capacity right now. Try again in a few minutes, or sign in with Google."
        );
        return;
      }
    } catch {
      setStartingDemo(false);
      setError(OFFLINE_MESSAGE);
      return;
    }

    router.push("/");
    router.refresh();
  };

  return (
    <div
      className="grid min-h-screen bg-white lg:grid-cols-2 dark:bg-[var(--surface-subtle)]"
      style={{ fontFamily: "var(--font-inter), Inter, sans-serif" }}
    >
      {/* What the app does. Below lg the form stands alone. */}
      <BrandPanel />

      <main className="flex items-center justify-center px-6 py-10">
        <div className="w-full max-w-[400px]">
          <div className="mb-10 lg:hidden">
            <BrandLogo />
          </div>

          <h1 className="text-[28px] font-bold tracking-tight" style={{ color: "var(--text-primary)" }}>
            Sign in to Spendwise
          </h1>
          <p className="mt-1.5 mb-7 text-[14px]" style={{ color: "var(--text-secondary)" }}>
            New to Spendwise? Continue with Google and we&apos;ll create your account automatically.
          </p>

          <Button onClick={handleGoogleSignIn} disabled={startingDemo} className="h-12 w-full text-[15px]" size="lg">
            <svg className="mr-1 h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            Continue with Google
          </Button>

          {demoAvailable && (
            <>
              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1" style={{ backgroundColor: "var(--border-base)" }} />
                <span className="text-xs" style={{ color: "var(--text-secondary)" }}>or</span>
                <div className="h-px flex-1" style={{ backgroundColor: "var(--border-base)" }} />
              </div>

              <Button
                onClick={handleDemo}
                disabled={startingDemo}
                variant="outline"
                className="h-12 w-full border-[#36B76B]/60 bg-[#36B76B]/10 text-[15px] text-[#15803D] hover:bg-[#36B76B]/20 hover:text-[#15803D] dark:border-[#36B76B]/60 dark:bg-[#36B76B]/10 dark:text-[#4ADE80] dark:hover:bg-[#36B76B]/20 dark:hover:text-[#4ADE80]"
                size="lg"
              >
                {!startingDemo && <Play aria-hidden="true" />}
                {startingDemo ? "Logging you in to a demo account…" : "Try the live demo"}
              </Button>

              <p className="mt-3 text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                No sign-up. You get a private demo account with sample data, and it is deleted
                automatically.
              </p>
            </>
          )}

          {error && (
            <p className="mt-4 text-[13px] text-[#EF4444]" role="alert">
              {error}
            </p>
          )}

          <p
            className="mt-8 pt-5 text-xs leading-relaxed"
            style={{ color: "var(--text-secondary)", borderTop: "1px solid var(--border-base)" }}
          >
            By continuing, you agree to our{" "}
            <a href="/terms" className="text-[#15803D] underline underline-offset-2 hover:opacity-80 dark:text-[#4ADE80]">
              Terms of Service
            </a>{" "}
            and{" "}
            <a href="/privacy" className="text-[#15803D] underline underline-offset-2 hover:opacity-80 dark:text-[#4ADE80]">
              Privacy Policy
            </a>
            .
          </p>
        </div>
      </main>
    </div>
  );
}
