/** Records of photo reads, for cost tracking and the daily cap. */
import { count, gt } from 'drizzle-orm';
import type { Db } from './client.ts';
import { extractionRuns } from './schema.ts';

export interface RunUsage {
  model: string;
  promptVersion: string;
  framesSent: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export async function recordExtractionRun(db: Db, usage: RunUsage, startedAt: Date): Promise<void> {
  await db.insert(extractionRuns).values({ ...usage, startedAt, finishedAt: new Date() });
}

export async function countExtractionRunsSince(db: Db, since: Date): Promise<number> {
  const [row] = await db.select({ n: count() }).from(extractionRuns).where(gt(extractionRuns.startedAt, since));
  return row?.n ?? 0;
}
