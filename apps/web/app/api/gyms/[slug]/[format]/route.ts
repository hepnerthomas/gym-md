import { getDb, getGymRecord, gymJson, renderGymMarkdown } from '@gymmd/db';
import { requestOrigin } from '@/lib/site';

/** Serves /gyms/:slug.md and /gyms/:slug.json (rewritten here by next.config.ts). */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; format: string }> }) {
  const { slug, format } = await params;
  if (format !== 'md' && format !== 'json') return new Response('Not found', { status: 404 });

  const record = await getGymRecord(getDb(), slug);
  if (!record) return new Response('No gym with that slug.', { status: 404 });

  const options = { siteUrl: await requestOrigin() };
  if (format === 'json') return Response.json(gymJson(record, options));
  return new Response(renderGymMarkdown(record, options), {
    headers: { 'content-type': 'text/markdown; charset=utf-8' },
  });
}
