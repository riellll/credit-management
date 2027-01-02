import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/authz';
import { AccountGoneError, getTransactionsByUser } from '@/services/transaction.service';
import { consumeChatQuota } from '@/services/usage.service';
import { getUserPlan } from '@/services/payment.service';
import {
  ALLOWED_IMAGE_TYPES,
  buildSystemPrompt,
  chatProviderFor,
  promptToday,
  startStream,
  type AllowedImageType,
  type ChatContentBlock,
  type ChatEvent,
  type ChatMessage,
} from '@/services/chat';
import {
  MAX_HISTORY_MESSAGES,
  MAX_IMAGES_PER_REQUEST,
  MAX_MESSAGE_CHARS,
  textLength,
  trimHistory,
} from '@/lib/chat-limits';

// Base64 inflates size ~4/3; cap the decoded payload around 5MB (Anthropic's per-image limit).
const MAX_IMAGE_BASE64_CHARS = 7_000_000;

function isAllowedImageType(value: unknown): value is AllowedImageType {
  return typeof value === 'string' && (ALLOWED_IMAGE_TYPES as readonly string[]).includes(value);
}

/** Validates and narrows a single incoming message's content into the shape the providers expect. */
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
  try {
    // Acts only on the caller's own data: quota, transactions and plan are
    // all looked up by session.user.id.
    const authz = await requireSession();
    if (!authz.ok) {
      return NextResponse.json({ error: authz.message }, { status: authz.status });
    }
    const { session } = authz;

    const body = await request.json() as { messages: Array<{ role: unknown; content: unknown }>; today?: unknown };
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

    // Real accounts always get Claude; demo sandboxes get whatever
    // DEMO_AI_PROVIDER names. `quota.plan` is read from the database, not the
    // request, so the browser has no say in which model answers.
    const provider = chatProviderFor(quota.plan);
    let events: AsyncGenerator<ChatEvent>;
    try {
      const transactions = await getTransactionsByUser(session.user.id);
      const system = buildSystemPrompt(transactions, promptToday(body.today));
      events = await startStream(provider.stream({ system, messages }));
    } catch (error) {
      console.error(`Chat API error (${provider.id}):`, error);
      // Nothing was answered, so the message is given back. Once a reply has
      // started it has been paid for, and it counts even if it then breaks off.
      await quota.refund();
      const described = provider.describeError(error);
      if (described) {
        return NextResponse.json({ error: described.message }, { status: described.status });
      }
      throw error;
    }

    const encoder = new TextEncoder();
    // Wire format: newline-delimited JSON events, one per line — {"type":"text","text":...}
    // for streamed prose, {"type":"proposal","proposal":{...}} once a tool call is complete.
    // JSON.stringify escapes any literal newlines inside text, so line-splitting on the
    // client is safe even though chunks don't line up with event boundaries.
    const readable = new ReadableStream({
      async start(controller) {
        try {
          for await (const event of events) {
            controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
          }
          controller.close();
        } catch (streamErr) {
          console.error(`Chat stream error (${provider.id}):`, streamErr);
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
    if (error instanceof AccountGoneError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Chat API error:', error);
    return NextResponse.json({ error: 'Failed to get AI response' }, { status: 500 });
  }
}

/**
 * Which provider answers the caller, so the chat panel can tell demo visitors
 * when their messages go to Gemini's free tier. Reveals nothing else about
 * the configuration.
 */
export async function GET() {
  const authz = await requireSession();
  if (!authz.ok) {
    return NextResponse.json({ error: authz.message }, { status: authz.status });
  }

  try {
    const plan = await getUserPlan(authz.session.user.id);
    return NextResponse.json(
      { provider: chatProviderFor(plan).id },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (error) {
    if (!(error instanceof AccountGoneError)) throw error;
    return NextResponse.json(
      { error: error.message },
      { status: error.status, headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  }
}
