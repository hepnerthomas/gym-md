import { gymIndex } from '@/lib/gym-index';
import { renderGymIndexMarkdown } from '@gymmd/db';

/** Every gym and what it has, as markdown. Takes ?city=, ?has=<id>,<id> and ?q=. */
export async function GET(request: Request) {
  const { entries, options } = await gymIndex(request);
  return new Response(renderGymIndexMarkdown(entries, options), {
    headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=120' },
  });
}
