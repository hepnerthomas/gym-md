import { gymIndex } from '@/lib/gym-index';
import { gymIndexJson } from '@gymmd/db';

/** Every gym and what it has, as JSON. Takes the same filters as /gyms.md. */
export async function GET(request: Request) {
  const { entries, options } = await gymIndex(request);
  return Response.json(gymIndexJson(entries, options), { headers: { 'cache-control': 'public, max-age=120' } });
}
