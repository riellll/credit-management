/**
 * The provider-neutral shape of one chat turn.
 *
 * POST /api/chat validates the browser's messages into this shape once, and
 * each provider adapter (claude.ts, gemini.ts) translates it into its own SDK's
 * format. The image block mirrors Anthropic's because that is what the chat
 * panel already sends.
 */

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

export type ChatContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: AllowedImageType; data: string } };

export type ChatMessage = {
  role: 'user' | 'assistant';
  content: string | ChatContentBlock[];
};

/**
 * What the route streams to the browser, one JSON object per line. Every
 * provider must produce exactly these, so the chat panel never needs to know
 * which model answered.
 */
export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'proposal'; proposal: unknown };

export type ChatRequest = {
  system: string;
  messages: ChatMessage[];
};

/** An HTTP status and a message safe to show the user. */
export type ProviderError = { status: number; message: string };

export type ChatProviderId = 'claude' | 'gemini';

export interface ChatProvider {
  id: ChatProviderId;
  /**
   * Streams the model's reply. Request failures (bad key, rate limit) must
   * throw from the first `next()`, which the route awaits before it starts
   * the response, so they become a clean JSON error.
   */
  stream(request: ChatRequest): AsyncGenerator<ChatEvent>;
  /** Maps this provider's SDK errors to a user-facing response, or null if unrecognised. */
  describeError(error: unknown): ProviderError | null;
}
