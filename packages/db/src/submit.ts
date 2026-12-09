/**
 * A member's checklist becomes a confirmed submission and is merged into the
 * gym record in one transaction, following the PRD's merge rules.
 */
import { and, count, eq, gt, inArray } from 'drizzle-orm';
import { checkAttributes, getEquipment, type Attributes } from '@gymmd/taxonomy';
import type { Db } from './client.ts';
import { gymSlug } from './rules.ts';
import {
  VERIFICATION,
  gymEquipment,
  gyms,
  submissionItems,
  submissions,
  type SubmissionItemSource,
  type Verification,
} from './schema.ts';

export const MIN_ITEMS_PER_SUBMISSION = 3;
export const MAX_COUNT = 200;

const DAY_MS = 24 * 60 * 60 * 1000;
const rank = (level: Verification): number => VERIFICATION.indexOf(level);

export interface InventoryItemInput {
  equipmentId: string;
  count: number;
  attributes: Attributes;
}

interface SharedInput {
  items: InventoryItemInput[];
  peakTimes?: string | null;
  notes?: string | null;
  contributorEmail?: string | null;
  /** Injected by tests; defaults to the current time. */
  now?: Date;
}

export interface CreateGymInput extends SharedInput {
  mode: 'create';
  name: string;
  city: string;
  address: string;
  mapsUrl: string;
  lat?: number | null;
  lng?: number | null;
}

/**
 * Update mode means the contributor started from the gym's current record, so
 * an item they left out is an explicit "this is gone" and is removed.
 */
export interface UpdateGymInput extends SharedInput {
  mode: 'update';
  slug: string;
}

export type SubmitResult =
  | { ok: true; slug: string; created: boolean }
  | { ok: false; code: 'invalid'; problems: string[] }
  | { ok: false; code: 'exists'; slug: string }
  | { ok: false; code: 'not_found' };

/** Checks a checklist against the taxonomy. Empty means valid. */
export function checkInventory(items: InventoryItemInput[]): string[] {
  const problems: string[] = [];
  if (items.length < MIN_ITEMS_PER_SUBMISSION) {
    problems.push(`Tick at least ${MIN_ITEMS_PER_SUBMISSION} pieces of equipment.`);
  }
  const seen = new Set<string>();
  for (const item of items) {
    const equipment = getEquipment(item.equipmentId);
    if (!equipment) {
      problems.push(`Unknown equipment "${item.equipmentId}".`);
      continue;
    }
    if (seen.has(item.equipmentId)) problems.push(`${equipment.name} is listed twice.`);
    seen.add(item.equipmentId);
    if (!Number.isInteger(item.count) || item.count < 1 || item.count > MAX_COUNT) {
      problems.push(`${equipment.name}: the count must be between 1 and ${MAX_COUNT}.`);
    } else if (!equipment.countable && item.count !== 1) {
      problems.push(`${equipment.name} does not take a count.`);
    }
    problems.push(...checkAttributes(item.equipmentId, item.attributes));
  }
  return problems;
}

/** Confirmed and in-flight submissions since a point in time, for the flood cap. */
export async function countSubmissionsSince(db: Db, since: Date): Promise<number> {
  const [row] = await db.select({ n: count() }).from(submissions).where(gt(submissions.createdAt, since));
  return row?.n ?? 0;
}

export async function submitMemberInventory(
  db: Db,
  input: CreateGymInput | UpdateGymInput,
): Promise<SubmitResult> {
  const problems = checkInventory(input.items);
  if (input.mode === 'create') {
    if (input.name.trim().length < 2) problems.push('Enter the gym name.');
    if (input.city.trim().length < 2) problems.push('Enter the city.');
    if (input.address.trim().length < 3) problems.push('Enter the area or address.');
  }
  if (problems.length > 0) return { ok: false, code: 'invalid', problems };

  const now = input.now ?? new Date();
  const level: Verification = 'member_verified';

  return db.transaction(async (tx): Promise<SubmitResult> => {
    let gym: { id: string; slug: string; verification: Verification };
    let created = false;

    if (input.mode === 'create') {
      const slug = gymSlug(input.city.trim(), input.name.trim());
      const [existing] = await tx.select({ id: gyms.id }).from(gyms).where(eq(gyms.slug, slug)).limit(1);
      if (existing) return { ok: false, code: 'exists', slug };
      const [row] = await tx
        .insert(gyms)
        .values({
          slug,
          name: input.name.trim(),
          city: input.city.trim(),
          address: input.address.trim(),
          mapsUrl: input.mapsUrl,
          lat: input.lat ?? null,
          lng: input.lng ?? null,
          verification: level,
          freshness: 'fresh',
          createdAt: now,
        })
        .returning({ id: gyms.id, slug: gyms.slug, verification: gyms.verification });
      if (!row) throw new Error('gym insert returned no row');
      gym = row;
      created = true;
    } else {
      const [row] = await tx
        .select({ id: gyms.id, slug: gyms.slug, verification: gyms.verification })
        .from(gyms)
        .where(eq(gyms.slug, input.slug))
        .limit(1);
      if (!row) return { ok: false, code: 'not_found' };
      gym = row;
    }

    const [submission] = await tx
      .insert(submissions)
      .values({
        gymId: gym.id,
        contributorEmail: input.contributorEmail?.trim() || null,
        status: 'confirmed',
        source: 'member',
        notes: input.notes?.trim() || null,
        peakTimes: input.peakTimes?.trim() || null,
        createdAt: now,
        confirmedAt: now,
      })
      .returning({ id: submissions.id });
    if (!submission) throw new Error('submission insert returned no row');

    const current = await tx.select().from(gymEquipment).where(eq(gymEquipment.gymId, gym.id));
    const currentById = new Map(current.map((row) => [row.equipmentId, row]));
    const submittedIds = new Set(input.items.map((item) => item.equipmentId));

    const itemRows: (typeof submissionItems.$inferInsert)[] = [];

    for (const item of input.items) {
      const previous = currentById.get(item.equipmentId);
      const source: SubmissionItemSource = previous ? 'user_edited' : 'user_added';
      itemRows.push({
        submissionId: submission.id,
        equipmentId: item.equipmentId,
        count: item.count,
        attributesJson: item.attributes,
        confidence: 1,
        source,
      });

      // A higher verification level outranks this submission: leave the item alone.
      if (previous && rank(previous.verification) > rank(level)) continue;

      // Disputed: a recent, human-entered count that differs by more than 1.
      const disputed =
        previous !== undefined &&
        !previous.countUnknown &&
        previous.verification !== 'unverified' &&
        now.getTime() - previous.lastVerified.getTime() < 30 * DAY_MS &&
        Math.abs(previous.count - item.count) > 1;

      const values = {
        count: item.count,
        countUnknown: false,
        attributesJson: item.attributes,
        confidence: 1,
        disputed,
        lastVerified: now,
        verification: level,
      };
      await tx
        .insert(gymEquipment)
        .values({ gymId: gym.id, equipmentId: item.equipmentId, ...values })
        .onConflictDoUpdate({ target: [gymEquipment.gymId, gymEquipment.equipmentId], set: values });
    }

    if (input.mode === 'update') {
      const removed = current.filter(
        (row) => !submittedIds.has(row.equipmentId) && rank(row.verification) <= rank(level),
      );
      for (const row of removed) {
        itemRows.push({
          submissionId: submission.id,
          equipmentId: row.equipmentId,
          count: row.count,
          attributesJson: row.attributesJson,
          confidence: 1,
          source: 'user_removed',
        });
      }
      if (removed.length > 0) {
        await tx.delete(gymEquipment).where(
          and(
            eq(gymEquipment.gymId, gym.id),
            inArray(
              gymEquipment.equipmentId,
              removed.map((row) => row.equipmentId),
            ),
          ),
        );
        console.log(`[merge] ${gym.slug}: removed ${removed.map((row) => row.equipmentId).join(', ')}`);
      }
    }

    await tx.insert(submissionItems).values(itemRows);

    const peakTimes = input.peakTimes?.trim();
    await tx
      .update(gyms)
      .set({
        freshness: 'fresh',
        verification: rank(gym.verification) > rank(level) ? gym.verification : level,
        ...(peakTimes ? { peakTimes } : {}),
      })
      .where(eq(gyms.id, gym.id));

    return { ok: true, slug: gym.slug, created };
  });
}
