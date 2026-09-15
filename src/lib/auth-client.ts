import { createAuthClient } from "better-auth/react";

// No baseURL: better-auth falls back to `window.location.origin`, so the
// client always talks to whatever host/port actually served the page
// instead of a value hardcoded (and easy to drift) in NEXT_PUBLIC_BASE_URL.
export const authClient = createAuthClient();

export const { signIn, signOut, useSession } = authClient;
