import type { Freshness, Verification } from '@gymmd/db';

/** The public origin, without a trailing slash. Set SITE_URL in production. */
export function siteUrl(): string {
  return (process.env.SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

/**
 * The address this request came in on, for links an AI assistant will follow.
 * The site answers on more than one address (its own domain, and the host's),
 * and an assistant handed one of them must be sent to pages on that same one.
 */
export async function requestOrigin(): Promise<string> {
  const { headers } = await import('next/headers');
  const incoming = await headers();
  const host = incoming.get('x-forwarded-host') ?? incoming.get('host');
  if (!host || !/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return siteUrl();
  const local = host.startsWith('localhost') || host.startsWith('127.');
  return `${incoming.get('x-forwarded-proto') ?? (local ? 'http' : 'https')}://${host}`;
}

export const VERIFICATION_LABELS: Record<Verification, string> = {
  owner_verified: 'Owner verified',
  member_verified: 'Member verified',
  unverified: 'Partial list, not yet checked',
};

export const FRESHNESS_LABELS: Record<Freshness, string> = {
  fresh: 'Updated recently',
  aging: 'Updated 3+ months ago',
  stale: 'Updated 6+ months ago',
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
