import type { PlanId } from '@/lib/plans';
import { demoChatProvider } from '@/lib/demo';
import { claudeProvider } from './claude';
import { geminiProvider } from './gemini';
import type { ChatEvent, ChatProvider } from './types';

/**
 * Which model answers a user. Decided here, on the server, from the plan —
 * never from anything the browser sends — so a demo visitor can't opt back
 * into the paid provider by calling the route differently.
 *
 * Real accounts always get Claude: the Gemini key is meant to be free-tier,
 * where Google may use prompts to improve its models, and real accounts carry
 * real statements.
 */
export function chatProviderFor(plan: PlanId): ChatProvider {
  return plan === 'demo' && demoChatProvider() === 'gemini' ? geminiProvider : claudeProvider;
}

/**
 * Waits for the first event before the route commits to a streaming response.
 * Bad keys, rate limits and the like surface on that first read, so pulling it
 * here lets them become a clean JSON error instead of breaking the pipe
 * mid-stream (which the browser sees as "Failed to fetch").
 */
export async function startStream(events: AsyncGenerator<ChatEvent>): Promise<AsyncGenerator<ChatEvent>> {
  const first = await events.next();
  return (async function* () {
    if (first.done) return;
    yield first.value;
    yield* events;
  })();
}

export type { ChatEvent, ChatMessage, ChatContentBlock, AllowedImageType } from './types';
export { ALLOWED_IMAGE_TYPES } from './types';
export { buildSystemPrompt, promptToday } from './prompt';
