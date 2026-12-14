/** Small data rules shared by the seed, the merge and the nightly job. */
import type { Freshness } from './schema.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** `fresh` under 90 days since last verified, `aging` 90 to 180 days, `stale` over 180. */
export function freshnessFor(lastVerified: Date, now: Date = new Date()): Freshness {
  const days = (now.getTime() - lastVerified.getTime()) / DAY_MS;
  if (days < 90) return 'fresh';
  if (days <= 180) return 'aging';
  return 'stale';
}

function kebab(text: string): string {
  return text
    // Letters that have no accent to strip, so would otherwise vanish ("Đức Gym" must not become "uc-gym").
    .replace(/[đĐ]/g, 'd')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .replace(/ß/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Gym slugs are `city-name` in kebab-case. Uniqueness is the caller's job. */
export function gymSlug(city: string, name: string): string {
  return [kebab(city), kebab(name)].filter(Boolean).join('-');
}
