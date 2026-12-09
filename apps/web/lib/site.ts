import type { Freshness, Verification } from '@gymmd/db';

/** The public origin, without a trailing slash. Set SITE_URL in production. */
export function siteUrl(): string {
  return (process.env.SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

export const VERIFICATION_LABELS: Record<Verification, string> = {
  owner_verified: 'Owner verified',
  member_verified: 'Member verified',
  unverified: 'From public photos, unverified',
};

export const FRESHNESS_LABELS: Record<Freshness, string> = {
  fresh: 'Checked recently',
  aging: 'Checked 3+ months ago',
  stale: 'Checked 6+ months ago',
};

/** Equipment people most often choose a gym by, offered as filters in the directory. */
export const FILTER_EQUIPMENT = [
  'squat_rack',
  'deadlift_platform',
  'bench_press_station',
  'smith_machine',
  'leg_press',
  'hack_squat',
  'cable_crossover',
  'lat_pulldown',
  'sled',
  'kettlebells',
  'rowing_machine',
  'sauna',
] as const;

export function formatDate(date: Date): string {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
