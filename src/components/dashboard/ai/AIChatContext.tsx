"use client";

import { createContext, useContext, useState } from "react";

type AIChatContextValue = {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
};

const AIChatContext = createContext<AIChatContextValue | null>(null);

/**
 * Holds the open/closed state of the AI chat panel so any page in the
 * (dashboard) layout can toggle it. Lives in the layout, so the panel's
 * own message state survives navigation between pages (but not a refresh).
 */
export function AIChatProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);

  const value: AIChatContextValue = {
    isOpen,
    open: () => setIsOpen(true),
    close: () => setIsOpen(false),
    toggle: () => setIsOpen((v) => !v),
  };

  return <AIChatContext.Provider value={value}>{children}</AIChatContext.Provider>;
}

export function useAIChat(): AIChatContextValue {
  const ctx = useContext(AIChatContext);
  if (!ctx) throw new Error("useAIChat must be used within an AIChatProvider");
  return ctx;
}
