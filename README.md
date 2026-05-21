# 🏴‍☠️ Captain H-Beard — Hedera Pirate Agent

> A fun, delightful AI agent that lets ye command the **Hedera testnet** through a simple chat with a salty pirate captain.

Captain H-Beard is an AI agent built on the [Hedera Agent Kit (JS)](https://github.com/hashgraph/hedera-agent-kit-js). You talk to him in a web chat, and he carries out **real on-chain actions** on the Hedera testnet — transferring HBAR, minting tokens and NFTs, posting to consensus topics, and more. Every action he takes is automatically written to an on-chain **captain's log** (a Hedera Consensus Service topic), so every voyage is provable forever.

Built for the Hedera **"Fun Basic Hedera Agent"** bounty.

- 🎬 **Demo video:** [Watch on X](https://x.com/harrisonharpe/status/2057564647750811804)
- 🔗 **Captain's log on HashScan:** shown live in the app header once the agent boots

---

## Table of contents

- [What it does](#what-it-does)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [What you can ask](#what-you-can-ask)
- [How it works](#how-it-works)
- [The captain's log](#the-captains-log)
- [Tool roster](#tool-roster)
- [Project structure](#project-structure)
- [Troubleshooting](#troubleshooting)
- [Security &amp; scope](#security--scope)
- [Tech stack](#tech-stack)
- [License](#license)

---

## What it does

- 💬 **Chat in plain English (or pirate).** A web chat UI where Captain H-Beard, powered by **MiniMax**, responds in full pirate voice.
- ⚡ **Real on-chain transactions.** The agent has the full surface of the kit's `allCorePlugins`: HBAR transfers, HCS topics, HTS fungible tokens & NFTs, ERC-20/721, airdrops, allowances, scheduled transactions, and a complete set of read queries.
- 📜 **Automatic on-chain audit trail.** Every transaction is logged to a dedicated HCS "captain's log" topic via the kit's built-in `HcsAuditTrailHook`.
- 🌊 **Live streaming UI.** You see the captain think, the tools he calls, and his reply stream in — in real time, in a treasure-map themed interface.
- 🧠 **Conversation memory.** The captain remembers what you did earlier in the session ("what did we just mint?").

---

## Quick start

### Prerequisites

| You need | Where to get it |
| --- | --- |
| **Node.js 20+** | <https://nodejs.org> |
| A **Hedera testnet account** (free) | <https://portal.hedera.com/dashboard> — copy the **ECDSA** account ID + private key |
| A **MiniMax API key** | <https://platform.minimax.io> |

### Run it

```bash
# 1. Clone and install
git clone https://github.com/hcharper/hedera-pirate-agent.git
cd hedera-pirate-agent
npm install

# 2. Configure your keys
cp .env.example .env
#    then edit .env and fill in the three values

# 3. Start the dev server
npm run dev
```

Open **<http://localhost:3000>** and start chatting.

On your **first message**, the agent creates the captain's-log HCS topic and saves its ID to `.captains-log.json` (so it's reused on later runs). The HashScan link to your log appears in the page header.

---

## Configuration

All configuration lives in `.env` (copy it from `.env.example`):

| Variable | Required | Description |
| --- | --- | --- |
| `ACCOUNT_ID` | ✅ | Your Hedera testnet account, e.g. `0.0.xxxxx`. |
| `PRIVATE_KEY` | ✅ | The account's **ECDSA** private key (hex, `0x…`). See the note below for ED25519. |
| `MINIMAX_API_KEY` | ✅ | Your MiniMax API key (`sk-api-…`). |
| `MINIMAX_MODEL` | ⬜ | Which MiniMax model to use. Defaults to `MiniMax-M2.5-highspeed`. |

### Choosing a model

The agent talks to MiniMax through its **Anthropic-compatible API** (`https://api.minimax.io/anthropic`). All MiniMax models are reasoning models (they "think" before replying), so model choice is mostly a **speed vs. depth** trade-off:

| `MINIMAX_MODEL` | Feel | Use when |
| --- | --- | --- |
| `MiniMax-M2.5-highspeed` *(default)* | Snappiest — ~5s chat, ~11s per on-chain action | Demos, day-to-day use |
| `MiniMax-M2.7` | Deeper reasoning, slower | Complex multi-step requests |
| `MiniMax-M2` / `MiniMax-M2.7-highspeed` | Alternatives | Experimentation |

> **Using an ED25519 key instead of ECDSA?** Change `PrivateKey.fromStringECDSA(...)` to `PrivateKey.fromStringED25519(...)` in `lib/agent.ts`.

---

## What you can ask

Captain H-Beard understands natural language. Some examples:

**Treasure & payments**
- "Ahoy captain, what be in me treasure chest?" *(balance query)*
- "Send 1 HBAR to `0.0.12345`" *(HBAR transfer)*

**Minting**
- "Mint a Plunder NFT collection called Cursed Doubloons with symbol DOUBLOON"
- "Create a fungible token named GrogCoin, 1000 supply"

**Consensus / logging**
- "Create a topic called the Crow's Nest and submit 'thar she blows' to it"

**Memory & queries**
- "What have we done so far on this voyage?"
- "What's the exchange rate of HBAR right now?"

---

## How it works

```
┌──────────────────────┐       POST /api/chat        ┌─────────────────────────────────┐
│  app/page.tsx        │ ──────────────────────────► │  app/api/chat/route.ts          │
│  (client chat UI)    │ ◄────────────────────────── │  (NDJSON stream of events)      │
└──────────────────────┘   tool_start / tool_end,    └────────────────┬────────────────┘
                           streamed reply tokens                      │
                                                                       ▼
                                                      ┌─────────────────────────────────┐
                                                      │  lib/agent.ts  (singleton)      │
                                                      │  • Hiero Client (testnet)       │
                                                      │  • allCorePlugins (all tools)   │
                                                      │  • HcsAuditTrailHook ──► HCS    │
                                                      │  • createAgent + MemorySaver    │
                                                      │  • MiniMax (Anthropic-compat)   │
                                                      └─────────────────────────────────┘
```

**The flow of one message:**

1. The browser POSTs your message + a session ID to `/api/chat`.
2. The route gets the singleton agent and calls `agent.streamEvents(...)`, keyed by your session ID for memory.
3. The agent (MiniMax) decides which Hedera tool to call, the kit executes it **on testnet**, and the `HcsAuditTrailHook` writes an entry to the captain's-log topic.
4. Tool steps and the final reply are streamed back as newline-delimited JSON, which the UI renders live.

The private key never leaves the server — the browser only ever talks to `/api/chat`.

---

## The captain's log

The standout feature. The kit's **`HcsAuditTrailHook`** is wired so that **every mutating tool call** (transfers, mints, topic ops…) is automatically submitted as a message to a dedicated **Hedera Consensus Service topic**.

- On first boot, the agent creates the topic (memo: `Pirate Captain's Log — Hedera Agent Kit Audit Trail`) and saves the ID to `.captains-log.json`.
- Read queries are **not** logged (they don't change state — keeps the log clean).
- View the whole voyage history at `https://hashscan.io/testnet/topic/<your-topic-id>` — the live link is in the app header.

This turns the agent's activity into a tamper-evident, on-chain record.

---

## Tool roster

The agent exposes the kit's `allCorePlugins`:

| Category | Tools |
| --- | --- |
| **Account** | `transfer_hbar`, `transfer_hbar_with_allowance`, `approve_hbar_allowance`, `delete_hbar_allowance`, `create_account`, `update_account`, `delete_account`, `sign_schedule_transaction`, `schedule_delete` |
| **Consensus (HCS)** | `create_topic`, `submit_topic_message`, `update_topic`, `delete_topic` |
| **Token (HTS)** | `create_fungible_token`, `mint_fungible_token`, `create_non_fungible_token`, `mint_non_fungible_token`, `airdrop_fungible_token`, `associate_token`, `dissociate_token`, `update_token`, `transfer_non_fungible_token`, plus FT/NFT allowance variants |
| **EVM** | `create_erc20`, `transfer_erc20`, `create_erc721`, `mint_erc721`, `transfer_erc721` |
| **Queries** | HBAR balance, account info, token balances, token info, topic info, topic messages, contract info, exchange rate, transaction records, pending airdrops |

---

## Project structure

```
captain-h-beard/
├── app/
│   ├── layout.tsx            # HTML shell + page metadata
│   ├── page.tsx              # Treasure-map themed chat UI (client component)
│   ├── globals.css           # Parchment/nautical styling + ship animation
│   └── api/chat/route.ts     # Streaming chat endpoint (NDJSON)
├── lib/
│   ├── agent.ts              # Agent singleton: client, hook, toolkit, model, prompt
│   └── captainsLog.ts        # Create-or-load the HCS audit topic
├── .env.example              # Template for your secrets
├── .captains-log.json        # (generated, gitignored) your topic ID
└── README.md
```

| File | Responsibility |
| --- | --- |
| `lib/captainsLog.ts` | Loads the topic ID from `.captains-log.json`, or creates a new HCS topic and persists it. |
| `lib/agent.ts` | Builds the Hiero client, audit hook, Hedera toolkit, MiniMax model, and the LangChain agent (with `MemorySaver`). Holds the pirate system prompt. |
| `app/api/chat/route.ts` | Streams `agent.streamEvents()` to the client; surfaces real tool names + human-readable results. |
| `app/page.tsx` | Renders the chat, parses the event stream, and shows the captain's-log link. |

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Missing ACCOUNT_ID / PRIVATE_KEY / MINIMAX_API_KEY in environment` | Fill in `.env` (copy from `.env.example`) and restart `npm run dev`. |
| `invalid signature` / auth errors from Hedera | You're probably using an ED25519 key with the ECDSA parser. Switch to `PrivateKey.fromStringED25519(...)` in `lib/agent.ts`, or use an ECDSA key. |
| Responses feel slow | Set `MINIMAX_MODEL=MiniMax-M2.5-highspeed` (the default). Mutations also wait on Hedera consensus (~3–5s), which is unavoidable. |
| A new topic is created every run | Make sure `.captains-log.json` exists and isn't being deleted. It's gitignored on purpose so each clone gets its own topic. |
| Transactions fail with `INSUFFICIENT_PAYER_BALANCE` | Top up your testnet account at <https://portal.hedera.com/dashboard>. |

---

## Security & scope

- **Autonomous mode.** The server signs and submits transactions with the operator key in `.env` (`AgentMode.AUTONOMOUS`). This is great for testnet demos. For real value, switch the kit to `RETURN_BYTES` and sign with a wallet (e.g. HashPack).
- **Run it locally.** There's no auth on `/api/chat` — anyone who can reach it can spend your operator account. Don't expose it publicly without adding an auth gate.
- **Core plugins only.** No custom plugins. Smart-contract _deploy / arbitrary call_ beyond ERC-20/721 isn't part of the kit's core surface, so it isn't exposed here.
- **Memory is in-memory.** Conversation history resets when the server restarts.
- **Testnet keys belong in `.env`**, which is gitignored. Never commit real keys.

---

## Tech stack

- [Next.js](https://nextjs.org) (App Router, TypeScript)
- [Hedera Agent Kit](https://github.com/hashgraph/hedera-agent-kit-js) — `@hashgraph/hedera-agent-kit` + `@hashgraph/hedera-agent-kit-langchain`
- [Hiero SDK](https://www.npmjs.com/package/@hiero-ledger/sdk) (`@hiero-ledger/sdk`) for direct Hedera ops
- [LangChain.js](https://js.langchain.com) (`createAgent`, `MemorySaver`)
- [MiniMax](https://platform.minimax.io) via its Anthropic-compatible API (driven through `@langchain/anthropic`)

---

## License

[MIT](./LICENSE)
