import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import connectDB from "@/lib/mongodb";
import BetterAuthUser from "@/models/BetterAuthUser";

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
    const { displayName, company, phone, acceptedTerms } = body;

    // Validate required fields
    if (!displayName || !displayName.trim()) {
      return NextResponse.json(
        { error: "Display name is required" },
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
          company: company?.trim() || null,
          phone: phone?.trim() || null,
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
        error: "Failed to complete onboarding",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
