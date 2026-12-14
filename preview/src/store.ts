// The preview's data: the three sample gyms plus whatever this browser has added.
import { CATEGORIES, equipment, getEquipment } from '@gymmd/taxonomy';
import { checkInventory, type InventoryItemInput } from '@repo/packages/db/src/inventory.ts';
import type { GymRecord, GymRecordItem } from '@repo/packages/db/src/record.ts';
import { freshnessFor, gymSlug } from '@repo/packages/db/src/rules.ts';
import { seedGyms } from '@repo/packages/db/src/seed-data.ts';

const KEY = 'gymmd-preview-v1';
const DAY_MS = 24 * 60 * 60 * 1000;
const RANK = { unverified: 0, member_verified: 1, owner_verified: 2 } as const;
const order = new Map(equipment.map((item, index) => [item.id, index]));

function toItem(input: InventoryItemInput, at: Date, extra: Partial<GymRecordItem> = {}): GymRecordItem {
  const item = getEquipment(input.equipmentId)!;
  return {
    equipmentId: item.id,
    name: item.name,
    category: item.category,
    countable: item.countable,
    count: input.count,
    countUnknown: false,
    attributes: input.attributes,
    confidence: 1,
    disputed: false,
    lastVerified: at,
    verification: 'member_verified',
    ...extra,
  };
}

function sorted(items: GymRecordItem[]): GymRecordItem[] {
  return [...items].sort(
    (a, b) =>
      CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) ||
      (order.get(a.equipmentId) ?? 0) - (order.get(b.equipmentId) ?? 0),
  );
}

function finish(record: GymRecord): GymRecord {
  const equipmentList = sorted(record.equipment);
  const lastVerified = equipmentList.reduce<Date | null>(
    (latest, item) => (latest === null || item.lastVerified > latest ? item.lastVerified : latest),
    null,
  );
  return { ...record, equipment: equipmentList, lastVerified };
}

function seeds(): GymRecord[] {
  const now = new Date();
  return seedGyms.map((seed, index) => {
    const at = new Date(now.getTime() - seed.verifiedDaysAgo * DAY_MS);
    const bootstrap = seed.source === 'maps_bootstrap';
    return finish({
      gym: {
        id: `seed-${index}`,
        slug: gymSlug(seed.city, seed.name),
        name: seed.name,
        address: seed.address,
        lat: seed.lat,
        lng: seed.lng,
        placeId: null,
        mapsUrl: null,
        city: seed.city,
        hoursJson: seed.hours,
        peakTimes: null,
        freshness: freshnessFor(at, now),
        verification: seed.verification,
        searchDoc: null,
        createdAt: at,
      },
      equipment: seed.items.map((item) =>
        toItem({ equipmentId: item.equipmentId, count: item.count ?? 1, attributes: item.attributes ?? {} }, at, {
          countUnknown: bootstrap,
          confidence: item.confidence,
          verification: seed.verification,
        }),
      ),
      lastVerified: null,
      contributors: bootstrap ? 0 : 1,
    });
  });
}

const revive = (_key: string, value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(value) ? new Date(value) : value;

function load(): Map<string, GymRecord> {
  const records = new Map(seeds().map((record) => [record.gym.slug, record]));
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? '[]', revive) as GymRecord[];
    for (const record of saved) records.set(record.gym.slug, record);
  } catch {
    // No storage in this browser, or an unreadable save: start from the samples.
  }
  return records;
}

const records = load();
const changed = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function save(slug: string) {
  changed.add(slug);
  version++;
  try {
    const existing = JSON.parse(window.localStorage.getItem(KEY) ?? '[]') as { gym: { slug: string } }[];
    const keep = new Set([...existing.map((record) => record.gym.slug), ...changed]);
    window.localStorage.setItem(KEY, JSON.stringify([...keep].map((s) => records.get(s)).filter(Boolean)));
  } catch {
    // Works for this visit only.
  }
  listeners.forEach((listener) => listener());
}

export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getVersion = () => version;
export const getRecord = (slug: string): GymRecord | null => records.get(slug) ?? null;

export interface Summary {
  slug: string;
  name: string;
  address: string;
  city: string;
  freshness: GymRecord['gym']['freshness'];
  verification: GymRecord['gym']['verification'];
  itemCount: number;
}

const summary = (record: GymRecord): Summary => ({
  slug: record.gym.slug,
  name: record.gym.name,
  address: record.gym.address,
  city: record.gym.city,
  freshness: record.gym.freshness,
  verification: record.gym.verification,
  itemCount: record.equipment.length,
});

const FRESH_ORDER = ['fresh', 'aging', 'stale'];

export function listSummaries(filters: { q?: string; city?: string; has?: string[] } = {}): Summary[] {
  const q = filters.q?.trim().toLowerCase() ?? '';
  return [...records.values()]
    .filter((record) => {
      const { gym } = record;
      if (q && ![gym.name, gym.address, gym.city].some((text) => text.toLowerCase().includes(q))) return false;
      if (filters.city && gym.city.toLowerCase() !== filters.city.toLowerCase()) return false;
      return (filters.has ?? []).every((id) => record.equipment.some((item) => item.equipmentId === id));
    })
    .sort(
      (a, b) =>
        FRESH_ORDER.indexOf(a.gym.freshness) - FRESH_ORDER.indexOf(b.gym.freshness) ||
        a.gym.name.localeCompare(b.gym.name),
    )
    .map(summary);
}

export function listRecent(limit: number): Summary[] {
  return [...records.values()]
    .sort((a, b) => b.gym.createdAt.getTime() - a.gym.createdAt.getTime())
    .slice(0, limit)
    .map(summary);
}

export function listCities(): { city: string; gyms: number }[] {
  const counts = new Map<string, number>();
  for (const record of records.values()) counts.set(record.gym.city, (counts.get(record.gym.city) ?? 0) + 1);
  return [...counts].map(([city, gyms]) => ({ city, gyms })).sort((a, b) => b.gyms - a.gyms || a.city.localeCompare(b.city));
}

export const countGyms = (): number => records.size;

type Input =
  | { mode: 'create'; name: string; city: string; address: string; mapsUrl: string; lat: number | null; lng: number | null; items: InventoryItemInput[]; peakTimes: string | null }
  | { mode: 'update'; slug: string; items: InventoryItemInput[]; peakTimes: string | null };

type Result =
  | { ok: true; slug: string }
  | { ok: false; code: 'invalid'; problems: string[] }
  | { ok: false; code: 'exists'; slug: string }
  | { ok: false; code: 'not_found' };

/** The same merge rules as packages/db/src/submit.ts, applied to the in-browser records. */
export function submit(input: Input): Result {
  const problems = checkInventory(input.items);
  if (input.mode === 'create') {
    if (input.name.length < 2) problems.push('Enter the gym name.');
    if (input.city.length < 2) problems.push('Enter the city.');
    if (input.address.length < 3) problems.push('Enter the area or address.');
  }
  if (problems.length > 0) return { ok: false, code: 'invalid', problems };

  const now = new Date();
  if (input.mode === 'create') {
    const slug = gymSlug(input.city, input.name);
    if (records.has(slug)) return { ok: false, code: 'exists', slug };
    records.set(
      slug,
      finish({
        gym: {
          id: `local-${slug}`,
          slug,
          name: input.name,
          address: input.address,
          lat: input.lat,
          lng: input.lng,
          placeId: null,
          mapsUrl: input.mapsUrl,
          city: input.city,
          hoursJson: null,
          peakTimes: input.peakTimes,
          freshness: 'fresh',
          verification: 'member_verified',
          searchDoc: null,
          createdAt: now,
        },
        equipment: input.items.map((item) => toItem(item, now)),
        lastVerified: null,
        contributors: 1,
      }),
    );
    save(slug);
    return { ok: true, slug };
  }

  const current = records.get(input.slug);
  if (!current) return { ok: false, code: 'not_found' };
  const before = new Map(current.equipment.map((item) => [item.equipmentId, item]));
  const next: GymRecordItem[] = [];
  for (const item of input.items) {
    const previous = before.get(item.equipmentId);
    if (previous && RANK[previous.verification] > RANK.member_verified) {
      next.push(previous);
      continue;
    }
    const disputed =
      previous !== undefined &&
      !previous.countUnknown &&
      previous.verification !== 'unverified' &&
      now.getTime() - previous.lastVerified.getTime() < 30 * DAY_MS &&
      Math.abs(previous.count - item.count) > 1;
    next.push(toItem(item, now, { disputed }));
  }
  const submitted = new Set(input.items.map((item) => item.equipmentId));
  for (const previous of current.equipment) {
    if (!submitted.has(previous.equipmentId) && RANK[previous.verification] > RANK.member_verified) next.push(previous);
  }
  records.set(
    input.slug,
    finish({
      ...current,
      gym: {
        ...current.gym,
        freshness: 'fresh',
        verification: RANK[current.gym.verification] > RANK.member_verified ? current.gym.verification : 'member_verified',
        peakTimes: input.peakTimes ?? current.gym.peakTimes,
      },
      equipment: next,
      contributors: current.contributors + 1,
    }),
  );
  save(input.slug);
  return { ok: true, slug: input.slug };
}
