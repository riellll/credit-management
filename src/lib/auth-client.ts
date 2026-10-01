import { createAuthClient } from "better-auth/react";
import { anonymousClient, inferAdditionalFields } from "better-auth/client/plugins";

// No baseURL: better-auth falls back to `window.location.origin`, so the
// client always talks to whatever host/port actually served the page
// instead of a value hardcoded (and easy to drift) in NEXT_PUBLIC_BASE_URL.
export const authClient = createAuthClient({
  // Backs the "Try the live demo" entry point. Sessions are created by the
  // plugin rather than minted by hand so the cookie's name, `__Secure-` prefix
  // and signature always match what this deployment's config implies — a
  // hand-rolled cookie works on localhost and silently stops matching in
  // production, where the prefix appears.
  plugins: [
    anonymousClient(),
    // Types the server-side additional field so pages can read it off the
    // session. The onboarding redirects use it in place of a middleware lookup.
    inferAdditionalFields({ user: { isOnboarded: { type: "boolean", required: false } } }),
  ],
});

export const { signIn, signOut, useSession } = authClient;
