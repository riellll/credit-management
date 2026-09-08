import { NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import Anthropic from '@anthropic-ai/sdk';
import { auth } from '@/lib/auth';
import { getTransactionsByUser } from '@/services/transaction.service';
import { consumeChatQuota } from '@/services/usage.service';
import { signedFlow, incomeOf, spendOf } from '@/lib/transactions';

const client = new Anthropic();

type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

function buildSystemPrompt(transactions: Awaited<ReturnType<typeof getTransactionsByUser>>): string {
  const allTxs = transactions.flatMap((s) => s.data.map((t) => ({ ...t, type: t.type ?? s.type })));
  const totalCredits = allTxs.reduce((sum, t) => sum + incomeOf(t.amount, t.type), 0);
  const totalDebits = allTxs.reduce((sum, t) => sum + spendOf(t.amount, t.type), 0);
  const net = totalCredits - totalDebits;

  // Present a normalized signed amount: positive = money in, negative = money out,
  // regardless of whether the source was a debit or credit-card statement.
  const txLines = allTxs
    .slice(0, 500) // cap at 500 rows to stay within context limits
    .map((t) => {
      const flow = signedFlow(t.amount, t.type);
      return `${t.date ?? 'unknown'} | ${t.title} | ${flow >= 0 ? '+' : '-'}$${Math.abs(flow).toFixed(2)}`;
    })
    .join('\n');

  const statementList = transactions
    .map((s) => `- ${s.transaction_name} (${s.type}, ${s.data.length} transactions)`)
    .join('\n');

  return `You are Spendwise AI, a friendly and knowledgeable financial assistant. You help the user understand their bank statement data and provide general personal finance advice.

## User's Financial Summary
- Total statements uploaded: ${transactions.length}
- Total transactions: ${allTxs.length}
- Total credits (money in): $${totalCredits.toFixed(2)}
- Total debits (money out): $${totalDebits.toFixed(2)}
- Net flow: ${net >= 0 ? '+' : ''}$${net.toFixed(2)}

## Uploaded Statements
${statementList || 'No statements uploaded yet.'}

## Transaction Data
Each row: DATE | DESCRIPTION | AMOUNT. The amount is already normalized to the user's
cash flow: **positive (+) = money IN** (income, credits, card payments, refunds),
**negative (-) = money OUT** (spending, expenses, debits, card purchases). This holds
for both bank/debit statements and credit-card statements — so when the user asks about
"expenses" or "spending", look at the negative (money-out) rows.

${txLines || 'No transactions available yet.'}

## Instructions
- Answer questions about the user's transactions clearly and concisely.
- When listing transactions, show dates, descriptions, and amounts neatly.
- You can also answer general personal finance questions (budgeting, saving tips, etc.).
- If the user hasn't uploaded any statements yet, encourage them to upload a PDF.
- Be conversational and helpful. Keep responses focused — don't dump all data unless asked.
- Format numbers with 2 decimal places and use $ prefix.`;
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json() as { messages: ChatMessage[] };
    const { messages } = body;

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ error: 'Messages are required' }, { status: 400 });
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

    const transactions = await getTransactionsByUser(session.user.id);
    const systemPrompt = buildSystemPrompt(transactions);

    const stream = client.messages.stream({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      // Cache the system prompt (which carries the transaction data). Follow-up
      // messages in the same conversation reuse it at ~10% of the input cost.
      system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    });

    // Pull the first event here, before returning the streaming Response. Errors
    // like auth/billing failures arrive on this first read — surfacing them now
    // means they hit the catch block below and return a clean JSON error, instead
    // of breaking the pipe mid-stream (which the browser sees as "Failed to fetch").
    const iterator = stream[Symbol.asyncIterator]();
    const firstResult = await iterator.next();

    const encoder = new TextEncoder();
    const readable = new ReadableStream({
      async start(controller) {
        const emit = (chunk: typeof firstResult.value) => {
          if (chunk && chunk.type === 'content_block_delta' && chunk.delta.type === 'text_delta') {
            controller.enqueue(encoder.encode(chunk.delta.text));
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
        'Content-Type': 'text/plain; charset=utf-8',
        'Transfer-Encoding': 'chunked',
      },
    });
  } catch (error) {
    console.error('Chat API error:', error);

    if (error instanceof Anthropic.APIError) {
      const message =
        error.status === 401
          ? 'AI is not configured correctly (invalid API key).'
          : error.status === 400 && /credit balance/i.test(error.message)
          ? 'The AI account is out of credits. Please add credits in the Anthropic console.'
          : error.status === 429
          ? 'The AI is busy right now. Please try again in a moment.'
          : `AI request failed: ${error.message}`;
      return NextResponse.json({ error: message }, { status: error.status });
    }

    return NextResponse.json(
      { error: 'Failed to get AI response', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
