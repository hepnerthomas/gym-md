import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { getDb, listGymSlugs } from '@gymmd/db';
import { siteUrl } from '@/lib/site';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const base = siteUrl();
  const gyms = await listGymSlugs(getDb());
  return [
    { url: base, changeFrequency: 'weekly' },
    { url: `${base}/gyms`, changeFrequency: 'daily' },
    { url: `${base}/add`, changeFrequency: 'monthly' },
    ...gyms.map((gym) => ({ url: `${base}/gyms/${gym.slug}`, changeFrequency: 'weekly' as const })),
  ];
}
