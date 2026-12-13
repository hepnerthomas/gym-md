/** Records of photo reads, for cost tracking, and the daily caps on paid services. */
import { and, count, eq, gt, sql } from 'drizzle-orm';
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

/** `origin` is `bootstrap` for a bulk import; leave it out for a read the form asked for. */
export async function recordExtractionRun(db: Db, usage: RunUsage, startedAt: Date, origin?: 'bootstrap'): Promise<void> {
  await db.insert(extractionRuns).values({ ...usage, startedAt, finishedAt: new Date(), origin: origin ?? null });
}

/** Reads the form asked for since a point in time, for its daily cap. Bulk import runs are not counted. */
export async function countExtractionRunsSince(db: Db, since: Date): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(extractionRuns)
    .where(and(gt(extractionRuns.startedAt, since), sql`${extractionRuns.origin} is distinct from 'bootstrap'`));
  return row?.n ?? 0;
}

/** What the bulk import has spent on model reads since a point in time. */
export async function bootstrapSpendSince(db: Db, since: Date): Promise<{ runs: number; costUsd: number }> {
  const [row] = await db
    .select({ runs: count(), cost: sql<number>`coalesce(sum(${extractionRuns.costUsd}), 0)::float8` })
    .from(extractionRuns)
    .where(and(gt(extractionRuns.startedAt, since), eq(extractionRuns.origin, 'bootstrap')));
  return { runs: row?.runs ?? 0, costUsd: Number((row?.cost ?? 0).toFixed(4)) };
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
