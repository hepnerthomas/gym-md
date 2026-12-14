import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAttributes, getEquipment } from '@gymmd/taxonomy';
import { freshnessFor, gymSlug } from './rules.ts';
import { seedGyms } from './seed-data.ts';

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

test('there are 3 seed gyms with unique slugs', () => {
  assert.equal(seedGyms.length, 3);
  const slugs = seedGyms.map((g) => gymSlug(g.city, g.name));
  assert.equal(new Set(slugs).size, 3);
  for (const slug of slugs) assert.match(slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test('every seed item is a valid taxonomy item with valid attributes', () => {
  for (const gym of seedGyms) {
    const ids = gym.items.map((i) => i.equipmentId);
    assert.equal(new Set(ids).size, ids.length, `${gym.name}: duplicate item`);
    for (const item of gym.items) {
      const equipment = getEquipment(item.equipmentId);
      assert.ok(equipment, `${gym.name}: unknown equipment id ${item.equipmentId}`);
      assert.deepEqual(checkAttributes(item.equipmentId, item.attributes ?? {}), []);
      const count = item.count ?? 1;
      assert.ok(Number.isInteger(count) && count >= 1, `${gym.name}: bad count for ${item.equipmentId}`);
      if (!equipment.countable) assert.equal(count, 1, `${item.equipmentId} is not countable`);
      assert.ok(item.confidence >= 0 && item.confidence <= 1);
    }
  }
});

test('the seeds cover every verification level and freshness bucket', () => {
  assert.deepEqual(
    seedGyms.map((g) => g.verification).sort(),
    ['member_verified', 'owner_verified', 'unverified'],
  );
  assert.deepEqual(
    seedGyms.map((g) => freshnessFor(daysAgo(g.verifiedDaysAgo))).sort(),
    ['aging', 'fresh', 'stale'],
  );
});

test('the bootstrap-style gym follows the bootstrap rules', () => {
  const bootstrapped = seedGyms.filter((g) => g.source === 'maps_bootstrap');
  assert.equal(bootstrapped.length, 1);
  for (const item of bootstrapped[0]?.items ?? []) {
    assert.ok(item.confidence <= 0.6, `${item.equipmentId}: confidence above the 0.6 cap`);
    assert.equal(item.count ?? 1, 1);
  }
});

test('freshnessFor uses the 90 and 180 day boundaries', () => {
  const now = new Date('2026-12-06T00:00:00Z');
  const at = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  assert.equal(freshnessFor(at(0), now), 'fresh');
  assert.equal(freshnessFor(at(89), now), 'fresh');
  assert.equal(freshnessFor(at(90), now), 'aging');
  assert.equal(freshnessFor(at(180), now), 'aging');
  assert.equal(freshnessFor(at(181), now), 'stale');
});

test('gymSlug builds city-name in kebab-case', () => {
  assert.equal(gymSlug('Bangalore', 'Ironworks Barbell Club'), 'bangalore-ironworks-barbell-club');
  assert.equal(gymSlug('New Delhi', "Raj's Gym – Saket"), 'new-delhi-rajs-gym-saket');
});
