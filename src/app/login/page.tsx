import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { demoEnabled } from "@/lib/demo";
import LoginForm from "./LoginForm";

// Read per request, so flipping DEMO_MODE_ENABLED takes effect without a
// redeploy. Prerendering would bake the build-time value into the page and
// make the kill switch useless.
export const dynamic = "force-dynamic";

/**
 * Server component so the demo kill switch stays a server-side env var. Passing
 * it down as a prop avoids a second NEXT_PUBLIC_ copy that could drift out of
 * sync with the one the auth hook actually enforces.
 *
 * The signed-in redirect lives here rather than in middleware because it needs
 * a *validated* session — middleware only sees whether a cookie is present.
 */
export default async function LoginPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session) redirect("/");

  return <LoginForm demoAvailable={demoEnabled()} />;
}
