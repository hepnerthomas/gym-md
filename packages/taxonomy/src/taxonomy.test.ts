import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CATEGORIES,
  MIN_ITEMS,
  checkAttributes,
  equipment,
  getEquipment,
  resolveEquipment,
  validateTaxonomy,
} from './index.ts';

const item = (id: string, aliases: string[] = [], extra: Record<string, unknown> = {}) => ({
  id,
  name: `Item ${id}`,
  category: 'machines',
  aliases,
  countable: true,
  attributes: [],
  muscle_groups: [],
  ...extra,
});

const check = (items: unknown[]) =>
  validateTaxonomy(items, { minItems: 0, requireAllCategories: false }).errors;

test('the checked-in taxonomy is valid and covers every category', () => {
  assert.ok(equipment.length >= MIN_ITEMS, `only ${equipment.length} items`);
  for (const category of CATEGORIES) {
    assert.ok(equipment.some((e) => e.category === category), `no items in ${category}`);
  }
});

test('the ids the PRD names exist', () => {
  for (const id of ['hack_squat', 'dumbbells', 'deadlift_platform', 'sled', 'belt_squat']) {
    assert.ok(getEquipment(id), `missing ${id}`);
  }
});

test('a well-formed fixture passes', () => {
  assert.deepEqual(check([item('a', ['alpha']), item('b', ['beta'])]), []);
});

test('fails on duplicate ids', () => {
  const errors = check([item('leg_press'), item('leg_press')]);
  assert.ok(errors.some((e) => e.includes('duplicate id "leg_press"')), errors.join('; '));
});

test('fails on an alias used by two items', () => {
  const errors = check([item('a', ['rower']), item('b', ['rower'])]);
  assert.ok(errors.some((e) => e.includes('duplicate alias "rower"')), errors.join('; '));
});

test('treats aliases that differ only in case or punctuation as duplicates', () => {
  const errors = check([item('a', ['T-Bar Row']), item('b', ['t bar row'])]);
  assert.ok(errors.some((e) => e.includes('duplicate alias')), errors.join('; '));
});

test('fails on an alias repeated within one item', () => {
  const errors = check([item('a', ['erg', 'erg'])]);
  assert.ok(errors.some((e) => e.includes('duplicate alias "erg" within "a"')), errors.join('; '));
});

test("fails on an alias that is another item's id or name", () => {
  assert.ok(check([item('sled'), item('b', ['sled'])]).some((e) => e.includes('ambiguous term')));
  assert.ok(check([item('a'), item('b', ['item a'])]).some((e) => e.includes('ambiguous term')));
});

test('fails on a bad category, a bad muscle group and a malformed attribute', () => {
  assert.ok(check([item('a', [], { category: 'toys' })]).some((e) => e.includes('unknown category')));
  assert.ok(check([item('a', [], { muscle_groups: ['brain'] })]).some((e) => e.includes('muscle_groups')));
  assert.ok(
    check([item('a', [], { attributes: [{ key: 'type', kind: 'enum' }] })]).some((e) => e.includes('options')),
  );
});

test('fails below the minimum item count and on an empty category', () => {
  const errors = validateTaxonomy([item('a')]).errors;
  assert.ok(errors.some((e) => e.includes(`at least ${MIN_ITEMS}`)));
  assert.ok(errors.some((e) => e.includes('category "cardio" has no items')));
});

test('resolveEquipment maps ids, names and aliases to one item', () => {
  assert.equal(resolveEquipment('Hack Squat')?.id, 'hack_squat');
  assert.equal(resolveEquipment('prowler')?.id, 'sled');
  assert.equal(resolveEquipment('hex-bar')?.id, 'trap_bar');
  assert.equal(resolveEquipment('Olympic lifting platform')?.id, 'weightlifting_platform');
  assert.equal(resolveEquipment('teleporter'), undefined);
});

test('checkAttributes accepts valid values and rejects the rest', () => {
  assert.deepEqual(checkAttributes('dumbbells', { range_kg: { min: 2.5, max: 50 } }), []);
  assert.deepEqual(checkAttributes('weight_plates', { type: 'bumper' }), []);
  assert.deepEqual(checkAttributes('hack_squat', {}), []);
  assert.equal(checkAttributes('weight_plates', { type: 'wooden' }).length, 1);
  assert.equal(checkAttributes('dumbbells', { range_kg: { min: 50, max: 10 } }).length, 1);
  assert.equal(checkAttributes('treadmill', { speed: 'fast' }).length, 1);
  assert.equal(checkAttributes('teleporter', {}).length, 1);
});
