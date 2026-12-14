import { and, asc, count, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from './client.ts';
import { gymEquipment, gyms } from './schema.ts';

export interface GymFilters {
  /** Free text matched against name, address and city. */
  q?: string;
  city?: string;
  /** Taxonomy ids the gym must all have. */
  has?: string[];
}

const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (char) => `\\${char}`);

/** One row per gym for the directory, freshest first and then by name. */
export function listGymSummaries(db: Db, filters: GymFilters = {}, limit: number = 200) {
  const conditions: SQL[] = [];
  const q = filters.q?.trim();
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const match = or(ilike(gyms.name, pattern), ilike(gyms.address, pattern), ilike(gyms.city, pattern));
    if (match) conditions.push(match);
  }
  if (filters.city) conditions.push(sql`lower(${gyms.city}) = ${filters.city.toLowerCase()}`);
  const has = [...new Set(filters.has ?? [])];
  if (has.length > 0) {
    const withAll = db
      .select({ gymId: gymEquipment.gymId })
      .from(gymEquipment)
      .where(inArray(gymEquipment.equipmentId, has))
      .groupBy(gymEquipment.gymId)
      .having(sql`count(*) = ${has.length}`);
    conditions.push(inArray(gyms.id, withAll));
  }

  return db
    .select({
      slug: gyms.slug,
      name: gyms.name,
      address: gyms.address,
      city: gyms.city,
      freshness: gyms.freshness,
      verification: gyms.verification,
      itemCount: count(gymEquipment.equipmentId),
    })
    .from(gyms)
    .leftJoin(gymEquipment, eq(gymEquipment.gymId, gyms.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(gyms.id)
    .orderBy(asc(gyms.freshness), asc(gyms.name))
    .limit(limit);
}

export type GymSummary = Awaited<ReturnType<typeof listGymSummaries>>[number];

/** The newest gyms, for the landing page. */
export function listRecentGyms(db: Db, limit: number = 3) {
  return db
    .select({
      slug: gyms.slug,
      name: gyms.name,
      address: gyms.address,
      city: gyms.city,
      freshness: gyms.freshness,
      verification: gyms.verification,
      itemCount: count(gymEquipment.equipmentId),
    })
    .from(gyms)
    .leftJoin(gymEquipment, eq(gymEquipment.gymId, gyms.id))
    .groupBy(gyms.id)
    .orderBy(desc(gyms.createdAt))
    .limit(limit);
}

export async function countGyms(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(gyms);
  return row?.n ?? 0;
}

/** Cities with at least one gym, most gyms first. */
export function listCities(db: Db) {
  return db
    .select({ city: gyms.city, gyms: count() })
    .from(gyms)
    .groupBy(gyms.city)
    .orderBy(desc(count()), asc(gyms.city));
}

/** Slugs for the sitemap and the GYM.md export. */
export function listGymSlugs(db: Db) {
  return db.select({ slug: gyms.slug }).from(gyms).orderBy(asc(gyms.slug));
}

/** What is needed to find a gym on Google Maps; null when there is no such gym. */
export async function getGymPlace(db: Db, slug: string) {
  const [row] = await db
    .select({
      name: gyms.name,
      city: gyms.city,
      address: gyms.address,
      lat: gyms.lat,
      lng: gyms.lng,
      placeId: gyms.placeId,
      mapsUrl: gyms.mapsUrl,
    })
    .from(gyms)
    .where(eq(gyms.slug, slug))
    .limit(1);
  return row ?? null;
}

/** The slug of the gym already listed for a Google place, if there is one. */
export async function findGymSlugByPlaceId(db: Db, placeId: string): Promise<string | null> {
  const [row] = await db.select({ slug: gyms.slug }).from(gyms).where(eq(gyms.placeId, placeId)).limit(1);
  return row?.slug ?? null;
}
