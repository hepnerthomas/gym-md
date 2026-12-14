/**
 * Integration tests for the bulk import's work list, against a real Postgres.
 * They run only when DATABASE_URL is set; every row lives under a throwaway
 * city and is deleted afterwards.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import {
  candidatesToRetry,
  releaseCandidate,
  bootstrapProgress,
  bootstrapResults,
  claimCandidates,
  claimNamed,
  enqueueCandidates,
  finishCandidate,
  gatherUnderCity,
  prunePending,
  removeImported,
  renameImported,
} from './bootstrap.ts';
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
    assert.deepEqual(done?.payload, {}, 'the search result is dropped once the gym is listed');
    const [skipped] = await db.select().from(bootstrapQueue).where(eq(bootstrapQueue.placeId, place(2)));
    assert.equal((skipped?.payload as { name?: string }).name, 'Gym 2', 'a gym that was not listed keeps its search result');
  });

  test('a stricter search takes waiting gyms off the list, and never ones already read', async () => {
    assert.equal(await enqueueCandidates(db, city, [candidate(5), candidate(6), candidate(7)]), 3);
    // The new search still returns 6, and 1 (already listed); 5 and 7 are no longer wanted.
    assert.equal(await prunePending(db, city, [place(6), place(1)]), 2);
    const left = await db.select({ placeId: bootstrapQueue.placeId, status: bootstrapQueue.status }).from(bootstrapQueue).where(eq(bootstrapQueue.city, city));
    assert.deepEqual(left.map((row) => row.placeId).sort(), [1, 2, 3, 4, 6].map(place).sort());
  });

  test('a mistaken listing can be taken down, but only one the import made and nobody has checked', async () => {
    const items = ['sled', 'treadmill', 'dumbbells'].map((equipmentId) => ({ equipmentId, count: 1, attributes: {} }));
    const shop = await submitMemberInventory(db, { mode: 'create', unreviewed: 'maps_bootstrap', name: 'Equipment Shop', city, mapsUrl: 'https://maps.google.com/?cid=6', placeId: place(6), items });
    assert.equal(shop.ok, true);
    const shopSlug = shop.ok ? shop.slug : '';
    await claimCandidates(db, city, 5);
    await finishCandidate(db, place(6), { status: 'published', slug: shopSlug, items: 3 });

    const member = await db.select({ slug: gyms.slug }).from(gyms).where(eq(gyms.placeId, place(9)));
    assert.equal(await removeImported(db, member[0]!.slug, 'not a gym'), false, 'a gym a member added was removable');
    assert.equal(await removeImported(db, 'no-such-gym', 'not a gym'), false);

    assert.equal(await removeImported(db, shopSlug, 'not a gym'), true);
    assert.deepEqual(await db.select().from(gyms).where(eq(gyms.slug, shopSlug)), []);
    const [row] = await db.select().from(bootstrapQueue).where(eq(bootstrapQueue.placeId, place(6)));
    assert.deepEqual([row?.status, row?.slug, row?.note], ['failed', null, 'removed: not a gym']);
    // It stays on the list, so the next search does not queue it again.
    assert.equal(await enqueueCandidates(db, city, [candidate(6)]), 0);
    assert.equal(await removeImported(db, shopSlug, 'not a gym'), false, 'removed twice');
  });

  test('gyms filed under a village are gathered under the city, renamed by area when the address is taken', async () => {
    const items = ['sled', 'treadmill', 'dumbbells'].map((equipmentId) => ({ equipmentId, count: 1, attributes: {} }));
    const village = `Village ${tag}`;
    const list = async (n: number, name: string, where: string, address: string) => {
      // Queued first, as in a real run: a place already listed is never queued.
      await enqueueCandidates(db, city, [candidate(n)]);
      await claimCandidates(db, city, 5);
      const made = await submitMemberInventory(db, { mode: 'create', unreviewed: 'maps_bootstrap', name, city: where, address, mapsUrl: `https://maps.google.com/?cid=${n}`, placeId: place(n), items });
      assert.equal(made.ok, true);
      await finishCandidate(db, place(n), { status: 'published', slug: made.ok ? made.slug : '', items: 3 });
      return made.ok ? made.slug : '';
    };
    const inCity = await list(20, 'Chain Gym', city, 'Centre');
    const stray = await list(21, 'Chain Gym', village, 'Outskirts');
    const other = await list(22, 'Lone Gym', village, 'Outskirts');

    const moves = await gatherUnderCity(db, city);
    const cityPart = inCity.replace(/-chain-gym$/, '');
    assert.deepEqual(moves, [
      { from: stray, to: `${cityPart}-chain-gym-outskirts` },
      { from: other, to: `${cityPart}-lone-gym` },
    ]);
    const moved = await db.select({ name: gyms.name, city: gyms.city }).from(gyms).where(eq(gyms.placeId, place(21)));
    assert.deepEqual(moved, [{ name: 'Chain Gym Outskirts', city }]);
    const [row] = await db.select({ slug: bootstrapQueue.slug }).from(bootstrapQueue).where(eq(bootstrapQueue.placeId, place(21)));
    assert.equal(row?.slug, `${cityPart}-chain-gym-outskirts`);
    assert.deepEqual(await gatherUnderCity(db, city), [], 'a second pass has nothing to do');

    // A badly named listing can be corrected, unless the name is another gym's or the gym is not the import's.
    const renamed = await renameImported(db, `${cityPart}-lone-gym`, 'Lone Gym Riverside', 'Riverside');
    assert.equal(renamed, `${cityPart}-lone-gym-riverside`);
    const [fixed] = await db.select({ name: gyms.name, address: gyms.address }).from(gyms).where(eq(gyms.placeId, place(22)));
    assert.deepEqual(fixed, { name: 'Lone Gym Riverside', address: 'Riverside' });
    assert.equal(await renameImported(db, renamed!, 'Chain Gym'), null, 'took a name already in use');
    assert.equal(await renameImported(db, 'no-such-gym', 'Anything'), null);
    await db.delete(gyms).where(eq(gyms.city, village));
  });

  test('a gym asked for by name is taken at once, and only once', async () => {
    assert.equal(await claimNamed(db, city, candidate(30)), true);
    const [row] = await db.select({ status: bootstrapQueue.status }).from(bootstrapQueue).where(eq(bootstrapQueue.placeId, place(30)));
    assert.equal(row?.status, 'working');
    assert.equal(await claimNamed(db, city, candidate(30)), false, 'taken twice');
    assert.equal(await claimNamed(db, city, candidate(9)), false, 'a gym already listed was taken');
  });

  test('a gym that could not be read goes back on the list, and ones given up on for that reason can be found again', async () => {
    await enqueueCandidates(db, city, [candidate(40), candidate(41), candidate(42), candidate(43)]);
    await claimCandidates(db, city, 10);
    await releaseCandidate(db, place(40), { name: 'Gym 40', photoNames: ['p'], tries: 1 }, 'could not be read (try 1): photos 0/10, website failed');
    const [released] = await db.select().from(bootstrapQueue).where(eq(bootstrapQueue.placeId, place(40)));
    assert.deepEqual([released?.status, (released?.payload as { tries?: number }).tries], ['pending', 1]);

    // What the first version left behind when the model ran out of credit, and a clash on a gym's address.
    await finishCandidate(db, place(41), { status: 'too_little', items: 0, note: 'photos 0/10, website failed' });
    await finishCandidate(db, place(42), { status: 'failed', note: 'Failed query: insert into "gyms" ...' });
    // A gym that really has little to show is left alone.
    await finishCandidate(db, place(43), { status: 'too_little', items: 2, note: 'photos 10/10, website read' });
    assert.deepEqual(await candidatesToRetry(db, city), [place(41), place(42)]);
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
