"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBilling, billingKey } from "@/hooks/useBilling";
import { useSession } from "@/lib/auth-client";
import ExtendProModal from "@/components/dashboard/ExtendProModal";

/** Formats integer centavos for display, e.g. 49900 -> "₱499.00". */
function formatCentavos(centavos: number, currency: string): string {
  const symbol = currency === "PHP" ? "₱" : "";
  return `${symbol}${(centavos / 100).toFixed(2)}`;
}

function BillingContent() {
  const params = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const { data: billing, isLoading } = useBilling();

  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState(false);
  // Counts up on every "Check again", to start the poll below over.
  const [checkRound, setCheckRound] = useState(0);
  const [slowPayment, setSlowPayment] = useState(false);
  const [showExtendConfirm, setShowExtendConfirm] = useState(false);

  const returnStatus = params.get("status");
  const isPro = billing?.plan === "pro";
  // A sandbox gets Pro's features without ever having paid, so it drives the
  // feature-state UI but must never reach checkout.
  const isDemo = billing?.plan === "demo";
  const hasProFeatures = isPro || isDemo;
  const userId = session?.user?.id;
  const awaitingPayment = returnStatus === "success" && Boolean(userId) && !hasProFeatures;
  // Not while a payment may still land, or they could pay twice.
  const payLocked = isDemo || awaitingPayment;
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The user lands back here the moment they pay, but the webhook that flips the
  // row travels separately and can arrive a beat later. Poll briefly rather than
  // telling them the upgrade did not work. After 20 seconds, say that it is slow:
  // silence reads as a failed payment, and invites a second one.
  useEffect(() => {
    if (!awaitingPayment) return;

    setSlowPayment(false);
    let attempts = 0;
    const poll = setInterval(() => {
      attempts += 1;
      queryClient.invalidateQueries({ queryKey: billingKey(userId) });
      if (attempts >= 10) {
        clearInterval(poll);
        setSlowPayment(true);
      }
    }, 2000);

    return () => clearInterval(poll);
  }, [awaitingPayment, checkRound, userId, queryClient]);

  // Once Pro lands, drop the query string so a refresh is clean.
  useEffect(() => {
    if (isPro && returnStatus) router.replace("/billing");
  }, [isPro, returnStatus, router]);

  const handleCheckAgain = (e: React.MouseEvent<HTMLButtonElement>) => {
    // The button goes away while checking, which would send keyboard focus back
    // to the top of the document. As in RetryButton, no outline after a tap.
    const heading = headingRef.current;
    if (heading) {
      heading.style.outline = e.currentTarget.matches(":focus-visible") ? "" : "none";
      heading.focus({ preventScroll: true });
    }
    setCheckRound((n) => n + 1);
  };

  // A first purchase goes straight to PayMongo. An extension asks first: the
  // customer is already Pro, so the charge is optional and they should see the
  // arithmetic — days left, price, resulting date — before their money moves.
  const handleUpgradeClick = () => {
    if (isPro && billing?.expiresAt) {
      setShowExtendConfirm(true);
      return;
    }
    void handleUpgrade();
  };

  const handleUpgrade = async () => {
    setCheckoutError(null);
    setRedirecting(true);
    try {
      const res = await fetch("/api/checkout", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.checkoutUrl) {
        throw new Error(data?.error ?? "Could not start checkout.");
      }
      // Hand off to the hosted page — card details never touch this app.
      window.location.href = data.checkoutUrl as string;
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : "Could not start checkout.");
      setRedirecting(false);
    }
  };

  return (
    <main className="flex-1 overflow-y-auto">
      <div className="max-w-[900px] mx-auto px-6 py-6 pb-24">
        <div className="mb-6">
          <h1 ref={headingRef} tabIndex={-1} className="w-fit" style={{ fontSize: "22px", fontWeight: 700, color: "var(--text-primary)", letterSpacing: "-0.025em", lineHeight: 1.2 }}>
            Billing
          </h1>
          <p style={{ fontSize: "13px", color: "var(--text-secondary)", marginTop: "4px" }}>
            Manage your Spendwise plan
          </p>
        </div>

        {returnStatus === "cancelled" && (
          <div
            className="mb-4 rounded-lg px-4 py-3"
            style={{ backgroundColor: "rgba(244, 161, 58, 0.1)", border: "1px solid rgba(244, 161, 58, 0.3)" }}
          >
            <p style={{ fontSize: "13px", color: "var(--text-primary)" }}>
              Checkout was cancelled — you have not been charged.
            </p>
          </div>
        )}

        {awaitingPayment && (
          <div
            className="mb-4 rounded-lg px-4 py-3 flex flex-wrap items-center gap-3"
            style={
              slowPayment
                ? { backgroundColor: "rgba(244, 161, 58, 0.1)", border: "1px solid rgba(244, 161, 58, 0.3)" }
                : { backgroundColor: "rgba(54, 183, 107, 0.1)", border: "1px solid rgba(54, 183, 107, 0.3)" }
            }
          >
            {/* One element for both messages: screen readers only announce text
                added to a status element that was already there. */}
            <div role="status" className="flex flex-1 items-center gap-3 max-sm:basis-full">
              {slowPayment ? (
                <>
                  <TriangleAlert size={18} color="#F4A13A" aria-hidden="true" className="shrink-0" />
                  <p style={{ fontSize: "13px", color: "var(--text-primary)", lineHeight: 1.5 }}>
                    We haven&apos;t received confirmation of your payment yet. This can take a few minutes, so please
                    don&apos;t pay again.
                  </p>
                </>
              ) : (
                <>
                  <div className="w-4 h-4 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
                  <p style={{ fontSize: "13px", color: "var(--text-primary)" }}>
                    Confirming your payment with PayMongo…
                  </p>
                </>
              )}
            </div>
            {slowPayment && (
              <Button onClick={handleCheckAgain} className="bg-[#36B76B] text-white hover:bg-[#2da55e] max-sm:ml-auto">
                Check again
              </Button>
            )}
          </div>
        )}

        {isLoading || !billing ? (
          <div className="rounded-xl p-6" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
            <p style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Loading plan…</p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {/* Current plan */}
            <div className="rounded-xl p-5" style={{ backgroundColor: "var(--surface)", border: "1px solid var(--border)" }}>
              <div className="flex items-center justify-between mb-3">
                <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>Current plan</span>
                <span
                  className="rounded-full px-2 py-0.5"
                  style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    color: hasProFeatures ? "#36B76B" : "var(--text-secondary)",
                    backgroundColor: hasProFeatures ? "rgba(54, 183, 107, 0.12)" : "var(--surface-subtle)",
                  }}
                >
                  {isDemo ? "DEMO" : isPro ? "PRO" : "FREE"}
                </span>
              </div>

              <p style={{ fontSize: "20px", fontWeight: 700, color: "var(--text-primary)" }}>
                {isDemo ? `${billing.planName} (Demo)` : hasProFeatures ? billing.planName : "Free plan"}
              </p>

              <ul className="mt-4 space-y-2">
                <li style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                  {billing.limits.daily} AI messages per day
                </li>
                <li style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                  {billing.limits.monthly} AI messages per month
                </li>
                <li style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                  Unlimited statement uploads
                </li>
              </ul>

              {isDemo && billing.expiresAt && (
                <p className="mt-4" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  {new Date(billing.expiresAt) <= new Date()
                    ? "This demo account has expired. It and everything in it are being deleted shortly."
                    : `Pro features are on for this demo. The demo account and everything in it are deleted after ${new Date(
                        billing.expiresAt
                      ).toLocaleString()}.`}
                </p>
              )}
              {isPro && billing.expiresAt && (
                <p className="mt-4" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  Active until {new Date(billing.expiresAt).toLocaleDateString()}
                </p>
              )}
              {!hasProFeatures && billing.expiresAt && new Date(billing.expiresAt) <= new Date() && (
                <p className="mt-4" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  Pro expired {new Date(billing.expiresAt).toLocaleDateString()} — renew anytime to pick back up.
                </p>
              )}
            </div>

            {/* Upgrade / renew — always available, since Pro is a time-boxed pass rather than a lifetime purchase */}
            <div className="rounded-xl p-5" style={{ backgroundColor: "var(--surface)", border: "1px solid #36B76B" }}>
              <span style={{ fontSize: "13px", color: "var(--text-secondary)" }}>{isPro ? "Extend" : "Upgrade"}</span>
              <p className="mt-1" style={{ fontSize: "20px", fontWeight: 700, color: "var(--text-primary)" }}>
                {billing.planName}
              </p>
              <p className="mt-1" style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                <span style={{ fontSize: "24px", fontWeight: 700, color: "var(--text-primary)" }}>
                  {formatCentavos(billing.amount, billing.currency)}
                </span>
                {` / ${billing.durationDays} days — no auto-renewal`}
              </p>

              <ul className="mt-4 space-y-2">
                {isPro ? (
                  <li style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                    {`Adds ${billing.durationDays} more days on top of your remaining time — nothing is lost by renewing early`}
                  </li>
                ) : (
                  <>
                    <li style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                      {billing.proLimits.daily} AI messages per day
                      <span style={{ color: "#36B76B" }}>{` (up from ${billing.freeLimits.daily})`}</span>
                    </li>
                    <li style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                      {billing.proLimits.monthly} AI messages per month
                      <span style={{ color: "#36B76B" }}>{` (up from ${billing.freeLimits.monthly})`}</span>
                    </li>
                  </>
                )}
                <li style={{ fontSize: "13px", color: "var(--text-secondary)" }}>
                  Pay with card, GCash, GrabPay or Maya
                </li>
              </ul>

              <button
                onClick={handleUpgradeClick}
                disabled={redirecting || payLocked}
                className={`mt-5 w-full rounded-lg py-2.5 transition-opacity disabled:cursor-not-allowed ${payLocked ? "" : "disabled:opacity-60"}`}
                style={{
                  // Grey instead of faded: a locked button says why it is locked.
                  ...(payLocked
                    ? { backgroundColor: "var(--surface-subtle)", color: "var(--text-secondary)", boxShadow: "inset 0 0 0 1px var(--border-base)" }
                    : { backgroundColor: "#36B76B", color: "#fff" }),
                  fontSize: "13px",
                  fontWeight: 600,
                }}
              >
                {isDemo
                  ? "Checkout is disabled in the demo"
                  : redirecting
                  ? "Redirecting to PayMongo…"
                  : awaitingPayment
                  ? slowPayment
                    ? "Waiting for your payment"
                    : "Confirming your payment…"
                  : isPro
                  ? "Extend Pro pass"
                  : "Upgrade to Pro"}
              </button>

              {isDemo && (
                <p className="mt-3" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  This is what the real upgrade looks like. Nobody can be charged from a demo
                  account — sign in with Google to use a real account.
                </p>
              )}

              {checkoutError && (
                <p className="mt-3" style={{ fontSize: "12px", color: "#EF4444" }}>
                  {checkoutError}
                </p>
              )}

              <p className="mt-3" style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                Payments are processed by PayMongo. Card details never reach Spendwise.
              </p>
            </div>
          </div>
        )}

        {showExtendConfirm && billing?.expiresAt && (
          <ExtendProModal
            expiresAt={billing.expiresAt}
            amount={billing.amount}
            currency={billing.currency}
            durationDays={billing.durationDays}
            busy={redirecting}
            onClose={() => setShowExtendConfirm(false)}
            onConfirm={() => void handleUpgrade()}
          />
        )}
      </div>
    </main>
  );
}

export default function BillingPage() {
  // useSearchParams needs a Suspense boundary so the route is not forced into
  // client-side rendering at build time.
  return (
    <Suspense fallback={<main className="flex-1" />}>
      <BillingContent />
    </Suspense>
  );
}
