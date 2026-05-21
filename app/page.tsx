'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type ChatMessage =
  | { id: string; role: 'user'; content: string }
  | { id: string; role: 'assistant'; content: string }
  | {
      id: string;
      role: 'tool';
      runId: string;
      toolName: string;
      status: 'running' | 'done';
      output?: string;
    }
  | { id: string; role: 'error'; content: string };

type StreamEnvelope =
  | { type: 'meta'; topicId: string; hashscanUrl: string; operatorAccountId: string }
  | { type: 'tool_start'; runId: string; toolName: string }
  | { type: 'tool_end'; runId: string; toolName: string; output: string }
  | { type: 'token'; content: string }
  | { type: 'error'; message: string }
  | { type: 'done' };

type LogMeta = { topicId: string; hashscanUrl: string; operatorAccountId: string } | null;

function newId() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

// Infer the HashScan entity type for a bare 0.0.x id by finding the nearest
// type keyword anywhere in the message (handles ids far from their context word).
const ENTITY_KEYWORDS: Record<string, string[]> = {
  token: ['token', 'nft', 'collection', 'fungible', 'doubloon', 'coin', 'mint'],
  topic: ['topic', 'consensus', "captain's log", 'captains log', ' log', 'nest', 'message'],
  account: ['account', 'wallet', 'operator', 'first mate', 'recipient'],
  contract: ['contract', 'erc20', 'erc721'],
};

function entityKind(text: string, idx: number): string {
  const lower = text.toLowerCase();
  let best = 'token';
  let bestDist = Infinity;
  for (const [kind, words] of Object.entries(ENTITY_KEYWORDS)) {
    for (const w of words) {
      let i = lower.indexOf(w);
      while (i !== -1) {
        const d = Math.abs(i - idx);
        if (d < bestDist) {
          bestDist = d;
          best = kind;
        }
        i = lower.indexOf(w, i + 1);
      }
    }
  }
  return best;
}

// Turn Hedera entity IDs (0.0.x) and transaction IDs (0.0.x@s.n) in agent text
// into clickable HashScan testnet links.
function linkifyHedera(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\d+\.\d+\.\d+@\d+\.\d+)|(\d+\.\d+\.\d+)/g;
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    let href: string;
    if (m[1]) {
      const [acct, ts] = token.split('@');
      href = `https://hashscan.io/testnet/transaction/${acct}-${ts.replace('.', '-')}`;
    } else {
      href = `https://hashscan.io/testnet/${entityKind(text, m.index)}/${token}`;
    }
    out.push(
      <a key={key++} className="chat-link" href={href} target="_blank" rel="noopener noreferrer">
        {token}
      </a>,
    );
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function prettifyToolName(raw: string): string {
  return raw
    .replace(/_/g, ' ')
    .replace(/\btool\b/i, '')
    .replace(/\bquery\b/i, '')
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function HomePage() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [meta, setMeta] = useState<LogMeta>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const key = 'pirate-session-id';
    let id = window.localStorage.getItem(key);
    if (!id) {
      id = newId();
      window.localStorage.setItem(key, id);
    }
    // client-only init from localStorage; effect is the correct place for this
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSessionId(id);
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  // Load the captain's-log + account meta on mount so the links show before chatting.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/chat')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && data.topicId) {
          setMeta({
            topicId: data.topicId,
            hashscanUrl: data.hashscanUrl,
            operatorAccountId: data.operatorAccountId,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSend = useCallback(async () => {
    if (!sessionId || sending) return;
    const trimmed = input.trim();
    if (!trimmed) return;

    setInput('');
    setSending(true);

    const userMsg: ChatMessage = { id: newId(), role: 'user', content: trimmed };
    const assistantId = newId();
    setMessages((prev) => [...prev, userMsg, { id: assistantId, role: 'assistant', content: '' }]);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, message: trimmed }),
      });

      if (!response.ok || !response.body) {
        const errText = await response.text().catch(() => 'Unknown error');
        setMessages((prev) => [
          ...prev,
          { id: newId(), role: 'error', content: `Server error: ${errText}` },
        ]);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nlIdx;
        while ((nlIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nlIdx).trim();
          buffer = buffer.slice(nlIdx + 1);
          if (!line) continue;
          let envelope: StreamEnvelope;
          try {
            envelope = JSON.parse(line) as StreamEnvelope;
          } catch {
            continue;
          }
          applyEnvelope(envelope, assistantId, setMessages, setMeta);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      setMessages((prev) => [...prev, { id: newId(), role: 'error', content: msg }]);
    } finally {
      setSending(false);
    }
  }, [input, sending, sessionId]);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend],
  );

  return (
    <div className="app">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="map-bg" src="/map.png" alt="" aria-hidden />
      <header className="header">
        <CompassRose />
        <div className="title">
          <span className="title-x" aria-hidden>
            ✕
          </span>
          <span>Captain H-Beard</span>
        </div>
        <div className="tagline">Chart yer course across the Hedera testnet seas</div>
        {meta && (
          <div className="log-links">
            <a className="log-link" href={meta.hashscanUrl} target="_blank" rel="noopener noreferrer">
              📍 Captain&apos;s log · <code>{meta.topicId}</code> ↗
            </a>
            <a
              className="log-link"
              href={`https://hashscan.io/testnet/account/${meta.operatorAccountId}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              ⚓ Account <code>{meta.operatorAccountId}</code> ↗
            </a>
          </div>
        )}
        <div className="route-divider" aria-hidden />
      </header>

      <section className="messages">
        <div className="empty">
          <h2>✕ Plot yer first course</h2>
          <ul>
            <li>Ahoy captain, how many doubloons (HBAR) be in me chest?</li>
            <li>Forge a fungible token called &ldquo;Grog Coins&rdquo;, symbol GROG, supply 1000</li>
            <li>Create a topic called the Crow&apos;s Nest and submit &ldquo;Land Ho!!&rdquo; to it</li>
          </ul>
        </div>
        {messages.map((m) => (
          <MessageView key={m.id} message={m} />
        ))}
        <div ref={messagesEndRef} />
      </section>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={sessionId ? 'Mark yer next course…' : 'Unrollin’ the map…'}
          disabled={!sessionId || sending}
          rows={1}
        />
        <button type="submit" disabled={!sessionId || sending || !input.trim()}>
          {sending ? 'Charting…' : 'Chart'}
        </button>
      </form>
    </div>
  );
}

function CompassRose() {
  return (
    <svg className="compass" viewBox="0 0 100 100" aria-hidden>
      <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 4" opacity="0.6" />
      <circle cx="50" cy="50" r="37" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.8" />
      {/* diagonal short points */}
      <g opacity="0.5">
        <path d="M50 50 L66 34 L57 43 Z" fill="currentColor" />
        <path d="M50 50 L34 34 L43 43 Z" fill="currentColor" />
        <path d="M50 50 L66 66 L57 57 Z" fill="currentColor" />
        <path d="M50 50 L34 66 L43 57 Z" fill="currentColor" />
      </g>
      {/* main 4-point star (N/E/S/W) — north needle is red */}
      <path d="M50 8 L55 50 L50 50 L45 50 Z" fill="#b81f12" />
      <path d="M50 92 L55 50 L45 50 Z" fill="currentColor" opacity="0.75" />
      <path d="M8 50 L50 45 L50 55 Z" fill="currentColor" opacity="0.75" />
      <path d="M92 50 L50 45 L50 55 Z" fill="currentColor" opacity="0.75" />
      <circle cx="50" cy="50" r="3.5" fill="currentColor" />
      <text x="50" y="20" textAnchor="middle" fontSize="11" fontWeight="700" fill="currentColor">
        N
      </text>
    </svg>
  );
}

function MessageView({ message }: { message: ChatMessage }) {
  if (message.role === 'user') {
    return <div className="message user">{message.content}</div>;
  }
  if (message.role === 'assistant') {
    return (
      <div className="message assistant">
        {message.content ? (
          linkifyHedera(message.content)
        ) : (
          <span style={{ opacity: 0.5 }}>The captain ponders…</span>
        )}
      </div>
    );
  }
  if (message.role === 'tool') {
    const isGeneric = /hedera tool/i.test(message.toolName);
    const label =
      message.status === 'running' && isGeneric
        ? "Consultin' the charts…"
        : prettifyToolName(message.toolName);
    return (
      <div className="message tool">
        <div className="tool-name">
          {message.status === 'running' ? '⛵ ' : '✓ '}
          {label}
        </div>
      </div>
    );
  }
  return <div className="message error">⚠️ {message.content}</div>;
}

function applyEnvelope(
  envelope: StreamEnvelope,
  assistantId: string,
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>,
  setMeta: React.Dispatch<React.SetStateAction<LogMeta>>,
) {
  switch (envelope.type) {
    case 'meta':
      setMeta({
        topicId: envelope.topicId,
        hashscanUrl: envelope.hashscanUrl,
        operatorAccountId: envelope.operatorAccountId,
      });
      break;
    case 'tool_start': {
      const toolMsg: ChatMessage = {
        id: newId(),
        role: 'tool',
        runId: envelope.runId,
        toolName: envelope.toolName,
        status: 'running',
      };
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === assistantId);
        if (idx === -1) return [...prev, toolMsg];
        return [...prev.slice(0, idx), toolMsg, ...prev.slice(idx)];
      });
      break;
    }
    case 'tool_end':
      setMessages((prev) => {
        const realIdx = prev.findIndex(
          (m) => m.role === 'tool' && m.runId === envelope.runId,
        );
        if (realIdx === -1) return prev;
        const existing = prev[realIdx];
        if (existing.role !== 'tool') return prev;
        const updated: ChatMessage = {
          ...existing,
          toolName: envelope.toolName || existing.toolName,
          status: 'done',
          output: envelope.output,
        };
        return [...prev.slice(0, realIdx), updated, ...prev.slice(realIdx + 1)];
      });
      break;
    case 'token':
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId && m.role === 'assistant'
            ? { ...m, content: m.content + envelope.content }
            : m,
        ),
      );
      break;
    case 'error':
      setMessages((prev) => [
        ...prev,
        { id: newId(), role: 'error', content: envelope.message },
      ]);
      break;
    case 'done':
    default:
      break;
  }
}
