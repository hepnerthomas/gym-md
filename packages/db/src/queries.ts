import { asc, count, eq } from 'drizzle-orm';
import type { Db } from './client.ts';
import { gymEquipment, gyms } from './schema.ts';

/** One row per gym for the directory, freshest first and then by name. */
export function listGymSummaries(db: Db) {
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
    .orderBy(asc(gyms.freshness), asc(gyms.name));
}

export type GymSummary = Awaited<ReturnType<typeof listGymSummaries>>[number];
