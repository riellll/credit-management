"use client";

import { useState, useRef, useEffect } from "react";
import { useAIChat } from "./ai/AIChatContext";
import { MAX_MESSAGE_CHARS } from "@/lib/chat-limits";

type ChatContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } };

type ApiContent = string | ChatContentBlock[];
type ApiMessage = { role: "user" | "assistant"; content: ApiContent };

type ProposedTransaction = {
  date: string;
  description: string;
  amount: number;
  type: "wallet" | "cash";
};

type ProposalState = {
  data: ProposedTransaction;
  status: "pending" | "saving" | "saved" | "duplicate" | "error";
  error?: string;
};

type Message = {
  role: "user" | "ai";
  content: string;
  options?: { icon: string; title: string; caption: string }[];
  proposals?: ProposalState[];
  imagePreview?: string; // data URL, display only — never persisted server-side
};

const QUICK_OPTIONS = [
  { icon: "📊", title: "Spending Summary", caption: "Analyze total spend by category" },
  { icon: "📈", title: "Income Analysis", caption: "Review income trends and sources" },
  { icon: "⚠️", title: "Unusual Activity", caption: "Flag large or irregular transactions" },
];

const INITIAL_MESSAGES: Message[] = [
  {
    role: "ai",
    content:
      "Hi! I'm your financial AI assistant. I can help you analyze your bank statements, and you can also tell me about a purchase — or attach a receipt photo — and I'll set up the transaction for you to confirm.",
    options: QUICK_OPTIONS,
  },
];

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
const VALID_TX_TYPES: ProposedTransaction["type"][] = ["wallet", "cash"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function todayIso(): string {
  return new Date().toISOString().split("T")[0];
}

/** Coerces the model's raw tool_use input into a safe, well-typed proposal. Returns null if unusable. */
function normalizeProposal(raw: unknown): ProposedTransaction | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;

  const amount = typeof r.amount === "number" ? r.amount : Number(r.amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const description = typeof r.description === "string" && r.description.trim() ? r.description.trim() : "Expense";
  const date = typeof r.date === "string" && DATE_RE.test(r.date) ? r.date : todayIso();
  const type = VALID_TX_TYPES.includes(r.type as ProposedTransaction["type"])
    ? (r.type as ProposedTransaction["type"])
    : "cash";

  return { date, description, amount, type };
}

export default function AIAssistantPanel() {
  const { isOpen, close } = useAIChat();
  const [messages, setMessages] = useState<Message[]>(INITIAL_MESSAGES);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [attachment, setAttachment] = useState<{ dataUrl: string; base64: string; mediaType: string } | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Reset to a fresh thread. No persistence yet — this just clears the
  // current conversation back to the seeded greeting.
  const startNewConversation = () => {
    if (isStreaming) return;
    setMessages(INITIAL_MESSAGES);
    setInput("");
    setAttachment(null);
    setAttachmentError(null);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file) return;

    setAttachmentError(null);

    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setAttachmentError("Please attach a JPEG, PNG, GIF, or WebP image.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setAttachmentError("Image is too large. Maximum size is 5 MB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.split(",")[1] ?? "";
      setAttachment({ dataUrl, base64, mediaType: file.type });
    };
    reader.onerror = () => setAttachmentError("Couldn't read that image. Please try again.");
    reader.readAsDataURL(file);
  };

  if (!isOpen) return null;

  const updateLastMessage = (updater: (msg: Message) => Message) => {
    setMessages((prev) => {
      const next = [...prev];
      next[next.length - 1] = updater(next[next.length - 1]);
      return next;
    });
  };

  const sendMessage = async (text: string) => {
    const pendingAttachment = attachment;
    if (!text.trim() && !pendingAttachment) return;
    if (isStreaming) return;

    const userMsg: Message = { role: "user", content: text, imagePreview: pendingAttachment?.dataUrl };
    const history = [...messages, userMsg];
    setMessages(history);
    setInput("");
    setAttachment(null);
    setAttachmentError(null);
    setIsStreaming(true);

    // Prior turns replay as plain text (the model already acted on any photo they carried —
    // no need to re-send image bytes on every follow-up request). Only the message being sent
    // right now carries the live image, built separately below.
    const priorApiMessages: ApiMessage[] = history
      .slice(0, -1)
      .filter((m, i) => !(i === 0 && m.role === "ai"))
      .map((m) => ({ role: m.role === "ai" ? "assistant" : "user", content: m.content }));

    let currentContent: ApiContent = text;
    if (pendingAttachment) {
      const blocks: ChatContentBlock[] = [];
      if (text.trim()) blocks.push({ type: "text", text });
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: pendingAttachment.mediaType, data: pendingAttachment.base64 },
      });
      currentContent = blocks;
    }

    const apiMessages: ApiMessage[] = [...priorApiMessages, { role: "user", content: currentContent }];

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
      let buffer = "";
      let assistantText = "";
      const proposals: ProposalState[] = [];

      const handleLine = (line: string) => {
        if (!line.trim()) return;
        let event: { type: string; text?: string; proposal?: unknown };
        try {
          event = JSON.parse(line);
        } catch {
          return; // malformed line — skip rather than break the whole stream
        }

        if (event.type === "text" && typeof event.text === "string") {
          assistantText += event.text;
          const snapshot = assistantText;
          updateLastMessage((m) => ({ ...m, content: snapshot }));
        } else if (event.type === "proposal") {
          const normalized = normalizeProposal(event.proposal);
          if (normalized) {
            proposals.push({ data: normalized, status: "pending" });
            const snapshot = [...proposals];
            updateLastMessage((m) => ({ ...m, proposals: snapshot }));
          }
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) handleLine(line);
      }
      if (buffer.trim()) handleLine(buffer);

      if (!assistantText.trim() && proposals.length === 0) {
        updateLastMessage((m) => ({ ...m, content: "Sorry, I didn't get a response. Please try again." }));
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

  const updateProposalField = (
    messageIndex: number,
    proposalIndex: number,
    field: keyof ProposedTransaction,
    value: string
  ) => {
    setMessages((prev) => {
      const next = [...prev];
      const msg = { ...next[messageIndex] };
      const proposals = [...(msg.proposals ?? [])];
      const target = { ...proposals[proposalIndex] };
      const data = { ...target.data };
      if (field === "amount") {
        data.amount = Number(value);
      } else if (field === "type") {
        data.type = value === "wallet" ? "wallet" : "cash";
      } else {
        data[field] = value;
      }
      target.data = data;
      proposals[proposalIndex] = target;
      msg.proposals = proposals;
      next[messageIndex] = msg;
      return next;
    });
  };

  const setProposalStatus = (
    messageIndex: number,
    proposalIndex: number,
    status: ProposalState["status"],
    error?: string
  ) => {
    setMessages((prev) => {
      const next = [...prev];
      const msg = { ...next[messageIndex] };
      const proposals = [...(msg.proposals ?? [])];
      proposals[proposalIndex] = { ...proposals[proposalIndex], status, error };
      msg.proposals = proposals;
      next[messageIndex] = msg;
      return next;
    });
  };

  const confirmAllProposals = async (messageIndex: number) => {
    const proposals = messages[messageIndex]?.proposals ?? [];
    const actionable = proposals
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => p.status === "pending" || p.status === "error");
    if (actionable.length === 0) return;

    // Flag any invalid amounts inline and leave them out of the batch — the rest still save.
    const toSave: { i: number; data: ProposedTransaction }[] = [];
    for (const { p, i } of actionable) {
      if (!Number.isFinite(p.data.amount) || p.data.amount <= 0) {
        setProposalStatus(messageIndex, i, "error", "Enter a valid amount.");
      } else {
        toSave.push({ i, data: p.data });
      }
    }
    if (toSave.length === 0) return;

    toSave.forEach(({ i }) => setProposalStatus(messageIndex, i, "saving"));

    try {
      const res = await fetch("/api/transactions/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactions: toSave.map((t) => t.data) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to save transactions");

      // The backend groups rows by date+type and only reports aggregate
      // inserted/duplicate counts per group, so a row can be marked
      // "duplicate" (rather than assumed "saved") only when its entire group
      // came back with zero inserted — meaning every row in it collided.
      const groups: { inserted: number; duplicates: number }[] = Array.isArray(data?.groups) ? data.groups : [];
      const groupOrder: string[] = [];
      const groupMembers = new Map<string, number[]>();
      toSave.forEach(({ i, data: d }) => {
        const key = `${d.date}__${d.type}`;
        if (!groupMembers.has(key)) {
          groupMembers.set(key, []);
          groupOrder.push(key);
        }
        groupMembers.get(key)!.push(i);
      });

      groupOrder.forEach((key, idx) => {
        const indices = groupMembers.get(key) ?? [];
        const group = groups[idx];
        const status = group && group.inserted === 0 && group.duplicates === indices.length ? "duplicate" : "saved";
        indices.forEach((i) => setProposalStatus(messageIndex, i, status));
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save transactions";
      toSave.forEach(({ i }) => setProposalStatus(messageIndex, i, "error", message));
    }
  };

  const confirmProposal = async (messageIndex: number, proposalIndex: number) => {
    const proposal = messages[messageIndex]?.proposals?.[proposalIndex];
    if (!proposal || proposal.status === "saving" || proposal.status === "saved") return;

    if (!Number.isFinite(proposal.data.amount) || proposal.data.amount <= 0) {
      setProposalStatus(messageIndex, proposalIndex, "error", "Enter a valid amount.");
      return;
    }

    setProposalStatus(messageIndex, proposalIndex, "saving");
    try {
      const res = await fetch("/api/transactions/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactions: [proposal.data] }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to save transaction");
      // A single-row save maps to exactly one group, so its inserted/duplicates
      // counts tell us definitively whether this row was already on file.
      const group = Array.isArray(data?.groups) ? data.groups[0] : null;
      const status = group && group.inserted === 0 && group.duplicates > 0 ? "duplicate" : "saved";
      setProposalStatus(messageIndex, proposalIndex, status);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save transaction";
      setProposalStatus(messageIndex, proposalIndex, "error", message);
    }
  };

  const dismissProposal = (messageIndex: number, proposalIndex: number) => {
    setMessages((prev) => {
      const next = [...prev];
      const msg = { ...next[messageIndex] };
      msg.proposals = (msg.proposals ?? []).filter((_, i) => i !== proposalIndex);
      next[messageIndex] = msg;
      return next;
    });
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
                <div className="flex flex-col items-end gap-1.5 max-w-[230px]">
                  {msg.imagePreview && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={msg.imagePreview}
                      alt="Attached receipt"
                      className="rounded-lg"
                      style={{ maxWidth: "160px", maxHeight: "160px", objectFit: "cover", border: "1px solid var(--border-base)" }}
                    />
                  )}
                  {msg.content && (
                    <div
                      className="px-3 py-2 rounded-xl"
                      style={{
                        fontSize: "12px",
                        color: "var(--text-primary)",
                        backgroundColor: "rgba(212,241,224,0.7)",
                        lineHeight: 1.5,
                      }}
                    >
                      {msg.content}
                    </div>
                  )}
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
                  {(msg.content || !msg.proposals?.length) && (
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
                  )}

                  {/* Proposed-transaction confirmation cards */}
                  {msg.proposals && msg.proposals.length > 0 && (
                    <div className="mt-2 flex flex-col gap-2">
                      {msg.proposals.filter((p) => p.status === "pending" || p.status === "error").length > 1 && (
                        <button
                          onClick={() => confirmAllProposals(i)}
                          className="py-1.5 rounded-md transition-all"
                          style={{ fontSize: "12px", fontWeight: 500, color: "#36B76B", border: "1px solid #36B76B", backgroundColor: "rgba(54,183,107,0.08)" }}
                        >
                          Confirm All ({msg.proposals.filter((p) => p.status === "pending" || p.status === "error").length})
                        </button>
                      )}
                      {msg.proposals.map((proposal, pi) => (
                        <div
                          key={pi}
                          className="rounded-lg p-3"
                          style={{
                            border: "1px solid var(--border-base)",
                            backgroundColor: "var(--surface-subtle)",
                            animation: `fadeInUp 0.4s ease-out ${0.1 + pi * 0.05}s both`,
                          }}
                        >
                          <p style={{ fontSize: "10px", fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.03em", marginBottom: "8px" }}>
                            {proposal.status === "saved"
                              ? "Added to your transactions"
                              : proposal.status === "duplicate"
                              ? "Already in your transactions"
                              : "Proposed transaction — review & confirm"}
                          </p>

                          <div className="flex flex-col gap-1.5">
                            <input
                              type="text"
                              value={proposal.data.description}
                              disabled={proposal.status === "saving" || proposal.status === "saved" || proposal.status === "duplicate"}
                              onChange={(e) => updateProposalField(i, pi, "description", e.target.value)}
                              placeholder="Description"
                              className="px-2 py-1.5 rounded-md disabled:opacity-70"
                              style={{ fontSize: "12px", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)", color: "var(--text-primary)" }}
                            />
                            <div className="flex gap-1.5">
                              <input
                                type="date"
                                value={proposal.data.date}
                                disabled={proposal.status === "saving" || proposal.status === "saved" || proposal.status === "duplicate"}
                                onChange={(e) => updateProposalField(i, pi, "date", e.target.value)}
                                className="flex-1 px-2 py-1.5 rounded-md disabled:opacity-70"
                                style={{ fontSize: "12px", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)", color: "var(--text-primary)" }}
                              />
                              <select
                                value={proposal.data.type}
                                disabled={proposal.status === "saving" || proposal.status === "saved" || proposal.status === "duplicate"}
                                onChange={(e) => updateProposalField(i, pi, "type", e.target.value)}
                                className="px-2 py-1.5 rounded-md disabled:opacity-70"
                                style={{ fontSize: "12px", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)", color: "var(--text-primary)" }}
                              >
                                <option value="cash">Cash</option>
                                <option value="wallet">Wallet</option>
                              </select>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span style={{ fontSize: "12px", color: "var(--text-tertiary)" }}>₱</span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={proposal.data.amount}
                                disabled={proposal.status === "saving" || proposal.status === "saved" || proposal.status === "duplicate"}
                                onChange={(e) => updateProposalField(i, pi, "amount", e.target.value)}
                                className="flex-1 px-2 py-1.5 rounded-md disabled:opacity-70"
                                style={{ fontSize: "12px", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)", color: "var(--text-primary)" }}
                              />
                            </div>
                          </div>

                          {proposal.status === "error" && (
                            <p style={{ fontSize: "10px", color: "#EF4444", marginTop: "6px" }}>{proposal.error}</p>
                          )}

                          {proposal.status !== "saved" && proposal.status !== "duplicate" && (
                            <div className="flex gap-1.5 mt-2.5">
                              <button
                                onClick={() => confirmProposal(i, pi)}
                                disabled={proposal.status === "saving"}
                                className="flex-1 py-1.5 rounded-md transition-all disabled:opacity-60"
                                style={{ fontSize: "12px", fontWeight: 500, color: "#FFFFFF", backgroundColor: "#36B76B" }}
                              >
                                {proposal.status === "saving" ? "Saving…" : "Confirm"}
                              </button>
                              <button
                                onClick={() => dismissProposal(i, pi)}
                                disabled={proposal.status === "saving"}
                                className="px-3 py-1.5 rounded-md transition-all disabled:opacity-60"
                                style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-tertiary)", border: "1px solid var(--border-base)", backgroundColor: "var(--surface)" }}
                              >
                                Dismiss
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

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
        {attachment && (
          <div className="flex items-center gap-2 mb-2 px-2 py-1.5 rounded-lg" style={{ border: "1px solid var(--border-base)", backgroundColor: "var(--surface-subtle)" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={attachment.dataUrl} alt="Attachment preview" style={{ width: "28px", height: "28px", borderRadius: "6px", objectFit: "cover" }} />
            <span style={{ fontSize: "11px", color: "var(--text-tertiary)", flex: 1 }}>Receipt attached</span>
            <button
              onClick={() => setAttachment(null)}
              aria-label="Remove attachment"
              style={{ fontSize: "11px", color: "var(--text-tertiary)" }}
            >
              Remove
            </button>
          </div>
        )}
        {attachmentError && (
          <p style={{ fontSize: "10px", color: "#EF4444", marginBottom: "6px" }}>{attachmentError}</p>
        )}
        <div
          className="flex items-center gap-2 px-3 py-2 rounded-xl"
          style={{ border: "1px solid var(--border-base)", backgroundColor: "var(--surface-subtle)" }}
        >
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept={ALLOWED_IMAGE_TYPES.join(",")}
            style={{ display: "none" }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isStreaming}
            aria-label="Attach a receipt photo"
            title="Attach a receipt photo"
            className="shrink-0 transition-colors disabled:opacity-40"
            style={{ color: attachment ? "#36B76B" : "var(--text-tertiary)" }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            maxLength={MAX_MESSAGE_CHARS}
            disabled={isStreaming}
            placeholder={isStreaming ? "Thinking..." : "Ask about your transactions, or describe a purchase..."}
            className="flex-1 bg-transparent outline-none disabled:opacity-60"
            style={{ fontSize: "12px", color: "var(--text-medium)" }}
          />
          <button
            onClick={() => sendMessage(input)}
            disabled={isStreaming || (!input.trim() && !attachment)}
            className="flex items-center justify-center shrink-0 transition-all"
            style={{
              width: "28px", height: "28px", borderRadius: "50%",
              backgroundColor: (input.trim() || attachment) && !isStreaming ? "#36B76B" : "var(--border-base)",
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={(input.trim() || attachment) && !isStreaming ? "#FFFFFF" : "#9CA3AF"} strokeWidth="2.5">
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
