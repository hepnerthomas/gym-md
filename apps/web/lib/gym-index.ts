import { connection } from 'next/server';
import { countGyms, getDb, listGymIndex, parseHas, type GymIndexEntry, type IndexOptions } from '@gymmd/db';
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
  const [entries, totalGyms] = await Promise.all([listGymIndex(db, filters), countGyms(db)]);
  return { entries, options: { siteUrl: await requestOrigin(), filters, totalGyms, unknownIds: unknown } };
}
