import { equipment } from '@gymmd/taxonomy';

export function GET() {
  return Response.json(equipment, { headers: { 'cache-control': 'public, max-age=3600' } });
}
