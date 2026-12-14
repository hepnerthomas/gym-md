import { and, count, eq, ne } from 'drizzle-orm';
import { CATEGORIES, equipment, getEquipment, type Attributes, type Category } from '@gymmd/taxonomy';
import type { Db } from './client.ts';
import { gymEquipment, gyms, submissions, type Gym, type Verification } from './schema.ts';

export interface GymRecordItem {
  equipmentId: string;
  name: string;
  category: Category;
  countable: boolean;
  count: number;
  countUnknown: boolean;
  attributes: Attributes;
  confidence: number;
  disputed: boolean;
  lastVerified: Date;
  verification: Verification;
}

/** One gym's full published record: the gym row plus its merged inventory. */
export interface GymRecord {
  gym: Gym;
  /** In category order, then taxonomy order. */
  equipment: GymRecordItem[];
  /** Newest `last_verified` across the inventory; null for an empty record. */
  lastVerified: Date | null;
  /** Confirmed submissions from people, not counting bootstrap runs. */
  contributors: number;
}

const taxonomyOrder = new Map(equipment.map((item, index) => [item.id, index]));

export async function getGymRecord(db: Db, slug: string): Promise<GymRecord | null> {
  const [gym] = await db.select().from(gyms).where(eq(gyms.slug, slug)).limit(1);
  if (!gym) return null;

  const rows = await db.select().from(gymEquipment).where(eq(gymEquipment.gymId, gym.id));
  const items: GymRecordItem[] = [];
  for (const row of rows) {
    const item = getEquipment(row.equipmentId);
    if (!item) continue; // an id retired from the taxonomy
    items.push({
      equipmentId: row.equipmentId,
      name: item.name,
      category: item.category,
      countable: item.countable,
      count: row.count,
      countUnknown: row.countUnknown,
      attributes: row.attributesJson,
      confidence: row.confidence,
      disputed: row.disputed,
      lastVerified: row.lastVerified,
      verification: row.verification,
    });
  }
  items.sort(
    (a, b) =>
      CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) ||
      (taxonomyOrder.get(a.equipmentId) ?? 0) - (taxonomyOrder.get(b.equipmentId) ?? 0),
  );

  const [people] = await db
    .select({ n: count() })
    .from(submissions)
    .where(
      and(
        eq(submissions.gymId, gym.id),
        eq(submissions.status, 'confirmed'),
        ne(submissions.source, 'maps_bootstrap'),
      ),
    );

  const lastVerified = items.reduce<Date | null>(
    (latest, item) => (latest === null || item.lastVerified > latest ? item.lastVerified : latest),
    null,
  );

  return { gym, equipment: items, lastVerified, contributors: people?.n ?? 0 };
}
