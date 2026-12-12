/** Records of photo reads, for cost tracking, and the daily caps on paid services. */
import { count, gt, sql } from 'drizzle-orm';
import type { Db } from './client.ts';
import { dailyCounters, extractionRuns } from './schema.ts';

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

/**
 * Adds one to today's count for `name` and returns the new total, in a single
 * statement so two servers cannot both take the last slot. Days are UTC.
 */
export async function bumpDailyCounter(db: Db, name: string, now: Date = new Date()): Promise<number> {
  const day = now.toISOString().slice(0, 10);
  const [row] = await db
    .insert(dailyCounters)
    .values({ name, day, count: 1 })
    .onConflictDoUpdate({
      target: [dailyCounters.name, dailyCounters.day],
      set: { count: sql`${dailyCounters.count} + 1` },
    })
    .returning({ count: dailyCounters.count });
  return row?.count ?? 1;
}
