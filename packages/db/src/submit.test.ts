/**
 * Integration tests for the merge, against a real Postgres. They run only when
 * DATABASE_URL is set and the migrations are applied; every row they create
 * lives under a throwaway city and is deleted afterwards.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { and, eq } from 'drizzle-orm';
import { createDb, type Db } from './client.ts';
import { renderGymMarkdown } from './export.ts';
import { listGymSummaries } from './queries.ts';
import { getGymRecord } from './record.ts';
import { getGymPlace } from './queries.ts';
import { bumpDailyCounter } from './runs.ts';
import { dailyCounters, gymEquipment, gyms, submissionItems, submissions } from './schema.ts';
import { checkInventory, type InventoryItemInput } from './inventory.ts';
import { submitMemberInventory } from './submit.ts';

const item = (equipmentId: string, count = 1, attributes = {}): InventoryItemInput => ({
  equipmentId,
  count,
  attributes,
});

test('checkInventory rejects short, unknown, duplicated and malformed checklists', () => {
  assert.equal(checkInventory([item('sled'), item('treadmill')]).length, 1);
  const problems = checkInventory([
    item('teleporter'),
    item('sled'),
    item('sled'),
    item('dumbbells', 4),
    item('treadmill', 0),
    item('weight_plates', 1, { type: 'wooden' }),
  ]);
  assert.equal(problems.length, 5, problems.join(' | '));
  assert.deepEqual(checkInventory([item('sled', 2), item('treadmill', 8), item('dumbbells', 1, { range_kg: { min: 2.5, max: 40 } })]), []);
});

describe('submitMemberInventory', { skip: process.env.DATABASE_URL ? false : 'DATABASE_URL is not set' }, () => {
  const city = `Testville ${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  let db: Db;
  let close: () => Promise<void>;
  let slug = '';

  const DAY = 24 * 60 * 60 * 1000;
  const day0 = new Date(Date.now() - 10 * DAY);
  const day5 = new Date(Date.now() - 5 * DAY);
  const today = new Date();

  const inventory = async () => {
    const record = await getGymRecord(db, slug);
    assert.ok(record);
    return new Map(record.equipment.map((e) => [e.equipmentId, e]));
  };

  before(() => {
    ({ db, close } = createDb({ max: 2 }));
  });

  after(async () => {
    await db.delete(gyms).where(eq(gyms.city, city));
    await close();
  });

  test('create mode publishes a member-verified gym', async () => {
    const result = await submitMemberInventory(db, {
      mode: 'create',
      name: 'Merge Test Gym',
      city,
      address: '1 Test Street',
      mapsUrl: 'https://maps.app.goo.gl/test',
      lat: 12.5,
      lng: 77.5,
      peakTimes: 'Evenings',
      now: day0,
      items: [
        item('squat_rack', 4, { type: 'power_rack' }),
        item('dumbbells', 1, { range_kg: { min: 2.5, max: 40 } }),
        item('hack_squat', 2, { type: 'plate_loaded' }),
        item('treadmill', 6),
        item('showers'),
      ],
    });
    assert.ok(result.ok && result.created);
    slug = result.slug;
    assert.match(slug, /^testville-[a-z0-9]+-merge-test-gym$/);

    const record = await getGymRecord(db, slug);
    assert.ok(record);
    assert.equal(record.gym.verification, 'member_verified');
    assert.equal(record.gym.freshness, 'fresh');
    assert.equal(record.gym.peakTimes, 'Evenings');
    assert.equal(record.contributors, 1);
    assert.equal(record.equipment.length, 5);
    // category order: free weights, racks, machines, cardio, facilities
    assert.deepEqual(
      record.equipment.map((e) => e.equipmentId),
      ['dumbbells', 'squat_rack', 'hack_squat', 'treadmill', 'showers'],
    );

    const markdown = renderGymMarkdown(record, { siteUrl: 'https://example.test/' });
    const date = day0.toISOString().slice(0, 10);
    assert.ok(markdown.startsWith(`---\nslug: ${slug}\nname: "Merge Test Gym"\n`));
    assert.ok(markdown.includes(`url: https://example.test/gyms/${slug}\n`));
    assert.ok(markdown.includes(`## Machines\n\n- Hack squat machine x2 (plate loaded) — verified ${date}\n`));
    assert.ok(markdown.includes(`- Dumbbells (2.5–40 kg) — verified ${date}\n`));
    assert.ok(markdown.includes(`- Squat rack x4 (power rack) — verified ${date}\n`));
    assert.ok(markdown.includes(`- Showers — verified ${date}\n`));
    assert.ok(markdown.includes('## Peak times\n\nEvenings\n'));
  });

  test('create mode refuses a gym that is already listed', async () => {
    const result = await submitMemberInventory(db, {
      mode: 'create',
      name: 'merge test GYM',
      city,
      address: 'elsewhere',
      mapsUrl: 'https://maps.app.goo.gl/other',
      items: [item('sled'), item('treadmill'), item('showers')],
    });
    assert.deepEqual(result, { ok: false, code: 'exists', slug });
    assert.equal((await inventory()).size, 5);
  });

  test('update mode edits, adds, removes and flags a disputed count', async () => {
    const result = await submitMemberInventory(db, {
      mode: 'update',
      slug,
      now: day5,
      items: [
        item('squat_rack', 1, { type: 'power_rack' }), // 4 -> 1 within 30 days: disputed
        item('dumbbells', 1, { range_kg: { min: 2.5, max: 50 } }), // new range
        item('hack_squat', 3, { type: 'plate_loaded' }), // 2 -> 3: within 1, not disputed
        item('showers'),
        item('sled', 2), // added; treadmill left out: removed
      ],
    });
    assert.ok(result.ok && !result.created);

    const items = await inventory();
    assert.equal(items.has('treadmill'), false);
    assert.equal(items.get('squat_rack')?.count, 1);
    assert.equal(items.get('squat_rack')?.disputed, true);
    assert.equal(items.get('hack_squat')?.disputed, false);
    assert.deepEqual(items.get('dumbbells')?.attributes, { range_kg: { min: 2.5, max: 50 } });
    assert.equal(items.get('sled')?.count, 2);
    assert.equal(items.get('sled')?.lastVerified.getTime(), day5.getTime());

    const [latest] = await db
      .select({ id: submissions.id })
      .from(submissions)
      .innerJoin(gyms, eq(gyms.id, submissions.gymId))
      .where(and(eq(gyms.slug, slug), eq(submissions.createdAt, day5)));
    assert.ok(latest);
    const sources = await db
      .select({ id: submissionItems.equipmentId, source: submissionItems.source })
      .from(submissionItems)
      .where(eq(submissionItems.submissionId, latest.id));
    const bySource = Object.fromEntries(sources.map((s) => [s.id, s.source]));
    assert.equal(bySource.treadmill, 'user_removed');
    assert.equal(bySource.sled, 'user_added');
    assert.equal(bySource.squat_rack, 'user_edited');
  });

  test('a member replaces bootstrap items but never owner-verified ones', async () => {
    const [gym] = await db.select({ id: gyms.id }).from(gyms).where(eq(gyms.slug, slug));
    assert.ok(gym);
    const at = (id: string) => and(eq(gymEquipment.gymId, gym.id), eq(gymEquipment.equipmentId, id));
    await db.update(gymEquipment).set({ verification: 'owner_verified' }).where(at('sled'));
    await db
      .update(gymEquipment)
      .set({ verification: 'unverified', countUnknown: true, confidence: 0.5 })
      .where(at('hack_squat'));
    await db.update(gymEquipment).set({ verification: 'owner_verified' }).where(at('showers'));

    const result = await submitMemberInventory(db, {
      mode: 'update',
      slug,
      now: today,
      items: [
        item('squat_rack', 1, { type: 'power_rack' }),
        item('dumbbells', 1, { range_kg: { min: 2.5, max: 50 } }),
        item('hack_squat', 6, { type: 'plate_loaded' }), // bootstrap value: replaced, not disputed
        item('sled', 9), // owner-verified: stays at 2
        // showers left out, but owner-verified: stays
      ],
    });
    assert.ok(result.ok);

    const items = await inventory();
    assert.equal(items.get('sled')?.count, 2);
    assert.equal(items.get('sled')?.verification, 'owner_verified');
    assert.equal(items.has('showers'), true);
    assert.equal(items.get('hack_squat')?.count, 6);
    assert.equal(items.get('hack_squat')?.verification, 'member_verified');
    assert.equal(items.get('hack_squat')?.countUnknown, false);
    assert.equal(items.get('hack_squat')?.disputed, false);
    assert.equal(items.get('squat_rack')?.disputed, false); // same count as 5 days ago

    const record = await getGymRecord(db, slug);
    assert.equal(record?.contributors, 3);
  });

  test('the directory filters by text, city and required equipment', async () => {
    const slugs = async (filters: Parameters<typeof listGymSummaries>[1]) =>
      (await listGymSummaries(db, filters)).map((g) => g.slug);
    assert.deepEqual(await slugs({ city: city.toUpperCase() }), [slug]);
    assert.deepEqual(await slugs({ city, q: 'merge test' }), [slug]);
    assert.deepEqual(await slugs({ city, q: '100%_nope' }), []);
    assert.deepEqual(await slugs({ city, has: ['sled', 'squat_rack'] }), [slug]);
    assert.deepEqual(await slugs({ city, has: ['sled', 'swimming_pool'] }), []);
  });

  test('update mode reports a missing gym and invalid input changes nothing', async () => {
    const missing = await submitMemberInventory(db, {
      mode: 'update',
      slug: 'no-such-gym',
      items: [item('sled'), item('treadmill'), item('showers')],
    });
    assert.deepEqual(missing, { ok: false, code: 'not_found' });

    const invalid = await submitMemberInventory(db, { mode: 'update', slug, items: [item('sled')] });
    assert.ok(!invalid.ok && invalid.code === 'invalid');
    assert.equal((await getGymRecord(db, slug))?.contributors, 3);
  });
});

describe('an unreviewed read', { skip: process.env.DATABASE_URL ? false : 'DATABASE_URL is not set' }, () => {
  const city = `Drafton ${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  let db: Db;
  let close: () => Promise<void>;

  before(() => {
    ({ db, close } = createDb({ max: 2 }));
  });

  after(async () => {
    await db.delete(gyms).where(eq(gyms.city, city));
    await close();
  });

  test('publishes as unverified with no address, keeps the reader\'s doubt, and gives way to the first person who checks', async () => {
    const read = await submitMemberInventory(db, {
      mode: 'create',
      name: 'Draft Gym',
      city,
      mapsUrl: 'https://maps.app.goo.gl/draft',
      unreviewed: 'maps_bootstrap',
      items: [
        { ...item('squat_rack'), confidence: 0.6, countUnknown: true },
        { ...item('dumbbells'), confidence: 0.55, countUnknown: true },
        { ...item('leg_press', 2), confidence: 1.7 },
        { ...item('showers') },
      ],
    });
    assert.ok(read.ok && read.created);
    const record = await getGymRecord(db, read.slug);
    assert.ok(record);
    assert.equal(record.gym.verification, 'unverified');
    assert.equal(record.gym.address, '');
    assert.equal(record.contributors, 0, 'a read from public sources is not a contribution from a person');
    const byId = new Map(record.equipment.map((e) => [e.equipmentId, e]));
    assert.deepEqual(
      [byId.get('squat_rack')?.verification, byId.get('squat_rack')?.countUnknown, byId.get('squat_rack')?.confidence],
      ['unverified', true, 0.6],
    );
    assert.deepEqual([byId.get('leg_press')?.count, byId.get('leg_press')?.countUnknown, byId.get('leg_press')?.confidence], [2, false, 1]);
    assert.equal(byId.get('showers')?.confidence, 0.5, 'no stated confidence is recorded as a coin toss');
    const markdown = renderGymMarkdown(record);
    assert.ok(!markdown.includes('address:'), 'an empty address is left out of the file');
    assert.ok(markdown.includes(`\n${city}\n`));

    const [submission] = await db.select().from(submissions).where(eq(submissions.gymId, record.gym.id));
    assert.equal(submission?.source, 'maps_bootstrap');
    const rows = await db.select().from(submissionItems).where(eq(submissionItems.submissionId, submission!.id));
    assert.ok(rows.every((row) => row.source === 'model'));

    // A person then corrects it: their list replaces the read, and the gym becomes member verified.
    const checked = await submitMemberInventory(db, {
      mode: 'update',
      slug: read.slug,
      items: [item('squat_rack', 3), item('dumbbells'), item('sauna')],
    });
    assert.ok(checked.ok);
    const after = await getGymRecord(db, read.slug);
    assert.equal(after?.gym.verification, 'member_verified');
    assert.deepEqual(after?.equipment.map((e) => e.equipmentId).sort(), ['dumbbells', 'sauna', 'squat_rack']);
    const rack = after?.equipment.find((e) => e.equipmentId === 'squat_rack');
    assert.deepEqual([rack?.count, rack?.countUnknown, rack?.verification, rack?.disputed], [3, false, 'member_verified', false]);
  });

  test('a list read from the contributor\'s own photos counts as their contribution, still unverified', async () => {
    const read = await submitMemberInventory(db, {
      mode: 'create',
      name: 'Photo Gym',
      city,
      address: 'North Lane',
      mapsUrl: 'https://maps.app.goo.gl/photo',
      unreviewed: 'member',
      items: [item('treadmill', 6), item('sled'), item('showers')],
    });
    assert.ok(read.ok);
    const record = await getGymRecord(db, read.slug);
    assert.deepEqual([record?.gym.verification, record?.contributors, record?.gym.address], ['unverified', 1, 'North Lane']);
  });
});

describe('daily counters', { skip: process.env.DATABASE_URL ? false : 'DATABASE_URL is not set' }, () => {
  const name = `test_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  let db: Db;
  let close: () => Promise<void>;

  before(() => {
    ({ db, close } = createDb({ max: 4 }));
  });

  after(async () => {
    await db.delete(dailyCounters).where(eq(dailyCounters.name, name));
    await close();
  });

  test('bumpDailyCounter counts per day and never hands two callers the same number', async () => {
    const monday = new Date('2026-12-14T23:59:00Z');
    const tuesday = new Date('2026-12-15T00:01:00Z');
    assert.equal(await bumpDailyCounter(db, name, monday), 1);
    assert.equal(await bumpDailyCounter(db, name, monday), 2);
    assert.equal(await bumpDailyCounter(db, name, tuesday), 1);

    const racing = await Promise.all(Array.from({ length: 8 }, () => bumpDailyCounter(db, name, tuesday)));
    assert.deepEqual([...racing].sort((a, b) => a - b), [2, 3, 4, 5, 6, 7, 8, 9]);
  });

  test('getGymPlace returns null for a slug with no gym', async () => {
    assert.equal(await getGymPlace(db, 'no-such-gym'), null);
  });
});
