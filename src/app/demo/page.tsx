import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { demoEnabled } from "@/lib/demo";
import DemoStarter from "./DemoStarter";

// Both guards below are per-request decisions. Without this the route is
// prerendered and the session check never runs against the real caller.
export const dynamic = "force-dynamic";

/**
 * Linkable entry point for the demo — the URL that goes on a résumé.
 *
 * Both guards run before anything is created. The session check matters most:
 * signing in anonymously replaces whatever session the browser already holds,
 * so a real user who followed this link would otherwise be silently swapped
 * into a throwaway sandbox and lose their own account's view.
 */
export default async function DemoPage() {
  if (!demoEnabled()) redirect("/login");

  const session = await auth.api.getSession({ headers: await headers() });
  if (session) redirect("/");

  return <DemoStarter />;
}
