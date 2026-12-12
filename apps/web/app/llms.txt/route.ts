import { connection } from 'next/server';
import { countGyms, getDb, listCities, renderLlmsTxt } from '@gymmd/db';
import { requestOrigin } from '@/lib/site';

/** The guide an AI assistant reads first: what the site is and which addresses to fetch. */
export async function GET() {
  await connection();
  const db = getDb();
  const [totalGyms, cities] = await Promise.all([countGyms(db), listCities(db)]);
  return new Response(renderLlmsTxt({ siteUrl: await requestOrigin(), totalGyms, cities }), {
    headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=300' },
  });
}
