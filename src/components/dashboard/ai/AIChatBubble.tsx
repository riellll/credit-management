"use client";

import { useAIChat } from "./AIChatContext";

/**
 * Floating round button pinned to the bottom-right of every dashboard page.
 * Opens the AI chat panel. Hidden while the panel is open (the panel has its
 * own close button).
 */
export default function AIChatBubble() {
  const { isOpen, open } = useAIChat();

  if (isOpen) return null;

  return (
    <button
      onClick={open}
      aria-label="Open AI assistant"
      className="fixed flex items-center justify-center transition-transform"
      style={{
        right: "24px",
        bottom: "24px",
        width: "52px",
        height: "52px",
        borderRadius: "50%",
        backgroundColor: "#36B76B",
        boxShadow: "0 6px 20px rgba(54,183,107,0.45)",
        zIndex: 50,
      }}
      onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.transform = "scale(1.06)")}
      onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.transform = "scale(1)")}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2">
        <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
      </svg>
    </button>
  );
}
