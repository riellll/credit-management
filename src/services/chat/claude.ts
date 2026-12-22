import Anthropic from '@anthropic-ai/sdk';
import { PROPOSE_TRANSACTION } from './prompt';
import type { ChatEvent, ChatProvider, ChatRequest, ProviderError } from './types';

const MODEL = 'claude-haiku-4-5-20251001';

let client: Anthropic | null = null;
function getClient(): Anthropic {
  client ??= new Anthropic();
  return client;
}

const proposeTransactionTool: Anthropic.Tool = {
  name: PROPOSE_TRANSACTION.name,
  description: PROPOSE_TRANSACTION.description,
  input_schema: PROPOSE_TRANSACTION.schema,
};

async function* stream({ system, messages }: ChatRequest): AsyncGenerator<ChatEvent> {
  const response = getClient().messages.stream({
    model: MODEL,
    max_tokens: 1024,
    // Cache the system prompt (which carries the transaction data). Follow-up
    // messages in the same conversation reuse it at ~10% of the input cost.
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    tools: [proposeTransactionTool],
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
  });

  // Buffers the partial_json deltas for any in-flight tool_use content block,
  // keyed by its block index (a single turn can contain more than one).
  const toolBuffers = new Map<number, { name: string; json: string }>();

  for await (const chunk of response) {
    if (chunk.type === 'content_block_start' && chunk.content_block.type === 'tool_use') {
      toolBuffers.set(chunk.index, { name: chunk.content_block.name, json: '' });
      continue;
    }

    if (chunk.type === 'content_block_delta') {
      if (chunk.delta.type === 'text_delta') {
        yield { type: 'text', text: chunk.delta.text };
      } else if (chunk.delta.type === 'input_json_delta') {
        const buf = toolBuffers.get(chunk.index);
        if (buf) buf.json += chunk.delta.partial_json;
      }
      continue;
    }

    if (chunk.type === 'content_block_stop') {
      const buf = toolBuffers.get(chunk.index);
      if (!buf) continue;
      toolBuffers.delete(chunk.index);
      if (buf.name !== PROPOSE_TRANSACTION.name) continue;
      try {
        yield { type: 'proposal', proposal: JSON.parse(buf.json || '{}') };
      } catch (parseErr) {
        console.error('Failed to parse tool_use input JSON:', parseErr, buf.json);
      }
    }
  }
}

function describeError(error: unknown): ProviderError | null {
  if (!(error instanceof Anthropic.APIError)) return null;
  const status = error.status ?? 502;
  const message =
    status === 401
      ? 'AI is not configured correctly (invalid API key).'
      : status === 400 && /credit balance/i.test(error.message)
      ? 'The AI account is out of credits. Please add credits in the Anthropic console.'
      : status === 429
      ? 'The AI is busy right now. Please try again in a moment.'
      : 'The AI request failed. Please try again.';
  return { status, message };
}

export const claudeProvider: ChatProvider = { id: 'claude', stream, describeError };
