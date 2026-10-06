"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { authClient, signIn, useSession } from "@/lib/auth-client";

type Props = {
  /** Whether this deployment offers a demo sandbox. */
  demoAvailable: boolean;
};

export default function LoginForm({ demoAvailable }: Props) {
  const { isPending } = useSession();
  const router = useRouter();
  const [startingDemo, setStartingDemo] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    await signIn.social({
      provider: "google",
      callbackURL: "/",
    });
  };

  const handleDemo = async () => {
    setStartingDemo(true);
    setDemoError(null);

    const { error } = await authClient.signIn.anonymous();

    if (error) {
      setStartingDemo(false);
      setDemoError(
        "The demo is at capacity right now. Try again in a few minutes, or sign in with Google."
      );
      return;
    }

    router.push("/");
    router.refresh();
  };

  if (isPending) {
    return (
      <div className="font-sans min-h-screen p-8 sm:p-20 flex items-center justify-center">
        <p>Loading...</p>
      </div>
    );
  }

  return (
    <div className="font-sans min-h-screen p-8 sm:p-20 flex items-center justify-center">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold mb-2">Credit Management</h1>
          <p className="text-gray-600">Sign in to access the PDF transaction parser</p>
        </div>

        {/* Google Sign In */}
        <Button onClick={handleGoogleSignIn} className="w-full" size="lg">
          <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24">
            <path
              fill="currentColor"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="currentColor"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="currentColor"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
              fill="currentColor"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
          Continue with Google
        </Button>

        {demoAvailable && (
          <>
            <div className="flex items-center gap-3 my-5">
              <div className="h-px flex-1 bg-gray-200" />
              <span className="text-xs text-gray-400">or</span>
              <div className="h-px flex-1 bg-gray-200" />
            </div>

            <Button
              onClick={handleDemo}
              disabled={startingDemo}
              variant="outline"
              className="w-full"
              size="lg"
            >
              {startingDemo ? "Logging you in to a demo account…" : "Try the live demo"}
            </Button>

            <p className="text-xs text-gray-500 text-center mt-3">
              No sign-up. You get a private demo account with sample data, and it is deleted
              automatically.
            </p>

            {demoError && (
              <p className="text-xs text-red-600 text-center mt-3" role="alert">
                {demoError}
              </p>
            )}
          </>
        )}

        <p className="text-xs text-gray-500 text-center mt-6">
          By continuing, you agree to our{" "}
          <a href="/terms" className="underline hover:text-gray-700">
            Terms of Service
          </a>{" "}
          and{" "}
          <a href="/privacy" className="underline hover:text-gray-700">
            Privacy Policy
          </a>
          .
        </p>
      </div>
    </div>
  );
}
