"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Menu } from "lucide-react";
import { useSession } from "@/lib/auth-client";
import { redirect, usePathname } from "next/navigation";
import BrandLogo from "@/components/BrandLogo";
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
  // Only used below `lg`, where the menu slides in instead of always showing.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  // The browser's Back button changes the page without touching the menu.
  const pathname = usePathname();
  useEffect(closeMenu, [pathname, closeMenu]);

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
          {/* Everything except the menu is inert while the menu is open, so
              the keyboard and screen readers cannot reach the dimmed page. */}
          <div inert={menuOpen}>
            {/* Renders null for everyone who is not in a demo sandbox. */}
            <DemoBanner />
            <div
              className="flex items-center gap-2 px-4 py-2 lg:hidden"
              style={{ borderBottom: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
            >
              <button
                ref={menuButtonRef}
                type="button"
                onClick={() => setMenuOpen(true)}
                aria-label="Open menu"
                aria-expanded={menuOpen}
                aria-controls="main-menu"
                className="flex h-10 w-10 items-center justify-center rounded-lg -ml-2"
                style={{ color: "var(--text-secondary)" }}
              >
                <Menu size={20} aria-hidden="true" />
              </button>
              <BrandLogo />
            </div>
          </div>
          <div className="flex flex-1 overflow-hidden">
            <LeftSidebar session={session} open={menuOpen} onClose={closeMenu} menuButtonRef={menuButtonRef} />
            <div className="flex min-w-0 flex-1" inert={menuOpen}>
              {children}
              <AIAssistantPanel />
            </div>
          </div>
        </div>
        <div inert={menuOpen}>
          <AIChatBubble />
        </div>
      </AIChatProvider>
    </QueryProvider>
  );
}
