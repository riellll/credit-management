import { NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import Anthropic from '@anthropic-ai/sdk';
import { auth } from '@/lib/auth';
import { getTransactionsByUser } from '@/services/transaction.service';
import { consumeChatQuota, refundChatQuota } from '@/services/usage.service';
import { spendOf, spendByType, statementTypeLabel } from '@/lib/transactions';
import {
  MAX_HISTORY_MESSAGES,
  MAX_IMAGES_PER_REQUEST,
  MAX_MESSAGE_CHARS,
  textLength,
  trimHistory,
} from '@/lib/chat-limits';

const client = new Anthropic();

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];
// Base64 inflates size ~4/3; cap the decoded payload around 5MB (Anthropic's per-image limit).
const MAX_IMAGE_BASE64_CHARS = 7_000_000;

type ChatContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: AllowedImageType; data: string } };

type ChatMessage = {
  role: 'user' | 'assistant';
  content: string | ChatContentBlock[];
};

// The model doesn't save anything itself — it proposes a transaction via this
// tool, the frontend renders it as a confirmation card, and the actual write
// only happens if the user taps Confirm (which hits /api/transactions/manual,
// the same endpoint the manual-entry form uses).
const proposeTransactionTool: Anthropic.Tool = {
  name: 'propose_transaction',
  description:
    "Propose one EXPENSE transaction to add to the user's records, based on something they " +
    'described in chat or a receipt/statement photo they shared. This does NOT save anything — ' +
    'it only shows the user a confirmation card so they can review, edit, and confirm before it ' +
    'is saved. If a photo contains several line items, call this tool once per item — one call ' +
    'per transaction, not a combined summary. Only call this when you are reasonably confident ' +
    'about the amount. If the amount is missing, illegible, or ambiguous, ask a clarifying ' +
    'question in your text reply instead of guessing. Do not use this for income/deposits — ' +
    'only for money going out. Do not call this for a line item that already appears in the ' +
    "Transaction Data below (matching date + description + amount) — it's already saved; " +
    'mention in your text reply that you skipped it as a duplicate instead.',
  input_schema: {
    type: 'object',
    properties: {
      date: {
        type: 'string',
        description: "Transaction date in YYYY-MM-DD format. Use today's date if none is mentioned or visible.",
      },
      description: {
        type: 'string',
        description: 'Short merchant name or description, e.g. "Starbucks" or "Grocery run".',
      },
      amount: {
        type: 'number',
        description: 'The transaction amount as a positive number, in pesos (PHP).',
      },
      type: {
        type: 'string',
        enum: ['wallet', 'cash'],
        description:
          "Where the money was spent from: 'cash' if paid in cash or unclear, 'wallet' if paid " +
          'from an e-wallet balance (Maya, GCash) or a bank transfer. Never use this for credit ' +
          'card purchases — those come from uploaded statements.',
      },
    },
    required: ['date', 'description', 'amount', 'type'],
  },
};

function buildSystemPrompt(transactions: Awaited<ReturnType<typeof getTransactionsByUser>>): string {
  const allTxs = transactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type })));
  const totalSpend = allTxs.reduce((sum, t) => sum + spendOf(t.amount), 0);
  const bySource = spendByType(allTxs);

  // Every row is spending. The only axis that varies is where it was spent
  // from, so that is what each line carries.
  const txLines = allTxs
    .slice(0, 500) // cap at 500 rows to stay within context limits
    .map((t) => `${t.date ?? 'unknown'} | ${t.title} | ₱${spendOf(t.amount).toFixed(2)} | ${statementTypeLabel(t.type)}`)
    .join('\n');

  const statementList = transactions
    .map((s) => `- ${s.transaction_name} (${s.type}, ${s.data.length} transactions)`)
    .join('\n');

  const today = new Date().toISOString().split('T')[0];

  return `You are Spendwise AI, a friendly and knowledgeable financial assistant. You help the user understand their bank statement data, provide general personal finance advice, and can add new expense transactions for them when they describe a purchase or share a photo of a receipt.

## Today's date
${today}

## User's Financial Summary
- Total statements uploaded: ${transactions.length}
- Total transactions: ${allTxs.length}
- Total spend: ₱${totalSpend.toFixed(2)}
- Spent on credit card: ₱${bySource.credit_card.toFixed(2)}
- Spent from wallet: ₱${bySource.wallet.toFixed(2)}
- Spent in cash: ₱${bySource.cash.toFixed(2)}

## Uploaded Statements
${statementList || 'No statements uploaded yet.'}

## Transaction Data
Each row: DATE | DESCRIPTION | AMOUNT | SOURCE. **Every row is money the user spent** —
Spendwise does not track income, deposits or received money, so there are no incoming
rows and no net-flow figure to report. The amount is always a positive figure spent.
SOURCE says where it was spent from: Credit Card (borrowed), Wallet (e-money balance)
or Cash. If the user asks about income, savings or net flow, say plainly that Spendwise
tracks spending only.

${txLines || 'No transactions available yet.'}

## Adding transactions
If the user describes a purchase ("I spent ₱12 on coffee yesterday") or shares a photo of a
receipt or statement, use the propose_transaction tool to suggest adding it. If the photo has
multiple line items, call the tool once per NEW item — the user can confirm them individually
or all at once, so proposing several in one turn is expected and fine. Skip any item that
already matches a row in the Transaction Data above (same date + description + amount) and
say in your text reply that you skipped it as a duplicate. Resolve relative dates ("yesterday",
"last Friday") against today's date above. Only propose expenses you're confident about — ask
a follow-up question in plain text instead of guessing if the amount or what was purchased is
unclear. This tool never saves anything by itself; the user always confirms in the UI first.

## Instructions
- Answer questions about the user's transactions clearly and concisely.
- When listing transactions, show dates, descriptions, and amounts neatly.
- You can also answer general personal finance questions (budgeting, saving tips, etc.).
- If the user hasn't uploaded any statements yet, encourage them to upload a PDF.
- Be conversational and helpful. Keep responses focused — don't dump all data unless asked.
- Format numbers with 2 decimal places and use ₱ prefix.`;
}

function isAllowedImageType(value: unknown): value is AllowedImageType {
  return typeof value === 'string' && (ALLOWED_IMAGE_TYPES as readonly string[]).includes(value);
}

/** Validates and narrows a single incoming message's content into the shape the SDK expects. */
function normalizeContent(content: unknown): string | ChatContentBlock[] | null {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;

  const blocks: ChatContentBlock[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') return null;
    const b = block as Record<string, unknown>;

    if (b.type === 'text') {
      if (typeof b.text !== 'string') return null;
      blocks.push({ type: 'text', text: b.text });
      continue;
    }

    if (b.type === 'image') {
      const source = b.source as Record<string, unknown> | undefined;
      if (!source || source.type !== 'base64') return null;
      if (!isAllowedImageType(source.media_type)) return null;
      if (typeof source.data !== 'string' || source.data.length === 0) return null;
      if (source.data.length > MAX_IMAGE_BASE64_CHARS) return null;
      blocks.push({ type: 'image', source: { type: 'base64', media_type: source.media_type, data: source.data } });
      continue;
    }

    return null;
  }

  return blocks;
}

export async function POST(request: NextRequest) {
  // Set once consumeChatQuota has actually incremented this user's counters,
  // so a failure further down (reached only before the streamed Response is
  // returned — see the catch block) can refund it instead of charging the
  // user's allowance for a request that produced no AI response.
  let quotaConsumedFor: { userId: string; plan: Awaited<ReturnType<typeof consumeChatQuota>>['plan'] } | null = null;

  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json() as { messages: Array<{ role: unknown; content: unknown }> };
    const rawMessages = body.messages;

    if (!rawMessages || !Array.isArray(rawMessages) || rawMessages.length === 0) {
      return NextResponse.json({ error: 'Messages are required' }, { status: 400 });
    }

    // Only the newest turns are ever sent on, so only those are validated.
    const parsed: ChatMessage[] = [];
    for (const m of rawMessages.slice(-MAX_HISTORY_MESSAGES)) {
      if (m.role !== 'user' && m.role !== 'assistant') {
        return NextResponse.json({ error: 'Invalid message role' }, { status: 400 });
      }
      const content = normalizeContent(m.content);
      if (content === null) {
        return NextResponse.json({ error: 'Invalid message content' }, { status: 400 });
      }
      if (Array.isArray(content) && content.some((b) => b.type === 'image') && m.role !== 'user') {
        return NextResponse.json({ error: 'Only user messages may include images' }, { status: 400 });
      }
      parsed.push({ role: m.role, content });
    }

    const latest = parsed[parsed.length - 1];
    if (latest.role !== 'user') {
      return NextResponse.json({ error: 'The last message must be from the user' }, { status: 400 });
    }
    if (textLength(latest.content) > MAX_MESSAGE_CHARS) {
      return NextResponse.json(
        { error: `That message is too long. Keep it under ${MAX_MESSAGE_CHARS.toLocaleString()} characters.` },
        { status: 400 }
      );
    }

    const messages = trimHistory(parsed);
    const imageCount = messages.reduce(
      (n, m) => n + (Array.isArray(m.content) ? m.content.filter((b) => b.type === 'image').length : 0),
      0
    );
    if (imageCount > MAX_IMAGES_PER_REQUEST) {
      return NextResponse.json({ error: 'Attach one photo at a time.' }, { status: 400 });
    }

    // Enforce per-user rate limits before spending any tokens.
    const quota = await consumeChatQuota(session.user.id);
    if (!quota.allowed) {
      // `upgradable` tells the client whether a Pro upgrade would actually lift
      // this limit, so it can offer the billing page instead of a dead end.
      return NextResponse.json(
        { error: quota.message, upgradable: quota.upgradable },
        { status: 429 }
      );
    }
    quotaConsumedFor = { userId: session.user.id, plan: quota.plan };

    const transactions = await getTransactionsByUser(session.user.id);
    const systemPrompt = buildSystemPrompt(transactions);

    const stream = client.messages.stream({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      // Cache the system prompt (which carries the transaction data). Follow-up
      // messages in the same conversation reuse it at ~10% of the input cost.
      system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
      tools: [proposeTransactionTool],
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    });

    // Pull the first event here, before returning the streaming Response. Errors
    // like auth/billing failures arrive on this first read — surfacing them now
    // means they hit the catch block below and return a clean JSON error, instead
    // of breaking the pipe mid-stream (which the browser sees as "Failed to fetch").
    const iterator = stream[Symbol.asyncIterator]();
    const firstResult = await iterator.next();

    const encoder = new TextEncoder();
    // Wire format: newline-delimited JSON events, one per line — {"type":"text","text":...}
    // for streamed prose, {"type":"proposal","proposal":{...}} once a tool call finishes
    // parsing. JSON.stringify escapes any literal newlines inside text, so line-splitting
    // on the client is safe even though delta chunks don't line up with event boundaries.
    const readable = new ReadableStream({
      async start(controller) {
        // Buffers the partial_json deltas for any in-flight tool_use content block, keyed
        // by its block index (a single turn could in theory contain more than one).
        const toolBuffers = new Map<number, { name: string; json: string }>();

        const send = (event: object) => {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        };

        const emit = (chunk: typeof firstResult.value) => {
          if (!chunk) return;

          if (chunk.type === 'content_block_start' && chunk.content_block.type === 'tool_use') {
            toolBuffers.set(chunk.index, { name: chunk.content_block.name, json: '' });
            return;
          }

          if (chunk.type === 'content_block_delta') {
            if (chunk.delta.type === 'text_delta') {
              send({ type: 'text', text: chunk.delta.text });
            } else if (chunk.delta.type === 'input_json_delta') {
              const buf = toolBuffers.get(chunk.index);
              if (buf) buf.json += chunk.delta.partial_json;
            }
            return;
          }

          if (chunk.type === 'content_block_stop') {
            const buf = toolBuffers.get(chunk.index);
            if (buf) {
              toolBuffers.delete(chunk.index);
              if (buf.name === 'propose_transaction') {
                try {
                  const input = JSON.parse(buf.json || '{}');
                  send({ type: 'proposal', proposal: input });
                } catch (parseErr) {
                  console.error('Failed to parse tool_use input JSON:', parseErr, buf.json);
                }
              }
            }
          }
        };

        try {
          let result = firstResult;
          while (!result.done) {
            emit(result.value);
            result = await iterator.next();
          }
          controller.close();
        } catch (streamErr) {
          console.error('Chat stream error:', streamErr);
          controller.error(streamErr);
        }
      },
    });

    return new Response(readable, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Transfer-Encoding': 'chunked',
      },
    });
  } catch (error) {
    console.error('Chat API error:', error);

    if (quotaConsumedFor) {
      await refundChatQuota(quotaConsumedFor.userId, quotaConsumedFor.plan).catch((refundErr) =>
        console.error('Failed to refund chat quota after a failed request:', refundErr)
      );
    }

    if (error instanceof Anthropic.APIError) {
      const message =
        error.status === 401
          ? 'AI is not configured correctly (invalid API key).'
          : error.status === 400 && /credit balance/i.test(error.message)
          ? 'The AI account is out of credits. Please add credits in the Anthropic console.'
          : error.status === 429
          ? 'The AI is busy right now. Please try again in a moment.'
          : 'The AI request failed. Please try again.';
      return NextResponse.json({ error: message }, { status: error.status });
    }

    return NextResponse.json({ error: 'Failed to get AI response' }, { status: 500 });
  }
}
