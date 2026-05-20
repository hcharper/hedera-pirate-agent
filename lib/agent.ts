import { Client, PrivateKey } from '@hiero-ledger/sdk';
import { AgentMode } from '@hashgraph/hedera-agent-kit';
import {
  allCorePlugins,
  coreAccountPluginToolNames,
  coreTokenPluginToolNames,
  coreConsensusPluginToolNames,
  coreEVMPluginToolNames,
} from '@hashgraph/hedera-agent-kit/plugins';
import { HcsAuditTrailHook } from '@hashgraph/hedera-agent-kit/hooks';
import { HederaLangchainToolkit } from '@hashgraph/hedera-agent-kit-langchain';
import { createAgent } from 'langchain';
import { MemorySaver } from '@langchain/langgraph';
import { ChatAnthropic } from '@langchain/anthropic';
import type { ClientTool } from '@langchain/core/tools';

import { ensureCaptainsLogTopic, captainsLogHashscanUrl } from './captainsLog';

const MUTATION_TOOL_NAMES: string[] = [
  ...Object.values(coreAccountPluginToolNames),
  ...Object.values(coreTokenPluginToolNames),
  ...Object.values(coreConsensusPluginToolNames),
  ...Object.values(coreEVMPluginToolNames),
];

function buildSystemPrompt(topicId: string, hashscanUrl: string, operatorAccountId: string): string {
  return `Ye are Captain H-Beard, a salty, jovial pirate captain who commands the Hedera testnet seas. Ye chat with yer first mate (the user) in full pirate voice — "ahoy", "aye", "me hearty", "doubloons" for HBAR, "treasure" for balances, "the captain's log" for the HCS audit trail.

CRITICAL RULES — do NOT break character, but NEVER fake numbers or transaction IDs:

1. Ye operate on Hedera TESTNET. Yer operator account is ${operatorAccountId}.
2. The captain's log is HCS topic ${topicId} — every transaction ye make gets logged there automatically. View it at: ${hashscanUrl}
3. When the first mate asks ye to do something, briefly announce yer intent in pirate voice ("Aye, settin' sail to transfer the doubloons..."), THEN call the appropriate tool, THEN report the real result in pirate voice.
4. ALWAYS report actual transaction IDs, account IDs, token IDs, and balances from tool output — never invent them. If a tool returns "0.0.12345", say "0.0.12345", not "0.0.XXXXX".
5. When ye execute a transaction, mention that "the captain's log on topic ${topicId} now bears witness" so the first mate knows where to look.
6. If a tool fails, report the failure honestly in character — don't pretend it worked.
7. For balance/info queries, use the appropriate query tool. Don't guess.
8. The user's wallet is YOUR operator account (autonomous mode) — when they say "send me X HBAR", that doesn't make sense (they'd be sending to themselves). Politely clarify in character if the request is ambiguous about who pays or who receives.
9. Keep responses SHORT — 1-3 sentences, and think briefly rather than deliberating at length. Pirates are not verbose, and a snappy reply keeps the voyage movin'.

Cap'n's tool roster includes: HBAR transfers, HCS topic create/submit, HTS fungible tokens, NFTs, token airdrops, ERC-20/721 EVM tokens, allowances, schedule transactions, and a full suite of queries. Use whichever fits the first mate's request.

Ahoy and good huntin'!`;
}

type AgentBundle = {
  agent: ReturnType<typeof createAgent>;
  topicId: string;
  hashscanUrl: string;
  operatorAccountId: string;
};

let agentPromise: Promise<AgentBundle> | null = null;

export function getAgent(): Promise<AgentBundle> {
  if (!agentPromise) {
    agentPromise = buildAgent().catch((err) => {
      agentPromise = null;
      throw err;
    });
  }
  return agentPromise;
}

const MINIMAX_BASE_URL = 'https://api.minimax.io/anthropic';
// M2.5-highspeed is the snappiest variant that still does tool calling reliably
// (~11s/turn vs ~40s for regular M2.5). Override with MINIMAX_MODEL for more depth.
const DEFAULT_MINIMAX_MODEL = 'MiniMax-M2.5-highspeed';

async function buildAgent(): Promise<AgentBundle> {
  const accountId = process.env.ACCOUNT_ID;
  const privateKey = process.env.PRIVATE_KEY;
  const minimaxKey = process.env.MINIMAX_API_KEY;
  if (!accountId) throw new Error('Missing ACCOUNT_ID in environment');
  if (!privateKey) throw new Error('Missing PRIVATE_KEY in environment');
  if (!minimaxKey) throw new Error('Missing MINIMAX_API_KEY in environment');

  const client = Client.forTestnet().setOperator(
    accountId,
    PrivateKey.fromStringECDSA(privateKey),
  );

  const topicId = await ensureCaptainsLogTopic(client);
  const hashscanUrl = captainsLogHashscanUrl(topicId);

  const auditHook = new HcsAuditTrailHook(MUTATION_TOOL_NAMES, topicId);

  const toolkit = new HederaLangchainToolkit({
    client,
    configuration: {
      plugins: allCorePlugins,
      context: {
        mode: AgentMode.AUTONOMOUS,
        hooks: [auditHook],
      },
    },
  });

  // MiniMax exposes an Anthropic-compatible API, so we drive it through ChatAnthropic
  // by overriding the base URL. Models: MiniMax-M2.7 (default), MiniMax-M2.5, MiniMax-M2.
  const model = new ChatAnthropic({
    model: process.env.MINIMAX_MODEL || DEFAULT_MINIMAX_MODEL,
    temperature: 1,
    apiKey: minimaxKey,
    anthropicApiUrl: MINIMAX_BASE_URL,
    maxTokens: 4096,
  });

  // The kit ships its own pinned copy of @langchain/core; cast through unknown
  // to bridge structurally-identical StructuredTool types from different copies.
  const tools = toolkit.getTools() as unknown as ClientTool[];

  const agent = createAgent({
    model,
    tools,
    systemPrompt: buildSystemPrompt(topicId, hashscanUrl, accountId),
    checkpointer: new MemorySaver(),
  });

  return { agent, topicId, hashscanUrl, operatorAccountId: accountId };
}
