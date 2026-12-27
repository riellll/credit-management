import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import connectDB from "@/lib/mongodb";
import BetterAuthUser from "@/models/BetterAuthUser";

/** Matches the maxLength attributes on the onboarding form. */
const MAX_LENGTH = { displayName: 80, company: 120, phone: 40 } as const;

/** A trimmed non-empty string, or null for anything else (missing, blank, or not a string). */
function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function POST(request: NextRequest) {
  try {
    // Get session from Better Auth
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Parse request body
    const body = await request.json();
    const { acceptedTerms } = body;
    const displayName = optionalText(body.displayName);
    const company = optionalText(body.company);
    const phone = optionalText(body.phone);

    // Validate required fields
    if (!displayName) {
      return NextResponse.json(
        { error: "Display name is required" },
        { status: 400 }
      );
    }

    if (displayName.length > MAX_LENGTH.displayName || (company?.length ?? 0) > MAX_LENGTH.company || (phone?.length ?? 0) > MAX_LENGTH.phone) {
      return NextResponse.json(
        {
          error: `Keep the display name under ${MAX_LENGTH.displayName} characters, the company under ${MAX_LENGTH.company}, and the phone under ${MAX_LENGTH.phone}.`,
        },
        { status: 400 }
      );
    }

    if (!acceptedTerms) {
      return NextResponse.json(
        { error: "You must accept the terms and conditions" },
        { status: 400 }
      );
    }

    // Connect to MongoDB
    await connectDB();

    // Update user in Better Auth's user collection with all onboarding data
    await BetterAuthUser.findByIdAndUpdate(
      session.user.id,
      {
        $set: {
          name: displayName,
          displayName: displayName,
          company,
          phone,
          isOnboarded: true,
          acceptedTerms: true,
          acceptedTermsAt: new Date(),
        },
      },
      { new: true, runValidators: true }
    );
    return NextResponse.json(
      {
        success: true,
        message: "Onboarding completed successfully",
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error completing onboarding:", error);
    return NextResponse.json(
      {
        error: "Failed to complete onboarding"
      },
      { status: 500 }
    );
  }
}
