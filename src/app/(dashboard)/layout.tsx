"use client";

import { useSession } from "@/lib/auth-client";
import { redirect } from "next/navigation";
import LeftSidebar from "@/components/dashboard/LeftSidebar";

interface Props {
  children: React.ReactNode;
}

export default function DashboardLayout({ children }: Props) {
  const { data: session, isPending } = useSession();

  if (isPending) {
    return (
      <div className="h-screen flex items-center justify-center bg-[#F9FAFB]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-[#36B76B] border-t-transparent animate-spin" />
          <p className="text-[13px] text-[#6B7280]">Loading...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    redirect("/login");
  }

  return (
    <div
      className="flex h-screen bg-[#F9FAFB] overflow-hidden"
      style={{ fontFamily: "var(--font-inter), Inter, sans-serif" }}
    >
      <LeftSidebar session={session} />
      {children}
    </div>
  );
}
