/**
 * A member's checklist becomes a confirmed submission and is merged into the
 * gym record in one transaction, following the PRD's merge rules.
 */
import { and, count, eq, gt, inArray } from 'drizzle-orm';
import { checkInventory, type InventoryItemInput } from './inventory.ts';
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

const DAY_MS = 24 * 60 * 60 * 1000;
const rank = (level: Verification): number => VERIFICATION.indexOf(level);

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
  /** Optional: the Maps link already says where the gym is. */
  address?: string;
  mapsUrl: string;
  lat?: number | null;
  lng?: number | null;
  /** Google's place id, when the gym was matched on Google Maps. */
  placeId?: string | null;
  /**
   * Set when the list was read from photos or the gym's website and published
   * without a person checking it. The gym and its items are then "unverified",
   * each item keeps the reader's confidence, and the first person to update
   * the gym replaces them. `maps_bootstrap` means nothing came from the
   * contributor but the link; `member` means they supplied the photos.
   */
  unreviewed?: 'maps_bootstrap' | 'member';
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
  }
  if (problems.length > 0) return { ok: false, code: 'invalid', problems };

  const now = input.now ?? new Date();
  const unreviewed = input.mode === 'create' ? input.unreviewed : undefined;
  const level: Verification = unreviewed ? 'unverified' : 'member_verified';
  const sureness = (item: InventoryItemInput): number =>
    unreviewed ? Math.min(1, Math.max(0, item.confidence ?? 0.5)) : 1;

  return db.transaction(async (tx): Promise<SubmitResult> => {
    let gym: { id: string; slug: string; verification: Verification };
    let created = false;

    if (input.mode === 'create') {
      const slug = gymSlug(input.city.trim(), input.name.trim());
      const [existing] = await tx.select({ id: gyms.id }).from(gyms).where(eq(gyms.slug, slug)).limit(1);
      if (existing) return { ok: false, code: 'exists', slug };
      if (input.placeId) {
        const [samePlace] = await tx
          .select({ slug: gyms.slug })
          .from(gyms)
          .where(eq(gyms.placeId, input.placeId))
          .limit(1);
        if (samePlace) return { ok: false, code: 'exists', slug: samePlace.slug };
      }
      const [row] = await tx
        .insert(gyms)
        .values({
          slug,
          name: input.name.trim(),
          city: input.city.trim(),
          address: (input.address ?? '').trim(),
          mapsUrl: input.mapsUrl,
          placeId: input.placeId ?? null,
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
        source: unreviewed ?? 'member',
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
      const source: SubmissionItemSource = unreviewed ? 'model' : previous ? 'user_edited' : 'user_added';
      itemRows.push({
        submissionId: submission.id,
        equipmentId: item.equipmentId,
        count: item.count,
        attributesJson: item.attributes,
        confidence: sureness(item),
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
        countUnknown: unreviewed ? item.countUnknown === true : false,
        attributesJson: item.attributes,
        confidence: sureness(item),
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
