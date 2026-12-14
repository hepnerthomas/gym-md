import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { assets, claims, extractionRuns, gymEquipment, gyms, submissionItems, submissions } from './schema.ts';

/**
 * The fields the original plan lists for each table ("Tables (Postgres)"), plus
 * `verification` and `source` from its "Verification levels" paragraph. The
 * last line of each list holds the approved additions (see schema.ts).
 */
const PRD_TABLES: [name: string, table: PgTable, columns: string[]][] = [
  [
    'gyms',
    gyms,
    [
      'id', 'slug', 'name', 'address', 'lat', 'lng', 'place_id', 'city', 'hours_json',
      'freshness', 'search_doc', 'created_at', 'verification',
      'peak_times', 'maps_url',
    ],
  ],
  [
    'gym_equipment',
    gymEquipment,
    [
      'gym_id', 'equipment_id', 'count', 'attributes_json', 'confidence', 'disputed',
      'last_verified', 'evidence_asset_ids', 'verification',
      'count_unknown',
    ],
  ],
  [
    'submissions',
    submissions,
    [
      'id', 'gym_id', 'contributor_email', 'status', 'notes', 'hours_json', 'created_at',
      'confirmed_at', 'source',
      'peak_times', 'frames_total', 'frames_done', 'error', 'unknown_items',
    ],
  ],
  [
    'submission_items',
    submissionItems,
    [
      'submission_id', 'equipment_id', 'count', 'attributes_json', 'confidence', 'source',
      'evidence_asset_ids',
      'count_unknown',
    ],
  ],
  [
    'assets',
    assets,
    [
      'id', 'submission_id', 'kind', 'storage_key', 'phash', 'frame_index', 'width', 'height',
      'extraction_failed',
    ],
  ],
  [
    'extraction_runs',
    extractionRuns,
    [
      'id', 'submission_id', 'model', 'prompt_version', 'frames_sent', 'tokens_in', 'tokens_out',
      'cost_usd', 'started_at', 'finished_at',
      // Addition for the bulk import: which runs were its own.
      'origin',
    ],
  ],
  ['claims', claims, ['id', 'gym_id', 'email', 'token', 'status', 'created_at']],
];

for (const [name, table, expected] of PRD_TABLES) {
  test(`${name} has the PRD's fields and the approved additions, nothing else`, () => {
    const config = getTableConfig(table);
    assert.equal(config.name, name);
    assert.deepEqual(config.columns.map((c) => c.name).sort(), [...expected].sort());
  });
}

test('enum columns carry the values the PRD names', () => {
  const values = (table: PgTable, column: string) =>
    getTableConfig(table).columns.find((c) => c.name === column)?.enumValues;
  assert.deepEqual(values(gyms, 'freshness'), ['fresh', 'aging', 'stale']);
  assert.deepEqual(values(gyms, 'verification'), ['unverified', 'member_verified', 'owner_verified']);
  assert.deepEqual(values(submissions, 'status'), ['processing', 'draft', 'confirmed', 'discarded', 'failed']);
  assert.deepEqual(values(submissions, 'source'), ['maps_bootstrap', 'member', 'owner']);
  assert.deepEqual(values(submissionItems, 'source'), ['model', 'user_added', 'user_edited', 'user_removed']);
  assert.deepEqual(values(assets, 'kind'), ['photo', 'frame']);
});

test('search_doc is a tsvector and contributor_email is nullable', () => {
  const column = (table: PgTable, name: string) =>
    getTableConfig(table).columns.find((c) => c.name === name);
  assert.equal(column(gyms, 'search_doc')?.getSQLType(), 'tsvector');
  assert.equal(column(submissions, 'contributor_email')?.notNull, false);
});
