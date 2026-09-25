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
 */
export default function LoginPage() {
  return <LoginForm demoAvailable={demoEnabled()} />;
}
