import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { anonymous } from "better-auth/plugins";
import { APIError, createAuthMiddleware } from "better-auth/api";
import connectDB from "./mongodb";
import mongoose from "mongoose";
import { DEMO_EMAIL_DOMAIN, DEMO_USER_NAME, demoEnabled, demoExpiryFrom } from "./demo";
import { demoCapacityReached, purgeDemoUser, seedDemoWorkspace } from "@/services/demo.service";

type Db = NonNullable<typeof mongoose.connection.db>;

// A factory rather than an inline call so the instance type is inferred from
// this exact configuration (plugins, additional fields). Annotating it as
// ReturnType<typeof betterAuth> erases those and stops type-checking.
function createAuth(db: Db) {
  return betterAuth({
    database: mongodbAdapter(db),
    // Leave unset in dev so better-auth derives the origin from the
    // incoming request (works on whatever port `next dev` actually binds
    // to). Set BETTER_AUTH_URL explicitly in production, where the
    // origin should come from config rather than a Host header.
    baseURL: process.env.BETTER_AUTH_URL,
    // Saves a name and image of any length, and the app does not use it. A page
    // to edit a profile needs its own route with limits, like onboarding has.
    disabledPaths: ["/update-user"],
    emailAndPassword: {
      enabled: false,
    },
    socialProviders: {
      google: {
        clientId: process.env.GOOGLE_CLIENT_ID as string,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
      },
    },
    user: {
      // Declared so Better Auth persists them rather than dropping them as
      // unknown keys. All three are `input: false` — they can only be set
      // server-side, never by anything a client sends. That matters most for
      // `isDemo`, which unlocks Pro features, and `isOnboarded`, which would
      // otherwise let a caller skip onboarding by posting a flag.
      additionalFields: {
        isOnboarded: { type: "boolean", required: false, input: false, defaultValue: false },
        isDemo: { type: "boolean", required: false, input: false, defaultValue: false },
        demoExpiresAt: { type: "date", required: false, input: false },
      },
    },
    hooks: {
      // Turns "demo is off" and "demo is full" into honest HTTP statuses.
      // The database hook below still enforces both, but it can only refuse
      // by returning false, which the anonymous plugin surfaces as a 500 —
      // a normal capacity limit would then read as an outage in logs and
      // monitoring. This runs first and answers properly.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-in/anonymous') return;

        if (!demoEnabled()) {
          throw new APIError('NOT_FOUND', { message: 'Demo mode is not enabled.' });
        }
        if (await demoCapacityReached()) {
          throw new APIError('SERVICE_UNAVAILABLE', {
            message: 'The demo is at capacity right now. Please try again in a few minutes.',
          });
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          // Demo sandboxes are ordinary anonymous users with three extra
          // fields stamped on at creation. Doing it here rather than in a
          // follow-up write means a sandbox is never briefly visible in a
          // half-provisioned state — no window where middleware sees a user
          // with `isOnboarded: false` and bounces them to /onboarding.
          before: async (user) => {
            if (!user.isAnonymous) return;

            // The kill switch and the capacity ceiling are enforced at the
            // point of creation, not in a route wrapper, so they hold even
            // for a caller hitting /api/auth/sign-in/anonymous directly.
            if (!demoEnabled() || (await demoCapacityReached())) return false;

            return {
              data: {
                ...user,
                name: DEMO_USER_NAME,
                isDemo: true,
                isOnboarded: true,
                demoExpiresAt: demoExpiryFrom(),
              },
            };
          },
          after: async (user) => {
            // Keyed on `isAnonymous`, not `isDemo`: the plugin sets the
            // former on the record itself, while the latter is added by the
            // before-hook above and does not survive into this callback's
            // argument. Checking `isDemo` here silently skips seeding and
            // leaves every sandbox with an empty dashboard.
            if (!user.isAnonymous) return;
            try {
              await seedDemoWorkspace(user.id);
            } catch (error) {
              // An unseeded sandbox is an empty dashboard, not a broken
              // session — let the visitor in and log it rather than failing
              // sign-in outright.
              console.error(`demo: failed to seed sandbox ${user.id}`, error);
            }
          },
        },
      },
    },
    plugins: [
      anonymous({
        // Produces temp-<id>@demo.invalid. `.invalid` is reserved by RFC 2606
        // and can never receive mail, so no scheduled email can escape to a
        // demo address even if one is ever generated for a sandbox.
        emailDomainName: DEMO_EMAIL_DOMAIN,
        generateName: () => DEMO_USER_NAME,
        // The plugin's own delete removes the user but not their transactions,
        // which nothing could then find to clean up. A demo account may only be
        // deleted by purgeDemoUser(). This also turns off the plugin's delete
        // after a Google sign-in, where onLinkAccount below has already done it.
        disableDeleteAnonymousUser: true,
        onLinkAccount: async ({ anonymousUser }) => {
          // When a demo visitor signs in with Google, this is the only thing
          // that deletes the demo account and its transactions. They are
          // discarded rather than migrated: carrying invented sample
          // transactions into someone's real account corrupts it.
          await purgeDemoUser(anonymousUser.user.id);
        },
      }),
    ],
    rateLimit: {
      // Database-backed so the counters are shared across serverless
      // instances; the in-memory default would reset on every cold start and
      // effectively rate-limit nothing in production.
      storage: "database",
      customRules: {
        // Sandbox creation writes a user plus ~120 transactions, so it is far
        // more expensive than a normal auth call and gets a tighter budget.
        // Better Auth only enables rate limiting in production by default,
        // which is why this rule does not get in the way of local testing.
        "/sign-in/anonymous": { window: 3600, max: 5 },
      },
    },
    secret: process.env.BETTER_AUTH_SECRET as string,
  });
}

// Ensure MongoDB is connected before initializing auth
let authInstance: ReturnType<typeof createAuth> | null = null;

async function getAuth(): Promise<ReturnType<typeof createAuth>> {
  if (!authInstance) {
    await connectDB();
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error("MongoDB database not initialized");
    }
    authInstance = createAuth(db);
  }
  return authInstance;
}

export const auth = await getAuth();
