/**
 * GymMD data model. Field names follow the "Data model" section of
 * the project's original plan. Additions beyond the fields that section lists are marked
 * "Addition" below; each stores behaviour the product needs.
 *
 * `equipment_id` columns hold ids from packages/taxonomy/equipment.json. The
 * taxonomy is a checked-in file, not a table, so there is no foreign key.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Attributes } from '@gymmd/taxonomy';

// ── Enumerations ────────────────────────────────────────────────────────────

/** `fresh` under 90 days since last verified, `aging` 90 to 180, `stale` over 180. */
export const FRESHNESS = ['fresh', 'aging', 'stale'] as const;
/** Lowest to highest. Merge precedence is owner over member over bootstrap. */
export const VERIFICATION = ['unverified', 'member_verified', 'owner_verified'] as const;
/** Addition: `failed` is the error state a contributor can retry from without re-uploading. */
export const SUBMISSION_STATUS = ['processing', 'draft', 'confirmed', 'discarded', 'failed'] as const;
export const SUBMISSION_SOURCE = ['maps_bootstrap', 'member', 'owner'] as const;
/** Addition: `user_removed` records "this is gone", which deletes the item on merge. */
export const SUBMISSION_ITEM_SOURCE = ['model', 'user_added', 'user_edited', 'user_removed'] as const;
export const ASSET_KIND = ['photo', 'frame'] as const;
/** The PRD names the column but not its values; these are an assumption. */
export const CLAIM_STATUS = ['pending', 'verified', 'rejected'] as const;

export const freshnessEnum = pgEnum('freshness', FRESHNESS);
export const verificationEnum = pgEnum('verification', VERIFICATION);
export const submissionStatusEnum = pgEnum('submission_status', SUBMISSION_STATUS);
export const submissionSourceEnum = pgEnum('submission_source', SUBMISSION_SOURCE);
export const submissionItemSourceEnum = pgEnum('submission_item_source', SUBMISSION_ITEM_SOURCE);
export const assetKindEnum = pgEnum('asset_kind', ASSET_KIND);
export const claimStatusEnum = pgEnum('claim_status', CLAIM_STATUS);

export type Freshness = (typeof FRESHNESS)[number];
export type Verification = (typeof VERIFICATION)[number];
export type SubmissionStatus = (typeof SUBMISSION_STATUS)[number];
export type SubmissionSource = (typeof SUBMISSION_SOURCE)[number];
export type SubmissionItemSource = (typeof SUBMISSION_ITEM_SOURCE)[number];
export type AssetKind = (typeof ASSET_KIND)[number];
export type ClaimStatus = (typeof CLAIM_STATUS)[number];

// ── JSON column shapes ──────────────────────────────────────────────────────

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];

/** One opening period in the gym's local time, 24-hour "HH:MM". All day is 00:00 to 24:00. */
export interface OpenPeriod {
  open: string;
  close: string;
}

/**
 * Shape of `hours_json`. A missing day means unknown; an empty list means
 * closed that day.
 */
export type HoursJson = Partial<Record<Day, OpenPeriod[]>>;

// ── Column helpers ──────────────────────────────────────────────────────────

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

// ── Tables ──────────────────────────────────────────────────────────────────

/** One row per real-world gym. */
export const gyms = pgTable(
  'gyms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** `city-name` in kebab-case, for example `bangalore-ironworks-barbell-club`. */
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    address: text('address').notNull(),
    /** Null when the gym's Maps link carried no coordinates and nothing has geocoded it yet. */
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    /** Google place id. Null for gyms added with a manual address. */
    placeId: text('place_id'),
    /** Addition: the Google Maps link a contributor pasted; identifies the gym for people. */
    mapsUrl: text('maps_url'),
    city: text('city').notNull(),
    hoursJson: jsonb('hours_json').$type<HoursJson>(),
    /** Addition: free text from the newest submission that gave one; shown in gym.md. */
    peakTimes: text('peak_times'),
    freshness: freshnessEnum('freshness').notNull().default('fresh'),
    verification: verificationEnum('verification').notNull().default('unverified'),
    /** Denormalised search text, rebuilt by the nightly job. */
    searchDoc: tsvector('search_doc'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('gyms_slug_key').on(t.slug),
    uniqueIndex('gyms_place_id_key').on(t.placeId),
    index('gyms_city_idx').on(t.city),
    index('gyms_search_doc_idx').using('gin', t.searchDoc),
    // PostGIS radius search over lat and lng without a separate geography column.
    index('gyms_location_idx').using(
      'gist',
      sql`(ST_SetSRID(ST_MakePoint(${t.lng}, ${t.lat}), 4326)::geography)`,
    ),
    check('gyms_lat_range', sql`${t.lat} between -90 and 90`),
    check('gyms_lng_range', sql`${t.lng} between -180 and 180`),
  ],
);

/** The merged, published inventory: one row per equipment item per gym. */
export const gymEquipment = pgTable(
  'gym_equipment',
  {
    gymId: uuid('gym_id')
      .notNull()
      .references(() => gyms.id, { onDelete: 'cascade' }),
    equipmentId: text('equipment_id').notNull(),
    count: integer('count').notNull().default(1),
    /** Addition: true when the count is a placeholder, as for bootstrap items. */
    countUnknown: boolean('count_unknown').notNull().default(false),
    attributesJson: jsonb('attributes_json').$type<Attributes>().notNull().default({}),
    confidence: real('confidence').notNull(),
    disputed: boolean('disputed').notNull().default(false),
    /** `confirmed_at` of the newest confirmed submission that included this item. */
    lastVerified: timestamptz('last_verified').notNull(),
    /** Up to 3 asset ids, highest-confidence frames first. Empty for bootstrap items. */
    evidenceAssetIds: uuid('evidence_asset_ids').array().notNull().default(sql`'{}'::uuid[]`),
    verification: verificationEnum('verification').notNull().default('unverified'),
  },
  (t) => [
    primaryKey({ name: 'gym_equipment_pkey', columns: [t.gymId, t.equipmentId] }),
    index('gym_equipment_equipment_id_idx').on(t.equipmentId),
    check('gym_equipment_count_min', sql`${t.count} >= 1`),
    check('gym_equipment_confidence_range', sql`${t.confidence} between 0 and 1`),
  ],
);

/** One per upload session, and one per gym per bootstrap run. */
export const submissions = pgTable(
  'submissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gymId: uuid('gym_id')
      .notNull()
      .references(() => gyms.id, { onDelete: 'cascade' }),
    /** Optional. Null for bootstrap submissions and anonymous members. */
    contributorEmail: text('contributor_email'),
    status: submissionStatusEnum('status').notNull().default('processing'),
    source: submissionSourceEnum('source').notNull().default('member'),
    notes: text('notes'),
    hoursJson: jsonb('hours_json').$type<HoursJson>(),
    /** Addition: optional free text from the confirm form. */
    peakTimes: text('peak_times'),
    /** Addition: extraction progress, shown as "34 of 80 frames". */
    framesTotal: integer('frames_total').notNull().default(0),
    framesDone: integer('frames_done').notNull().default(0),
    /** Addition: why extraction failed; set together with status `failed`. */
    error: text('error'),
    /** Addition: things the model saw that are not in the taxonomy, offered as suggestions. */
    unknownItems: text('unknown_items').array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    confirmedAt: timestamptz('confirmed_at'),
  },
  (t) => [
    index('submissions_gym_id_status_idx').on(t.gymId, t.status),
    index('submissions_status_idx').on(t.status),
  ],
);

/** The draft inventory, and then the confirmed version after the contributor's edits. */
export const submissionItems = pgTable(
  'submission_items',
  {
    submissionId: uuid('submission_id')
      .notNull()
      .references(() => submissions.id, { onDelete: 'cascade' }),
    equipmentId: text('equipment_id').notNull(),
    count: integer('count').notNull().default(1),
    /** Addition: true when the count is a placeholder, as for bootstrap items. */
    countUnknown: boolean('count_unknown').notNull().default(false),
    attributesJson: jsonb('attributes_json').$type<Attributes>().notNull().default({}),
    confidence: real('confidence').notNull(),
    source: submissionItemSourceEnum('source').notNull().default('model'),
    evidenceAssetIds: uuid('evidence_asset_ids').array().notNull().default(sql`'{}'::uuid[]`),
  },
  (t) => [
    primaryKey({ name: 'submission_items_pkey', columns: [t.submissionId, t.equipmentId] }),
    check('submission_items_count_min', sql`${t.count} >= 1`),
    check('submission_items_confidence_range', sql`${t.confidence} between 0 and 1`),
  ],
);

/**
 * Uploaded photos and sampled video frames. Originals live in object storage
 * under `storage_key`. Bootstrap submissions have no assets: photo bytes from
 * Google Places are never stored.
 */
export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    submissionId: uuid('submission_id')
      .notNull()
      .references(() => submissions.id, { onDelete: 'cascade' }),
    kind: assetKindEnum('kind').notNull(),
    storageKey: text('storage_key').notNull(),
    /** Perceptual hash as hex, used to drop near-duplicate frames. */
    phash: text('phash'),
    /** Position in the sequence sent to the model; matches `frame_index` in extraction output. */
    frameIndex: integer('frame_index'),
    width: integer('width'),
    height: integer('height'),
    /** Addition: true when the frame's batch returned invalid output twice. */
    extractionFailed: boolean('extraction_failed').notNull().default(false),
  },
  (t) => [
    uniqueIndex('assets_storage_key_key').on(t.storageKey),
    index('assets_submission_id_frame_index_idx').on(t.submissionId, t.frameIndex),
  ],
);

/** One row per extraction attempt, for cost tracking and prompt iteration. */
export const extractionRuns = pgTable(
  'extraction_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Null for a photo read that pre-ticked a form and was never tied to a submission. */
    submissionId: uuid('submission_id').references(() => submissions.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    framesSent: integer('frames_sent').notNull().default(0),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4, mode: 'number' }).notNull().default(0),
    startedAt: timestamptz('started_at').notNull().defaultNow(),
    finishedAt: timestamptz('finished_at'),
    /** Addition: `bootstrap` for a bulk import run, which does not count against the form's daily cap. Null for the form. */
    origin: text('origin'),
  },
  (t) => [
    index('extraction_runs_submission_id_idx').on(t.submissionId),
    index('extraction_runs_started_at_idx').on(t.startedAt),
  ],
);

/** "Claim this gym" requests. v0 stores the request and sends nothing. */
export const claims = pgTable(
  'claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gymId: uuid('gym_id')
      .notNull()
      .references(() => gyms.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    token: text('token').notNull(),
    status: claimStatusEnum('status').notNull().default('pending'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('claims_token_key').on(t.token), index('claims_gym_id_idx').on(t.gymId)],
);

/**
 * Addition: how many times a metered outside service was called on a day, so a
 * daily cap holds across servers. One row per counter per day.
 */
export const dailyCounters = pgTable(
  'daily_counters',
  {
    name: text('name').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.name, t.day] })],
);

export const BOOTSTRAP_STATUS = ['pending', 'working', 'published', 'exists', 'too_little', 'failed'] as const;
export type BootstrapStatus = (typeof BOOTSTRAP_STATUS)[number];

/**
 * Addition: gyms found for a city and waiting to be read and listed by the
 * bulk import. One row per Google place; `payload` is what the search said
 * about it, kept only until the row has been worked.
 */
export const bootstrapQueue = pgTable(
  'bootstrap_queue',
  {
    placeId: text('place_id').primaryKey(),
    /** The city the import was asked for, as typed: the batch this row belongs to. */
    city: text('city').notNull(),
    /** Position in the city's list, most prominent first. */
    rank: integer('rank').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').$type<BootstrapStatus>().notNull().default('pending'),
    /** The gym's slug once published, or the slug of the gym that was already there. */
    slug: text('slug'),
    /** Items listed, for a published row. */
    items: integer('items'),
    note: text('note'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('bootstrap_queue_city_status_idx').on(t.city, t.status, t.rank)],
);

// ── Row types ───────────────────────────────────────────────────────────────

export type Gym = typeof gyms.$inferSelect;
export type NewGym = typeof gyms.$inferInsert;
export type GymEquipment = typeof gymEquipment.$inferSelect;
export type NewGymEquipment = typeof gymEquipment.$inferInsert;
export type Submission = typeof submissions.$inferSelect;
export type NewSubmission = typeof submissions.$inferInsert;
export type SubmissionItem = typeof submissionItems.$inferSelect;
export type NewSubmissionItem = typeof submissionItems.$inferInsert;
export type Asset = typeof assets.$inferSelect;
export type NewAsset = typeof assets.$inferInsert;
export type ExtractionRun = typeof extractionRuns.$inferSelect;
export type NewExtractionRun = typeof extractionRuns.$inferInsert;
export type Claim = typeof claims.$inferSelect;
export type NewClaim = typeof claims.$inferInsert;
