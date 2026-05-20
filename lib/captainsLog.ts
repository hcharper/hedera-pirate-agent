import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Client, TopicCreateTransaction } from '@hiero-ledger/sdk';

const LOG_FILE = path.join(process.cwd(), '.captains-log.json');
const TOPIC_MEMO = "Pirate Captain's Log — Hedera Agent Kit Audit Trail";

type LogManifest = {
  topicId: string;
  createdAt: string;
  network: 'testnet' | 'mainnet';
};

async function readManifest(): Promise<LogManifest | null> {
  try {
    const raw = await fs.readFile(LOG_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LogManifest>;
    if (parsed.topicId) return parsed as LogManifest;
    return null;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw err;
  }
}

async function writeManifest(manifest: LogManifest): Promise<void> {
  await fs.writeFile(LOG_FILE, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
}

export async function ensureCaptainsLogTopic(client: Client): Promise<string> {
  const existing = await readManifest();
  if (existing) return existing.topicId;

  const tx = await new TopicCreateTransaction()
    .setTopicMemo(TOPIC_MEMO)
    .execute(client);
  const receipt = await tx.getReceipt(client);
  const topicId = receipt.topicId?.toString();
  if (!topicId) {
    throw new Error("Failed to create captain's log topic: missing topicId in receipt");
  }

  await writeManifest({
    topicId,
    createdAt: new Date().toISOString(),
    network: 'testnet',
  });

  console.log(`⚓ Captain's log topic created: ${topicId}`);
  return topicId;
}

export function captainsLogHashscanUrl(topicId: string): string {
  return `https://hashscan.io/testnet/topic/${topicId}`;
}
