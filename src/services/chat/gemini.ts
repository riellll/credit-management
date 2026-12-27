import { ApiError, GoogleGenAI, type Content, type Part } from '@google/genai';
import { PROPOSE_TRANSACTION } from './prompt';
import type { ChatEvent, ChatMessage, ChatProvider, ChatRequest, ProviderError } from './types';

/**
 * Gemini, used for demo sandboxes when DEMO_AI_PROVIDER=gemini.
 *
 * Intended for a free-tier key. Two things follow from that:
 * - Google may use free-tier prompts to improve its models, so this must never
 *   serve a real account. The chat panel tells demo visitors as much.
 * - The free tier's per-minute and per-day limits belong to the whole Google
 *   project, not to a sandbox. When they run out, demo chat answers "busy" —
 *   it deliberately does not fall back to Claude, which would quietly put the
 *   demo back on the paid bill.
 */

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

export function geminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
}

class GeminiNotConfiguredError extends Error {
  constructor() {
    super('GEMINI_API_KEY is not set but DEMO_AI_PROVIDER=gemini');
    this.name = 'GeminiNotConfiguredError';
  }
}

let client: GoogleGenAI | null = null;
function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new GeminiNotConfiguredError();
  client ??= new GoogleGenAI({ apiKey });
  return client;
}

function toParts(content: ChatMessage['content']): Part[] {
  if (typeof content === 'string') return content.trim() ? [{ text: content }] : [];
  return content.flatMap((block): Part[] => {
    if (block.type === 'text') return block.text.trim() ? [{ text: block.text }] : [];
    return [{ inlineData: { mimeType: block.source.media_type, data: block.source.data } }];
  });
}

/**
 * Gemini calls the assistant "model" and rejects empty turns. A turn where the
 * assistant only proposed a transaction replays from the panel as empty text,
 * so those are dropped, and the neighbours they leave adjacent are merged.
 */
function toContents(messages: ChatMessage[]): Content[] {
  const contents: Content[] = [];
  for (const m of messages) {
    const parts = toParts(m.content);
    if (parts.length === 0) continue;
    const role = m.role === 'assistant' ? 'model' : 'user';
    const last = contents[contents.length - 1];
    if (last?.role === role) last.parts = [...(last.parts ?? []), ...parts];
    else contents.push({ role, parts });
  }
  return contents;
}

async function* stream({ system, messages }: ChatRequest): AsyncGenerator<ChatEvent> {
  const response = await getClient().models.generateContentStream({
    model: geminiModel(),
    contents: toContents(messages),
    config: {
      systemInstruction: system,
      // Higher than Claude's 1024: on models that think, thinking tokens count
      // against this, and running out mid-reply cuts the answer off.
      maxOutputTokens: 2048,
      tools: [
        {
          functionDeclarations: [
            {
              name: PROPOSE_TRANSACTION.name,
              description: PROPOSE_TRANSACTION.description,
              parametersJsonSchema: PROPOSE_TRANSACTION.schema,
            },
          ],
        },
      ],
    },
  });

  for await (const chunk of response) {
    for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
      if (part.thought) continue; // reasoning summaries, not the reply
      if (part.text) {
        yield { type: 'text', text: part.text };
      } else if (part.functionCall?.name === PROPOSE_TRANSACTION.name) {
        // Gemini delivers each function call whole, so there is nothing to buffer.
        yield { type: 'proposal', proposal: part.functionCall.args ?? {} };
      }
    }
  }
}

type QuotaViolation = { quotaId?: string; quotaValue?: string };

/**
 * The quotas a 429 says were exceeded. Google publishes no free-tier numbers
 * and has no API to read them, but each 429 names the quota it hit and its
 * value, e.g. GenerateRequestsPerDayPerProjectPerModel-FreeTier = 500. That is
 * the most reliable way to learn the real limit for DEMO_GLOBAL_CHAT_DAILY_CAP.
 */
function quotaViolations(error: ApiError): QuotaViolation[] {
  try {
    const outer = JSON.parse(error.message) as { error?: { message?: string } };
    const inner = JSON.parse(outer.error?.message ?? '') as {
      error?: { details?: Array<{ '@type'?: string; violations?: QuotaViolation[] }> };
    };
    return (inner.error?.details ?? [])
      .filter((d) => d['@type']?.endsWith('google.rpc.QuotaFailure'))
      .flatMap((d) => d.violations ?? []);
  } catch {
    return [];
  }
}

function describeError(error: unknown): ProviderError | null {
  if (error instanceof GeminiNotConfiguredError) {
    return { status: 503, message: 'The AI is not set up yet. Please try again later.' };
  }
  if (!(error instanceof ApiError)) return null;

  if (error.status === 429) {
    const violations = quotaViolations(error);
    for (const v of violations) {
      console.warn(`Gemini quota exceeded: ${v.quotaId ?? 'unknown'} (limit ${v.quotaValue ?? '?'}) on ${geminiModel()}`);
    }
    if (violations.some((v) => /PerDay/i.test(v.quotaId ?? ''))) {
      return {
        status: 429,
        message:
          "The demo AI has used up today's free allowance. It resets at midnight Pacific time — " +
          'sign in with Google for your own account and full limits.',
      };
    }
    return {
      status: 429,
      message: 'The AI is busy right now. Please try again in a minute.',
    };
  }
  // Google's "model is overloaded" — temporary, so say so rather than "failed".
  if (error.status === 503) {
    return { status: 503, message: 'The AI is busy right now. Please try again in a minute.' };
  }
  // Gemini reports a bad key as 400 INVALID_ARGUMENT rather than 401.
  if (error.status === 401 || error.status === 403 || /api key/i.test(error.message)) {
    return { status: 503, message: 'AI is not configured correctly (invalid API key).' };
  }
  if (error.status === 404) {
    return { status: 503, message: 'AI is not configured correctly (unknown model).' };
  }
  return { status: 502, message: 'The AI request failed. Please try again.' };
}

export const geminiProvider: ChatProvider = { id: 'gemini', stream, describeError };
