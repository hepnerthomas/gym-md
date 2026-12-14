/**
 * The bulk import's work list: gyms found for a city, each waiting to be read
 * and listed. Rows are claimed a few at a time, so several short requests can
 * work through a city without stepping on each other, and a run that stops
 * halfway can be picked up again.
 */
import { and, asc, count, eq, inArray, ne, notInArray, sql } from 'drizzle-orm';
import type { Db } from './client.ts';
import { gymSlug } from './rules.ts';
import { bootstrapQueue, gyms, type BootstrapStatus } from './schema.ts';

export interface BootstrapCandidate {
  placeId: string;
  /** What the search said about the place, kept until the row is worked. */
  payload: Record<string, unknown>;
}

/**
 * Adds candidates to a city's list, most prominent first, skipping places that
 * are already listed as gyms or already on a list. Returns how many were added.
 */
export async function enqueueCandidates(db: Db, city: string, candidates: BootstrapCandidate[]): Promise<number> {
  if (candidates.length === 0) return 0;
  const ids = candidates.map((candidate) => candidate.placeId);
  const [listed, queued, last] = await Promise.all([
    db.select({ placeId: gyms.placeId }).from(gyms).where(inArray(gyms.placeId, ids)),
    db.select({ placeId: bootstrapQueue.placeId }).from(bootstrapQueue).where(inArray(bootstrapQueue.placeId, ids)),
    db.select({ rank: sql<number>`coalesce(max(${bootstrapQueue.rank}), 0)::int` }).from(bootstrapQueue).where(eq(bootstrapQueue.city, city)),
  ]);
  const known = new Set([...listed.map((row) => row.placeId), ...queued.map((row) => row.placeId)]);
  const fresh = candidates.filter((candidate) => !known.has(candidate.placeId));
  if (fresh.length === 0) return 0;
  const start = last[0]?.rank ?? 0;
  await db
    .insert(bootstrapQueue)
    .values(fresh.map((candidate, index) => ({ placeId: candidate.placeId, city, rank: start + index + 1, payload: candidate.payload })))
    .onConflictDoNothing();
  return fresh.length;
}

/**
 * Takes the next `limit` waiting rows for a city and marks them as being
 * worked, in one statement so two requests never take the same row. A row
 * left "working" for ten minutes belongs to a request that died, and is taken again.
 */
export async function claimCandidates(db: Db, city: string, limit: number): Promise<BootstrapCandidate[]> {
  const rows = await db
    .update(bootstrapQueue)
    .set({ status: 'working', updatedAt: new Date() })
    .where(
      inArray(
        bootstrapQueue.placeId,
        db
          .select({ placeId: bootstrapQueue.placeId })
          .from(bootstrapQueue)
          .where(
            and(
              eq(bootstrapQueue.city, city),
              sql`(${bootstrapQueue.status} = 'pending' or (${bootstrapQueue.status} = 'working' and ${bootstrapQueue.updatedAt} < now() - interval '10 minutes'))`,
            ),
          )
          .orderBy(asc(bootstrapQueue.rank))
          .limit(Math.max(1, Math.min(20, limit)))
          .for('update', { skipLocked: true }),
      ),
    )
    .returning({ placeId: bootstrapQueue.placeId, payload: bootstrapQueue.payload, rank: bootstrapQueue.rank });
  return rows.sort((a, b) => a.rank - b.rank).map(({ placeId, payload }) => ({ placeId, payload }));
}

/** Records how a row ended. Once a gym is listed its search result is dropped: it has served its purpose. */
export async function finishCandidate(
  db: Db,
  placeId: string,
  outcome: { status: Exclude<BootstrapStatus, 'pending' | 'working'>; slug?: string | null; items?: number | null; note?: string | null },
): Promise<void> {
  await db
    .update(bootstrapQueue)
    .set({
      status: outcome.status,
      slug: outcome.slug ?? null,
      items: outcome.items ?? null,
      note: outcome.note?.slice(0, 300) ?? null,
      // Kept for a gym that was not listed, so it can be tried again without searching for it afresh.
      ...(outcome.status === 'published' || outcome.status === 'exists' ? { payload: {} } : {}),
      updatedAt: new Date(),
    })
    .where(eq(bootstrapQueue.placeId, placeId));
}

/**
 * Puts a gym back on the list because it could not be read just now (the
 * model or Google was not answering), which says nothing about the gym.
 */
export async function releaseCandidate(db: Db, placeId: string, payload: Record<string, unknown>, note: string): Promise<void> {
  await db
    .update(bootstrapQueue)
    .set({ status: 'pending', payload, note: note.slice(0, 300), updatedAt: new Date() })
    .where(eq(bootstrapQueue.placeId, placeId));
}

/**
 * Gyms an earlier run gave up on for a reason that was not the gym's: no photo
 * could be read at all, or the database refused the row. Their place ids, for
 * looking each one up again.
 */
export async function candidatesToRetry(db: Db, city: string): Promise<string[]> {
  const rows = await db
    .select({ placeId: bootstrapQueue.placeId })
    .from(bootstrapQueue)
    .where(
      and(
        eq(bootstrapQueue.city, city),
        inArray(bootstrapQueue.status, ['too_little', 'failed']),
        sql`(${bootstrapQueue.note} like 'photos 0/%' or ${bootstrapQueue.note} like 'Failed query%')`,
      ),
    )
    .orderBy(asc(bootstrapQueue.rank));
  return rows.map((row) => row.placeId);
}

export interface BootstrapProgress {
  city: string;
  counts: Record<BootstrapStatus, number>;
  /** When the city's list was started; null for a city with no list. */
  startedAt: Date | null;
}

export async function bootstrapProgress(db: Db, city: string): Promise<BootstrapProgress> {
  const rows = await db
    .select({ status: bootstrapQueue.status, n: count(), first: sql<Date>`min(${bootstrapQueue.createdAt})` })
    .from(bootstrapQueue)
    .where(eq(bootstrapQueue.city, city))
    .groupBy(bootstrapQueue.status);
  const counts: Record<BootstrapStatus, number> = { pending: 0, working: 0, published: 0, exists: 0, too_little: 0, failed: 0 };
  let startedAt: Date | null = null;
  for (const row of rows) {
    counts[row.status] = row.n;
    const first = row.first ? new Date(row.first) : null;
    if (first && (!startedAt || first < startedAt)) startedAt = first;
  }
  return { city, counts, startedAt };
}

/** The rows that have ended, for a report: what was listed, and why the rest were not. */
export function bootstrapResults(db: Db, city: string) {
  return db
    .select({ slug: bootstrapQueue.slug, status: bootstrapQueue.status, items: bootstrapQueue.items, note: bootstrapQueue.note, rank: bootstrapQueue.rank })
    .from(bootstrapQueue)
    .where(and(eq(bootstrapQueue.city, city), sql`${bootstrapQueue.status} not in ('pending', 'working')`))
    .orderBy(asc(bootstrapQueue.rank));
}

/**
 * Takes waiting gyms off a city's list unless a fresh search still returns
 * them, for when the search has been made stricter. Gyms already read are
 * left alone. Returns how many were taken off.
 */
export async function prunePending(db: Db, city: string, keep: string[]): Promise<number> {
  const stale = and(
    eq(bootstrapQueue.city, city),
    eq(bootstrapQueue.status, 'pending'),
    keep.length > 0 ? notInArray(bootstrapQueue.placeId, keep) : undefined,
  );
  const gone = await db.delete(bootstrapQueue).where(stale).returning({ placeId: bootstrapQueue.placeId });
  return gone.length;
}

/**
 * Takes down a listing the import made by mistake (a shop, say, that the
 * search took for a gym). Only a gym the import itself listed, and that
 * nobody has checked since, can be removed this way; its row stays on the
 * list as failed, so the place is not picked up again.
 */
export async function removeImported(db: Db, slug: string, note: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ placeId: bootstrapQueue.placeId })
      .from(bootstrapQueue)
      .where(and(eq(bootstrapQueue.slug, slug), eq(bootstrapQueue.status, 'published')))
      .limit(1);
    if (!row) return false;
    const gone = await tx
      .delete(gyms)
      .where(and(eq(gyms.slug, slug), eq(gyms.verification, 'unverified')))
      .returning({ id: gyms.id });
    if (gone.length === 0) return false;
    await tx
      .update(bootstrapQueue)
      .set({ status: 'failed', slug: null, note: `removed: ${note}`.slice(0, 300), updatedAt: new Date() })
      .where(eq(bootstrapQueue.placeId, row.placeId));
    return true;
  });
}

/**
 * Puts every gym the import listed for a city under that city's name. Google
 * files some outlying neighbourhoods under a village's name, which would hide
 * those gyms from a search of the city they were found in. A gym whose new
 * address is taken has its area added to its name. Returns the moves made.
 */
export async function gatherUnderCity(db: Db, city: string): Promise<{ from: string; to: string }[]> {
  const strays = await db
    .select({ id: gyms.id, slug: gyms.slug, name: gyms.name, address: gyms.address, placeId: bootstrapQueue.placeId })
    .from(bootstrapQueue)
    .innerJoin(gyms, eq(gyms.slug, bootstrapQueue.slug))
    .where(and(eq(bootstrapQueue.city, city), eq(bootstrapQueue.status, 'published'), ne(gyms.city, city)))
    .orderBy(asc(bootstrapQueue.rank));
  const moves: { from: string; to: string }[] = [];
  for (const stray of strays) {
    for (const name of [stray.name, stray.address ? `${stray.name} ${stray.address}` : '', `${stray.name} ${stray.slug.split('-')[0]}`]) {
      if (!name) continue;
      const slug = gymSlug(city, name);
      const [taken] = await db.select({ id: gyms.id }).from(gyms).where(eq(gyms.slug, slug)).limit(1);
      if (taken) continue;
      await db.transaction(async (tx) => {
        await tx.update(gyms).set({ city, name, slug }).where(eq(gyms.id, stray.id));
        await tx.update(bootstrapQueue).set({ slug }).where(eq(bootstrapQueue.placeId, stray.placeId));
      });
      moves.push({ from: stray.slug, to: slug });
      break;
    }
  }
  return moves;
}

/**
 * Corrects the name, and optionally the area, of a gym the import listed.
 * Its address on the site follows the name. False if the import did not list
 * that gym, somebody has checked it since, or the new name is taken.
 */
export async function renameImported(db: Db, slug: string, name: string, address?: string): Promise<string | null> {
  const [row] = await db
    .select({ placeId: bootstrapQueue.placeId, id: gyms.id, city: gyms.city })
    .from(bootstrapQueue)
    .innerJoin(gyms, eq(gyms.slug, bootstrapQueue.slug))
    .where(and(eq(bootstrapQueue.slug, slug), eq(bootstrapQueue.status, 'published'), eq(gyms.verification, 'unverified')))
    .limit(1);
  if (!row || name.trim().length < 2) return null;
  const next = gymSlug(row.city, name.trim());
  if (next !== slug) {
    const [taken] = await db.select({ id: gyms.id }).from(gyms).where(eq(gyms.slug, next)).limit(1);
    if (taken) return null;
  }
  await db.transaction(async (tx) => {
    await tx
      .update(gyms)
      .set({ name: name.trim(), slug: next, ...(address === undefined ? {} : { address: address.trim() }) })
      .where(eq(gyms.id, row.id));
    await tx.update(bootstrapQueue).set({ slug: next }).where(eq(bootstrapQueue.placeId, row.placeId));
  });
  return next;
}

/**
 * Puts one named gym on a city's list and takes it straight away, for a gym
 * somebody asked for by name. False if the place is already listed or already
 * on the list.
 */
export async function claimNamed(db: Db, city: string, candidate: BootstrapCandidate): Promise<boolean> {
  if ((await enqueueCandidates(db, city, [candidate])) === 0) return false;
  const taken = await db
    .update(bootstrapQueue)
    .set({ status: 'working', updatedAt: new Date() })
    .where(and(eq(bootstrapQueue.placeId, candidate.placeId), eq(bootstrapQueue.status, 'pending')))
    .returning({ placeId: bootstrapQueue.placeId });
  return taken.length === 1;
}
