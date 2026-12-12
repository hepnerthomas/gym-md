import { renderTaxonomyMarkdown } from '@gymmd/db';
import { requestOrigin } from '@/lib/site';

/** The equipment vocabulary as markdown. */
export async function GET() {
  return new Response(renderTaxonomyMarkdown(await requestOrigin()), {
    headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
}
