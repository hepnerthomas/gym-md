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
    // The same directory as plain text, for AI assistants.
    { url: `${base}/llms.txt`, changeFrequency: 'daily' },
    { url: `${base}/gyms.md`, changeFrequency: 'daily' },
    { url: `${base}/taxonomy.md`, changeFrequency: 'monthly' },
    ...gyms.flatMap((gym) => [
      { url: `${base}/gyms/${gym.slug}`, changeFrequency: 'weekly' as const },
      { url: `${base}/gyms/${gym.slug}.md`, changeFrequency: 'weekly' as const },
    ]),
  ];
}
