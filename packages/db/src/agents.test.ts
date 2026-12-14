import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { eq } from 'drizzle-orm';
import { equipment } from '@gymmd/taxonomy';
import {
  gymIndexJson,
  listGymIndex,
  parseHas,
  renderGymIndexMarkdown,
  renderLlmsTxt,
  renderTaxonomyMarkdown,
  type GymIndexEntry,
} from './agents.ts';
import { createDb, type Db } from './client.ts';
import { gyms } from './schema.ts';
import { submitMemberInventory } from './submit.ts';

const SITE = 'https://gym-md.tech';

const entry = (overrides: Partial<GymIndexEntry>): GymIndexEntry => ({
  slug: 'bengaluru-ironhouse',
  name: 'Ironhouse',
  city: 'Bengaluru',
  address: 'Koramangala',
  coverage: 'checked',
  lastUpdated: new Date('2026-12-01T10:00:00Z'),
  items: [
    { equipmentId: 'dumbbells', name: 'Dumbbells', countable: false, count: 1, countUnknown: false, attributes: { range_kg: { min: 2.5, max: 40 } } },
    { equipmentId: 'squat_rack', name: 'Squat rack', countable: true, count: 3, countUnknown: false, attributes: { type: 'power_rack' } },
    { equipmentId: 'treadmill', name: 'Treadmill', countable: true, count: 1, countUnknown: true, attributes: {} },
  ],
  ...overrides,
});

test('llms.txt tells an assistant what to fetch, in full links it can follow', () => {
  const guide = renderLlmsTxt({ siteUrl: `${SITE}/`, totalGyms: 14, cities: [{ city: 'Bengaluru', gyms: 12 }, { city: 'New Delhi', gyms: 2 }] });
  assert.ok(guide.startsWith('# GYM.md\n\n> '), 'the llms.txt shape: a title, then a one-paragraph summary');
  assert.ok(guide.includes('14 gyms are listed.'));
  for (const link of [`${SITE}/gyms.md`, `${SITE}/taxonomy.md`, `${SITE}/gyms.json`, `${SITE}/sitemap.xml`, `${SITE}/gyms.md?has=squat_rack,sauna`]) {
    assert.ok(guide.includes(link), link);
  }
  assert.ok(guide.includes(`- [Bengaluru](${SITE}/gyms.md?city=Bengaluru): 12 gyms`));
  assert.ok(guide.includes(`- [New Delhi](${SITE}/gyms.md?city=New%20Delhi): 2 gyms`), 'a city with a space is still a working link');
  assert.ok(guide.includes('never rule a gym out'), 'the rule for partial lists is spelled out');
  assert.ok(!guide.includes('//gyms'), 'a trailing slash on the site address does not double up');
  assert.ok(renderLlmsTxt({ siteUrl: SITE, totalGyms: 1, cities: [] }).includes('1 gym is listed.'));
});

test('the gym index lists what each gym has and says how far each list can be trusted', () => {
  const markdown = renderGymIndexMarkdown(
    [
      entry({}),
      entry({ slug: 'bengaluru-cult-4th-block', name: 'Cult Gym Koramangala 4th Block', coverage: 'public_only', address: '' }),
      entry({ slug: 'bengaluru-empty', name: 'Empty', coverage: 'unchecked_photos', items: [], lastUpdated: null }),
    ],
    { siteUrl: SITE, totalGyms: 3 },
  );
  assert.ok(markdown.includes('All 3 listed gyms.'));
  assert.ok(markdown.includes(`## [Ironhouse](${SITE}/gyms/bengaluru-ironhouse.md)`));
  assert.ok(markdown.includes('- Where: Koramangala, Bengaluru'));
  assert.ok(markdown.includes('- List: checked by someone who trains there. 3 items, last updated 2026-12-01.'));
  assert.ok(markdown.includes('- Has: Dumbbells (2.5–40 kg); Squat rack x3 (power rack); Treadmill (count unknown)'));
  assert.ok(markdown.includes(`- Page for people: ${SITE}/gyms/bengaluru-ironhouse`));
  // No address: the city alone, not a stray comma.
  assert.ok(markdown.includes('## [Cult Gym Koramangala 4th Block]') && markdown.includes('- Where: Bengaluru\n- List: PARTIAL'));
  assert.ok(markdown.includes('a missing item is unknown, not absent'));
  assert.ok(markdown.includes('- List: UNCHECKED') && markdown.includes('0 items.\n- Has: nothing recorded yet'));
});

test('a narrowed index says what it was narrowed by, and warns that partial lists drop out of equipment filters', () => {
  const narrowed = renderGymIndexMarkdown([entry({})], {
    siteUrl: SITE,
    totalGyms: 40,
    filters: { city: 'Bengaluru', has: ['squat_rack', 'sauna'], q: 'kora' },
    unknownIds: ['teleporter'],
  });
  assert.ok(narrowed.includes('1 of the 40 listed gyms, in Bengaluru, with all of: Squat rack, Sauna, matching "kora".'));
  assert.ok(narrowed.includes('"teleporter" is not an equipment id and was ignored.'));
  assert.ok(narrowed.includes('A gym marked PARTIAL may have this equipment without it being listed'));

  const none = renderGymIndexMarkdown([], { siteUrl: SITE, totalGyms: 40, filters: { city: 'Atlantis' } });
  assert.ok(none.includes('0 of the 40 listed gyms, in Atlantis.') && none.includes('No gyms match.'));

  const capped = renderGymIndexMarkdown([entry({})], { siteUrl: SITE, totalGyms: 900 });
  assert.ok(capped.includes('All 1 listed gyms of 900; narrow by city to see the rest.'));
});

test('a large directory with nothing to narrow it answers with its cities, not every gym', () => {
  const cities = [{ city: 'Bengaluru', gyms: 102 }, { city: 'Ho Chi Minh City', gyms: 100 }, { city: 'Phuket', gyms: 1 }];
  const markdown = renderGymIndexMarkdown([], { siteUrl: SITE, totalGyms: 203, cities });
  assert.ok(markdown.includes('203 gyms are listed, in 3 cities.'));
  assert.ok(markdown.includes(`- [Bengaluru](${SITE}/gyms.md?city=Bengaluru): 102 gyms`));
  assert.ok(markdown.includes(`- [Ho Chi Minh City](${SITE}/gyms.md?city=Ho%20Chi%20Minh%20City): 100 gyms`));
  assert.ok(markdown.includes(`- [Phuket](${SITE}/gyms.md?city=Phuket): 1 gym\n`));
  assert.ok(markdown.includes('ask before choosing a city'));
  assert.ok(!markdown.includes('No gyms match.') && !markdown.includes('## ['), 'no gym sections, and not an empty result');

  const json = gymIndexJson([], { siteUrl: SITE, totalGyms: 203, cities });
  assert.equal(json.gyms.length, 0);
  assert.deepEqual((json as { cities?: unknown[] }).cities?.[1], {
    city: 'Ho Chi Minh City',
    gyms: 100,
    markdown_url: `${SITE}/gyms.md?city=Ho%20Chi%20Minh%20City`,
    json_url: `${SITE}/gyms.json?city=Ho%20Chi%20Minh%20City`,
  });
  assert.ok(!('cities' in gymIndexJson([], { siteUrl: SITE, totalGyms: 5 })), 'a small directory still lists its gyms');

  const guide = renderLlmsTxt({ siteUrl: SITE, totalGyms: 203, cities });
  assert.ok(guide.includes(`Fetch the index for the person's city: ${SITE}/gyms.md?city=<City>`));
});

test('the JSON index carries the same facts with links to each gym in every form', () => {
  const json = gymIndexJson([entry({ coverage: 'public_only' })], { siteUrl: SITE, totalGyms: 5, filters: { city: 'Bengaluru' } });
  assert.deepEqual(
    { total: json.total_gyms, count: json.count, guide: json.guide, filters: json.filters },
    { total: 5, count: 1, guide: `${SITE}/llms.txt`, filters: { city: 'Bengaluru' } },
  );
  const gym = json.gyms[0]!;
  assert.deepEqual(
    [gym.coverage, gym.last_updated, gym.url, gym.markdown_url, gym.json_url],
    ['public_only', '2026-12-01', `${SITE}/gyms/bengaluru-ironhouse`, `${SITE}/gyms/bengaluru-ironhouse.md`, `${SITE}/gyms/bengaluru-ironhouse.json`],
  );
  assert.deepEqual(
    gym.equipment.map((item) => [item.equipment_id, item.count]),
    [['dumbbells', null], ['squat_rack', 3], ['treadmill', null]],
    'a count is given only where it is known',
  );
});

test('parseHas separates real equipment ids from typos', () => {
  assert.deepEqual(parseHas(' squat_rack, SAUNA ,teleporter,,squat_rack '), { has: ['squat_rack', 'sauna'], unknown: ['teleporter'] });
  assert.deepEqual(parseHas(null), { has: [], unknown: [] });
});

test('the vocabulary page lists every equipment id with its names', () => {
  const page = renderTaxonomyMarkdown(SITE);
  for (const item of equipment) assert.ok(page.includes(`- \`${item.id}\`: ${item.name}`), item.id);
  assert.ok(page.includes(`${SITE}/gyms.md?has=squat_rack,sauna`));
  assert.ok(/- `hack_squat`: .*\(also called: /.test(page));
});

describe('listGymIndex', { skip: process.env.DATABASE_URL ? false : 'DATABASE_URL is not set' }, () => {
  const city = `Indexton ${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  let db: Db;
  let close: () => Promise<void>;

  before(async () => {
    ({ db, close } = createDb({ max: 2 }));
    const item = (equipmentId: string, count = 1) => ({ equipmentId, count, attributes: {} });
    await submitMemberInventory(db, {
      mode: 'create',
      name: 'Checked Gym',
      city,
      address: 'North',
      mapsUrl: 'https://maps.app.goo.gl/a',
      items: [item('sled'), item('squat_rack', 4), item('sauna')],
    });
    await submitMemberInventory(db, {
      mode: 'create',
      name: 'Public Gym',
      city,
      mapsUrl: 'https://maps.app.goo.gl/b',
      unreviewed: 'maps_bootstrap',
      items: [{ ...item('treadmill'), countUnknown: true }, item('dumbbells'), item('squat_rack')],
    });
    await submitMemberInventory(db, {
      mode: 'create',
      name: 'Photo Gym',
      city,
      mapsUrl: 'https://maps.app.goo.gl/c',
      unreviewed: 'member',
      items: [item('leg_press', 2), item('dumbbells'), item('showers')],
    });
  });

  after(async () => {
    await db.delete(gyms).where(eq(gyms.city, city));
    await close();
  });

  test('returns each gym with its whole list, in taxonomy order, and how the list was made', async () => {
    const index = await listGymIndex(db, { city });
    const byName = new Map(index.map((gym) => [gym.name, gym]));
    assert.deepEqual([...byName.keys()].sort(), ['Checked Gym', 'Photo Gym', 'Public Gym']);
    assert.deepEqual(
      ['Checked Gym', 'Public Gym', 'Photo Gym'].map((name) => byName.get(name)?.coverage),
      ['checked', 'public_only', 'unchecked_photos'],
    );
    const checked = byName.get('Checked Gym')!;
    assert.deepEqual(checked.items.map((item) => [item.equipmentId, item.count]), [['squat_rack', 4], ['sled', 1], ['sauna', 1]]);
    assert.ok(checked.lastUpdated instanceof Date);
    assert.equal(byName.get('Public Gym')?.items.find((item) => item.equipmentId === 'treadmill')?.countUnknown, true);
    assert.equal(byName.get('Public Gym')?.address, '');
  });

  test('takes the directory filters', async () => {
    assert.deepEqual((await listGymIndex(db, { city, has: ['squat_rack', 'sauna'] })).map((gym) => gym.name), ['Checked Gym']);
    assert.deepEqual((await listGymIndex(db, { city, q: 'photo' })).map((gym) => gym.name), ['Photo Gym']);
    assert.deepEqual(await listGymIndex(db, { city: 'nowhere at all' }), []);
  });
});
