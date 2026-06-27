"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Surfaces in the server/Vercel logs for debugging without exposing details to the user.
    console.error("Unhandled application error:", error);
  }, [error]);

  return (
    <div className="font-sans min-h-screen p-8 sm:p-20 flex items-center justify-center">
      <div className="w-full max-w-md text-center">
        <h1 className="text-3xl font-bold mb-2">Something went wrong</h1>
        <p className="text-gray-600 mb-8">
          An unexpected error occurred. You can try again, and if it keeps happening please come back later.
        </p>
        <div className="flex items-center justify-center gap-3">
          <Button onClick={reset} size="lg">
            Try again
          </Button>
          <Button variant="outline" size="lg" onClick={() => (window.location.href = "/")}>
            Go home
          </Button>
        </div>
      </div>
    </div>
  );
}
