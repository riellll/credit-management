"use client";

import { useSession } from "@/lib/auth-client";
import { redirect } from "next/navigation";
import LeftSidebar from "@/components/dashboard/LeftSidebar";
import DemoBanner from "@/components/dashboard/DemoBanner";
import AIAssistantPanel from "@/components/dashboard/AIAssistantPanel";
import AIChatBubble from "@/components/dashboard/ai/AIChatBubble";
import { AIChatProvider } from "@/components/dashboard/ai/AIChatContext";
import QueryProvider from "@/components/providers/QueryProvider";

interface Props {
  children: React.ReactNode;
}

export default function DashboardLayout({ children }: Props) {
  const { data: session, isPending } = useSession();

  if (isPending) {
    return (
      <div className="h-screen flex items-center justify-center" style={{ backgroundColor: "var(--surface-subtle)" }}>
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
          <p className="text-[13px]" style={{ color: "var(--text-secondary)" }}>Loading...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    redirect("/login");
  }

  // Middleware only sees whether a cookie exists, so the onboarding gate lives
  // here, on the validated session that is already loaded.
  if (!session.user.isOnboarded) {
    redirect("/onboarding");
  }

  return (
    <QueryProvider>
      <AIChatProvider>
        <div
          className="flex flex-col h-screen overflow-hidden"
          style={{ backgroundColor: "var(--surface-subtle)", fontFamily: "var(--font-inter), Inter, sans-serif" }}
        >
          {/* Renders null for everyone who is not in a demo sandbox. */}
          <DemoBanner />
          <div className="flex flex-1 overflow-hidden">
            <LeftSidebar session={session} />
            {children}
            <AIAssistantPanel />
          </div>
        </div>
        <AIChatBubble />
      </AIChatProvider>
    </QueryProvider>
  );
}
