/**
 * Integration tests for the bulk import's work list, against a real Postgres.
 * They run only when DATABASE_URL is set; every row lives under a throwaway
 * city and is deleted afterwards.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import { bootstrapProgress, bootstrapResults, claimCandidates, enqueueCandidates, finishCandidate } from './bootstrap.ts';
import { createDb, type Db } from './client.ts';
import { bootstrapSpendSince, countExtractionRunsSince, recordExtractionRun } from './runs.ts';
import { bootstrapQueue, extractionRuns, gyms } from './schema.ts';
import { submitMemberInventory } from './submit.ts';

describe('bootstrap queue', { skip: process.env.DATABASE_URL ? false : 'DATABASE_URL is not set' }, () => {
  const tag = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const city = `Queueville ${tag}`;
  const place = (n: number) => `test-place-${tag}-${n}`;
  const candidate = (n: number) => ({ placeId: place(n), payload: { name: `Gym ${n}`, photoNames: ['p'] } });
  const runIds: string[] = [];
  let db: Db;
  let close: () => Promise<void>;

  before(() => {
    ({ db, close } = createDb({ max: 4 }));
  });
  after(async () => {
    await db.delete(bootstrapQueue).where(eq(bootstrapQueue.city, city));
    await db.delete(gyms).where(eq(gyms.city, city));
    if (runIds.length > 0) await db.delete(extractionRuns).where(inArray(extractionRuns.id, runIds));
    await close();
  });

  test('adds new places in order, and skips ones already queued or already listed', async () => {
    const listed = await submitMemberInventory(db, {
      mode: 'create',
      name: 'Already Here',
      city,
      mapsUrl: 'https://maps.google.com/?cid=1',
      placeId: place(9),
      items: ['sled', 'treadmill', 'dumbbells'].map((equipmentId) => ({ equipmentId, count: 1, attributes: {} })),
    });
    assert.equal(listed.ok, true);

    assert.equal(await enqueueCandidates(db, city, [candidate(1), candidate(2), candidate(9)]), 2);
    // A second search finds one of the same gyms and two new ones: only the new ones go on, after the first lot.
    assert.equal(await enqueueCandidates(db, city, [candidate(2), candidate(3), candidate(4)]), 2);
    const rows = await db.select().from(bootstrapQueue).where(eq(bootstrapQueue.city, city));
    assert.deepEqual(
      rows.sort((a, b) => a.rank - b.rank).map((row) => [row.placeId, row.rank, row.status]),
      [1, 2, 3, 4].map((n) => [place(n), n, 'pending']),
    );
  });

  test('two requests at once never take the same gym, and take them most prominent first', async () => {
    const [first, second] = await Promise.all([claimCandidates(db, city, 2), claimCandidates(db, city, 2)]);
    const taken = [...first, ...second].map((row) => row.placeId);
    assert.equal(new Set(taken).size, taken.length, 'a gym was claimed twice');
    assert.deepEqual([...taken].sort(), [1, 2, 3, 4].map(place).sort());
    assert.equal((first[0]?.payload as { name?: string }).name?.startsWith('Gym '), true);
    assert.deepEqual(await claimCandidates(db, city, 5), [], 'nothing is left to claim');
    assert.equal((await bootstrapProgress(db, city)).counts.working, 4);
  });

  test('a finished gym records how it ended, and one abandoned mid-read is taken again', async () => {
    await finishCandidate(db, place(1), { status: 'published', slug: 'queueville-gym-1', items: 7, note: 'photos 10/10, website read' });
    await finishCandidate(db, place(2), { status: 'too_little', items: 1, note: 'photos 2/2, website no_website' });
    // Place 3's request died a quarter of an hour ago; place 4's is still going.
    await db.update(bootstrapQueue).set({ updatedAt: new Date(Date.now() - 15 * 60 * 1000) }).where(eq(bootstrapQueue.placeId, place(3)));

    assert.deepEqual((await claimCandidates(db, city, 5)).map((row) => row.placeId), [place(3)]);

    const progress = await bootstrapProgress(db, city);
    assert.deepEqual(progress.counts, { pending: 0, working: 2, published: 1, exists: 0, too_little: 1, failed: 0 });
    assert.ok(progress.startedAt instanceof Date);
    const results = await bootstrapResults(db, city);
    assert.deepEqual(
      results.map(({ slug, status, items }) => ({ slug, status, items })),
      [
        { slug: 'queueville-gym-1', status: 'published', items: 7 },
        { slug: null, status: 'too_little', items: 1 },
      ],
    );
    const [done] = await db.select().from(bootstrapQueue).where(eq(bootstrapQueue.placeId, place(1)));
    assert.deepEqual(done?.payload, {}, 'the search result is dropped once the gym is done');
  });

  test("an import's model runs are counted apart from the form's daily allowance", async () => {
    const since = new Date(Date.now() - 60 * 1000);
    const formBefore = await countExtractionRunsSince(db, since);
    const spendBefore = await bootstrapSpendSince(db, since);
    const usage = { model: 'claude-haiku-5-5', promptVersion: `test-${tag}`, framesSent: 10, tokensIn: 100, tokensOut: 50, costUsd: 0.0057 };
    await recordExtractionRun(db, usage, new Date(), 'bootstrap');
    await recordExtractionRun(db, usage, new Date(), 'bootstrap');
    const mine = await db.select({ id: extractionRuns.id }).from(extractionRuns).where(eq(extractionRuns.promptVersion, `test-${tag}`));
    runIds.push(...mine.map((row) => row.id));

    assert.equal(await countExtractionRunsSince(db, since), formBefore, 'the form allowance moved');
    const spendAfter = await bootstrapSpendSince(db, since);
    assert.equal(spendAfter.runs - spendBefore.runs, 2);
    assert.ok(Math.abs(spendAfter.costUsd - spendBefore.costUsd - 0.0114) < 0.0002);
  });
});
