import { connection } from 'next/server';
import { DIRECTORY_AT, countGyms, getDb, listCities, listGymIndex, parseHas, type GymIndexEntry, type IndexOptions } from '@gymmd/db';
import { requestOrigin } from '@/lib/site';

/** The index of gyms for one request, with its filters read from the address. Shared by /gyms.md and /gyms.json. */
export async function gymIndex(request: Request): Promise<{ entries: GymIndexEntry[]; options: IndexOptions }> {
  await connection();
  const params = new URL(request.url).searchParams;
  const q = (params.get('q') ?? '').trim().slice(0, 80) || undefined;
  const city = (params.get('city') ?? '').trim().slice(0, 60) || undefined;
  const { has, unknown } = parseHas(params.get('has'));
  const filters = { q, city, has };
  const db = getDb();
  const totalGyms = await countGyms(db);
  // With nothing to narrow it, a large directory is answered with its cities: every gym at once is more than an assistant can read.
  if (!q && !city && has.length === 0 && totalGyms > DIRECTORY_AT) {
    return { entries: [], options: { siteUrl: await requestOrigin(), filters, totalGyms, unknownIds: unknown, cities: await listCities(db) } };
  }
  return { entries: await listGymIndex(db, filters), options: { siteUrl: await requestOrigin(), filters, totalGyms, unknownIds: unknown } };
}
