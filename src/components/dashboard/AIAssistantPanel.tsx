"use client";

import { useState, useRef, useEffect } from "react";
import { useAIChat } from "./ai/AIChatContext";

type Message = {
  role: "user" | "ai";
  content: string;
  options?: { icon: string; title: string; caption: string }[];
};

type ApiMessage = { role: "user" | "assistant"; content: string };

const QUICK_OPTIONS = [
  { icon: "📊", title: "Spending Summary", caption: "Analyze total spend by category" },
  { icon: "📈", title: "Income Analysis", caption: "Review income trends and sources" },
  { icon: "⚠️", title: "Unusual Activity", caption: "Flag large or irregular transactions" },
];

const INITIAL_MESSAGES: Message[] = [
  {
    role: "ai",
    content: "Hi! I'm your financial AI assistant. I can help you analyze your bank statements. What would you like to know?",
    options: QUICK_OPTIONS,
  },
];

export default function AIAssistantPanel() {
  const { isOpen, close } = useAIChat();
  const [messages, setMessages] = useState<Message[]>(INITIAL_MESSAGES);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Reset to a fresh thread. No persistence yet — this just clears the
  // current conversation back to the seeded greeting.
  const startNewConversation = () => {
    if (isStreaming) return;
    setMessages(INITIAL_MESSAGES);
    setInput("");
  };

  if (!isOpen) return null;

  const sendMessage = async (text: string) => {
    if (!text.trim() || isStreaming) return;

    const userMsg: Message = { role: "user", content: text };
    const history = [...messages, userMsg];
    setMessages(history);
    setInput("");
    setIsStreaming(true);

    // Build the API conversation from the visible history (skip the seeded greeting).
    const apiMessages: ApiMessage[] = history
      .filter((m, i) => !(i === 0 && m.role === "ai"))
      .map((m) => ({ role: m.role === "ai" ? "assistant" : "user", content: m.content }));

    // Add an empty AI message we'll stream tokens into.
    setMessages((prev) => [...prev, { role: "ai", content: "" }]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: apiMessages }),
      });

      if (!res.ok || !res.body) {
        let errMsg = "Sorry, I couldn't process that request. Please try again.";
        try {
          const data = await res.json();
          if (data?.error) errMsg = data.error;
        } catch {
          /* response wasn't JSON — keep the default message */
        }
        throw new Error(errMsg);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = {
            ...next[next.length - 1],
            content: next[next.length - 1].content + chunk,
          };
          return next;
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Sorry, I couldn't process that request. Please try again.";
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { role: "ai", content: message };
        return next;
      });
    } finally {
      setIsStreaming(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  };

  return (
    <aside
      className="flex flex-col h-screen shrink-0"
      style={{
        width: "340px",
        borderLeft: "1px solid var(--border-base)",
        backgroundColor: "var(--surface)",
        animation: "slideIn 0.4s ease-out both",
      }}
    >
      <style>{`
        @keyframes slideIn {
          from { opacity: 0; transform: translateX(16px); }
          to { opacity: 1; transform: translateX(0); }
        }
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes typingBounce {
          0%, 60%, 100% { opacity: 0.3; transform: translateY(0); }
          30% { opacity: 1; transform: translateY(-3px); }
        }
        .typing-dot {
          width: 5px;
          height: 5px;
          border-radius: 50%;
          background-color: currentColor;
          display: inline-block;
          animation: typingBounce 1.2s infinite ease-in-out;
        }
      `}</style>

      {/* Header */}
      <div
        className="flex items-center justify-between px-5 py-4 shrink-0"
        style={{ borderBottom: "1px solid var(--border-base)" }}
      >
        <div className="flex items-center gap-2">
          <div
            className="flex items-center justify-center"
            style={{ width: "28px", height: "28px", borderRadius: "8px", backgroundColor: "rgba(54,183,107,0.1)" }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#36B76B" strokeWidth="2">
              <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
            </svg>
          </div>
          <span style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-primary)" }}>New conversation</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={startNewConversation}
            disabled={isStreaming}
            aria-label="New conversation"
            title="New conversation"
            className="flex items-center justify-center w-7 h-7 rounded-lg transition-all disabled:opacity-40"
            onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "var(--surface-hover)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent")}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="2">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
            </svg>
          </button>
          <button
            onClick={close}
            aria-label="Close assistant"
            title="Close"
            className="flex items-center justify-center w-7 h-7 rounded-lg transition-all"
            onMouseEnter={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "var(--surface-hover)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent")}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      {/* Chat feed */}
      <div className="flex-1 overflow-y-auto px-4 py-4" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
        {messages.map((msg, i) => (
          <div
            key={i}
            style={{ animation: `fadeInUp 0.4s ease-out ${i * 0.05}s both` }}
          >
            {msg.role === "user" ? (
              <div className="flex justify-end gap-2">
                <div
                  className="px-3 py-2 rounded-xl max-w-[230px]"
                  style={{
                    fontSize: "12px",
                    color: "var(--text-primary)",
                    backgroundColor: "rgba(212,241,224,0.7)",
                    lineHeight: 1.5,
                  }}
                >
                  {msg.content}
                </div>
                <div
                  className="flex items-center justify-center shrink-0"
                  style={{ width: "24px", height: "24px", borderRadius: "50%", backgroundColor: "var(--border-base)", fontSize: "10px", fontWeight: 600, color: "var(--text-secondary)" }}
                >
                  U
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <div
                  className="flex items-center justify-center shrink-0"
                  style={{ width: "24px", height: "24px", borderRadius: "50%", backgroundColor: "#36B76B", fontSize: "10px", fontWeight: 600, color: "#FFFFFF" }}
                >
                  AI
                </div>
                <div className="flex-1">
                  <div
                    className="px-3 py-2.5 rounded-xl"
                    style={{
                      fontSize: "12px",
                      color: "var(--text-medium)",
                      border: "1px solid var(--border-base)",
                      backgroundColor: "var(--surface)",
                      lineHeight: 1.6,
                      whiteSpace: "pre-line",
                    }}
                  >
                    {msg.content || (
                      <span className="inline-flex items-center gap-1" style={{ color: "var(--text-tertiary)" }}>
                        <span className="typing-dot" style={{ animationDelay: "0s" }} />
                        <span className="typing-dot" style={{ animationDelay: "0.15s" }} />
                        <span className="typing-dot" style={{ animationDelay: "0.3s" }} />
                      </span>
                    )}
                  </div>

                  {/* Option buttons */}
                  {msg.options && (
                    <div className="mt-2 flex flex-col gap-1.5">
                      {msg.options.map((opt, oi) => (
                        <button
                          key={oi}
                          onClick={() => sendMessage(opt.title)}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-left"
                          style={{
                            border: "1px solid var(--border-base)",
                            backgroundColor: "var(--surface)",
                            animation: `fadeInUp 0.4s ease-out ${0.1 + oi * 0.05}s both`,
                          }}
                          onMouseEnter={(e) => {
                            const el = e.currentTarget as HTMLButtonElement;
                            el.style.borderColor = "#36B76B";
                            el.style.backgroundColor = "rgba(212,241,224,0.4)";
                          }}
                          onMouseLeave={(e) => {
                            const el = e.currentTarget as HTMLButtonElement;
                            el.style.borderColor = "var(--border-base)";
                            el.style.backgroundColor = "var(--surface)";
                          }}
                        >
                          <div
                            className="flex items-center justify-center shrink-0"
                            style={{
                              width: "28px", height: "28px", borderRadius: "6px",
                              backgroundColor: "rgba(54,183,107,0.1)", fontSize: "14px",
                            }}
                          >
                            {opt.icon}
                          </div>
                          <div>
                            <p style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-primary)" }}>{opt.title}</p>
                            <p style={{ fontSize: "10px", color: "var(--text-tertiary)" }}>{opt.caption}</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Input area */}
      <div className="px-4 py-4 shrink-0" style={{ borderTop: "1px solid var(--border-base)" }}>
        <div
          className="flex items-center gap-2 px-3 py-2 rounded-xl"
          style={{ border: "1px solid var(--border-base)", backgroundColor: "var(--surface-subtle)" }}
        >
          <button className="shrink-0 transition-colors" style={{ color: "var(--text-tertiary)" }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isStreaming}
            placeholder={isStreaming ? "Thinking..." : "Ask about your transactions..."}
            className="flex-1 bg-transparent outline-none disabled:opacity-60"
            style={{ fontSize: "12px", color: "var(--text-medium)" }}
          />
          <button
            onClick={() => sendMessage(input)}
            disabled={isStreaming || !input.trim()}
            className="flex items-center justify-center shrink-0 transition-all"
            style={{
              width: "28px", height: "28px", borderRadius: "50%",
              backgroundColor: input.trim() && !isStreaming ? "#36B76B" : "var(--border-base)",
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={input.trim() && !isStreaming ? "#FFFFFF" : "#9CA3AF"} strokeWidth="2.5">
              <line x1="22" y1="2" x2="11" y2="13" />
              <polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
        </div>
        <p style={{ fontSize: "10px", color: "var(--text-tertiary)", textAlign: "center", marginTop: "8px" }}>
          AI responses are based on your uploaded statements
        </p>
      </div>
    </aside>
  );
}
