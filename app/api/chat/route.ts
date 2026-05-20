import { NextRequest } from 'next/server';
import { getAgent } from '@/lib/agent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Lightweight meta endpoint so the UI can show the captain's-log + account
// links on page load (before any message). Values come from env via getAgent().
export async function GET() {
  try {
    const { topicId, hashscanUrl, operatorAccountId } = await getAgent();
    return Response.json({ topicId, hashscanUrl, operatorAccountId });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to initialize agent';
    return Response.json({ error: message }, { status: 500 });
  }
}

type StreamEnvelope =
  | { type: 'meta'; topicId: string; hashscanUrl: string; operatorAccountId: string }
  | { type: 'tool_start'; runId: string; toolName: string }
  | { type: 'tool_end'; runId: string; toolName: string; output: string }
  | { type: 'token'; content: string }
  | { type: 'error'; message: string }
  | { type: 'done' };

// The kit wraps every tool in a single `HederaAgentKitTool` class, so the run name
// on `on_tool_start` is unhelpful. The real tool name + a human-readable message live
// in the serialized ToolMessage emitted on `on_tool_end`.
function extractToolName(event: { name?: string }, output?: unknown): string {
  const fromOutput = readToolMessageField(output, 'name');
  if (fromOutput) return fromOutput;
  const name = event.name;
  if (name && name !== 'HederaAgentKitTool') return name;
  return 'hedera tool';
}

function readToolMessageField(output: unknown, field: 'name' | 'content'): string | undefined {
  if (!output || typeof output !== 'object') return undefined;
  const obj = output as Record<string, unknown> & { kwargs?: Record<string, unknown> };
  // Live ToolMessage instances expose fields directly; serialized ones nest under `kwargs`.
  const direct = obj[field];
  if (typeof direct === 'string') return direct;
  const nested = obj.kwargs?.[field];
  return typeof nested === 'string' ? nested : undefined;
}

function summarizeToolOutput(output: unknown): string {
  const content = readToolMessageField(output, 'content');
  if (content) {
    try {
      const parsed = JSON.parse(content) as { humanMessage?: unknown };
      if (typeof parsed.humanMessage === 'string') return parsed.humanMessage;
    } catch {
      // content wasn't JSON — fall through to raw
    }
    return content.length > 280 ? content.slice(0, 280) + '…' : content;
  }
  return '';
}

function extractTokenText(chunk: unknown): string {
  if (!chunk || typeof chunk !== 'object') return '';
  const candidate = chunk as { content?: unknown };
  const content = candidate.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

export async function POST(req: NextRequest) {
  let body: { sessionId?: string; message?: string };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const sessionId = body.sessionId?.trim();
  const message = body.message?.trim();
  if (!sessionId || !message) {
    return new Response(JSON.stringify({ error: 'sessionId and message are required' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let bundle;
  try {
    bundle = await getAgent();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to initialize agent';
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (envelope: StreamEnvelope) => {
        controller.enqueue(encoder.encode(JSON.stringify(envelope) + '\n'));
      };

      send({
        type: 'meta',
        topicId: bundle.topicId,
        hashscanUrl: bundle.hashscanUrl,
        operatorAccountId: bundle.operatorAccountId,
      });

      try {
        const events = bundle.agent.streamEvents(
          { messages: [{ role: 'user', content: message }] },
          { version: 'v2', configurable: { thread_id: sessionId } },
        );

        for await (const event of events) {
          switch (event.event) {
            case 'on_tool_start':
              send({
                type: 'tool_start',
                runId: event.run_id,
                toolName: extractToolName(event),
              });
              break;
            case 'on_tool_end':
              send({
                type: 'tool_end',
                runId: event.run_id,
                toolName: extractToolName(event, event.data?.output),
                output: summarizeToolOutput(event.data?.output),
              });
              break;
            case 'on_chat_model_stream': {
              const text = extractTokenText(event.data?.chunk);
              if (text) send({ type: 'token', content: text });
              break;
            }
            default:
              break;
          }
        }

        send({ type: 'done' });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown agent error';
        send({ type: 'error', message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Captains-Log-Topic': bundle.topicId,
    },
  });
}
