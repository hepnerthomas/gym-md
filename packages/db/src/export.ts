/** The machine-readable forms of a gym record: GYM.md and JSON. */
import { CATEGORIES, CATEGORY_LABELS, getEquipment, type Attributes } from '@gymmd/taxonomy';
import type { GymRecord, GymRecordItem } from './record.ts';
import { DAYS, type Day, type HoursJson, type Verification } from './schema.ts';

/** Prefixed to the markdown by the "Copy for Claude" button. */
export const COPY_FOR_CLAUDE_PREAMBLE =
  'Here is the equipment inventory for my gym. Use only this equipment when writing workouts for me. ' +
  'Ask me about my goals, schedule and experience before writing anything.';

/**
 * How much of the gym a record can be taken to cover.
 * - `checked`: somebody who trains there, or the owner, has confirmed the list.
 * - `unchecked_photos`: read from a contributor's own photos or video, and not checked by a person.
 * - `public_only`: read from the gym's public Google Maps photos and website alone. Those show only
 *   part of the floor, so the gym has more than is listed.
 */
export type Coverage = 'checked' | 'unchecked_photos' | 'public_only';

export function coverageOf(record: { gym: { verification: Verification }; contributors: number }): Coverage {
  if (record.gym.verification !== 'unverified') return 'checked';
  return record.contributors > 0 ? 'unchecked_photos' : 'public_only';
}

/** Said in the gym's file, so that whoever plans from it knows what the list is worth. */
export const COVERAGE_NOTES: Record<Exclude<Coverage, 'checked'>, string> = {
  public_only:
    'Partial list. It was read from the gym\'s public Google Maps photos and website, and nobody who trains there has checked it. ' +
    'Public photos show only part of the floor, so this gym has more equipment than is listed. ' +
    'Treat anything missing as unknown, not as absent, and ask before assuming the gym lacks it.',
  unchecked_photos:
    'Unchecked list. It was read from a member\'s photos of the gym and nobody has checked it yet. ' +
    'Items and counts may be off, and equipment that was out of shot is missing.',
};

/** Where a gym is, on one line: its area and city, without saying the city twice. */
export function whereLine(gym: { address: string; city: string }): string {
  if (!gym.address) return gym.city;
  return gym.address.toLowerCase().includes(gym.city.toLowerCase()) ? gym.address : `${gym.address}, ${gym.city}`;
}

const DAY_LABELS: Record<Day, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

const isoDate = (date: Date): string => date.toISOString().slice(0, 10);
const words = (value: string): string => value.replaceAll('_', ' ');

/** "plate loaded", "2.5–60 kg": an item's attributes as short phrases. */
export function attributePhrases(equipmentId: string, attributes: Attributes): string[] {
  const item = getEquipment(equipmentId);
  const phrases: string[] = [];
  for (const def of item?.attributes ?? []) {
    const value = attributes[def.key];
    if (value === undefined) continue;
    if (typeof value === 'string') {
      phrases.push(words(value));
    } else {
      const unit = def.key.endsWith('_kg') ? ' kg' : '';
      phrases.push(value.min === value.max ? `${value.max}${unit}` : `${value.min}–${value.max}${unit}`);
    }
  }
  return phrases;
}

/** "Hack squat machine x2 (plate loaded)": an item without its verification note. */
export function itemLabel(item: GymRecordItem): string {
  let label = item.name;
  if (item.countable && !item.countUnknown && item.count > 1) label += ` x${item.count}`;
  const phrases = attributePhrases(item.equipmentId, item.attributes);
  if (item.countable && item.countUnknown) phrases.push('count unknown');
  if (item.disputed) phrases.push('count disputed');
  if (phrases.length > 0) label += ` (${phrases.join(', ')})`;
  return label;
}

function itemLine(item: GymRecordItem): string {
  const note =
    item.verification === 'unverified'
      ? `read from photos, not yet checked ${isoDate(item.lastVerified)}`
      : `verified ${isoDate(item.lastVerified)}`;
  return `- ${itemLabel(item)} — ${note}`;
}

/** Hours as display rows, Monday first; empty when nothing is known. */
export function hoursRows(hours: HoursJson | null): { day: string; text: string }[] {
  if (!hours) return [];
  const rows: { day: string; text: string }[] = [];
  for (const day of DAYS) {
    const periods = hours[day];
    if (periods === undefined) continue;
    const text = periods.length === 0 ? 'Closed' : periods.map((p) => `${p.open}–${p.close}`).join(', ');
    rows.push({ day: DAY_LABELS[day], text });
  }
  return rows;
}

/** Items grouped by category, in display order, skipping empty categories. */
export function groupByCategory(items: GymRecordItem[]): { label: string; items: GymRecordItem[] }[] {
  return CATEGORIES.map((category) => ({
    label: CATEGORY_LABELS[category],
    items: items.filter((item) => item.category === category),
  })).filter((group) => group.items.length > 0);
}

/** The GYM.md file: frontmatter, one section per category, hours and peak times last. */
export function renderGymMarkdown(record: GymRecord, options: { siteUrl?: string } = {}): string {
  const { gym } = record;
  const coverage = coverageOf(record);
  const front: [string, string | number | null][] = [
    ['slug', gym.slug],
    ['name', JSON.stringify(gym.name)],
    ['address', gym.address ? JSON.stringify(gym.address) : null],
    ['city', JSON.stringify(gym.city)],
    ['lat', gym.lat],
    ['lng', gym.lng],
    ['maps_url', gym.mapsUrl],
    ['last_verified', record.lastVerified ? isoDate(record.lastVerified) : null],
    ['freshness', gym.freshness],
    ['verification', gym.verification],
    ['coverage', coverage === 'checked' ? null : coverage],
    ['contributors', record.contributors],
    ['url', options.siteUrl ? `${options.siteUrl.replace(/\/$/, '')}/gyms/${gym.slug}` : null],
  ];

  const lines: string[] = ['---'];
  for (const [key, value] of front) {
    if (value !== null) lines.push(`${key}: ${value}`);
  }
  lines.push('---', '', `# ${gym.name}`, '', gym.address || gym.city, '');
  if (coverage !== 'checked') lines.push(`> ${COVERAGE_NOTES[coverage]}`, '');

  for (const group of groupByCategory(record.equipment)) {
    lines.push(`## ${group.label}`, '', ...group.items.map(itemLine), '');
  }
  if (record.equipment.length === 0) lines.push('No equipment recorded yet.', '');

  const hours = hoursRows(gym.hoursJson);
  if (hours.length > 0) {
    lines.push('## Hours', '', ...hours.map((row) => `- ${row.day}: ${row.text}`), '');
  }
  if (gym.peakTimes) lines.push('## Peak times', '', gym.peakTimes, '');
  if (options.siteUrl) {
    const site = options.siteUrl.replace(/\/$/, '');
    lines.push('---', '', `Other gyms: ${site}/gyms.md · How to read this file: ${site}/llms.txt`, '');
  }

  return lines.join('\n');
}

/** The JSON form: the gym plus `equipment[]`. */
export function gymJson(record: GymRecord, options: { siteUrl?: string } = {}) {
  const { gym } = record;
  return {
    slug: gym.slug,
    name: gym.name,
    address: gym.address,
    city: gym.city,
    lat: gym.lat,
    lng: gym.lng,
    maps_url: gym.mapsUrl,
    hours: gym.hoursJson,
    peak_times: gym.peakTimes,
    freshness: gym.freshness,
    verification: gym.verification,
    coverage: coverageOf(record),
    last_verified: record.lastVerified ? isoDate(record.lastVerified) : null,
    contributors: record.contributors,
    url: options.siteUrl ? `${options.siteUrl.replace(/\/$/, '')}/gyms/${gym.slug}` : null,
    equipment: record.equipment.map((item) => ({
      equipment_id: item.equipmentId,
      name: item.name,
      category: item.category,
      count: item.count,
      count_unknown: item.countUnknown,
      attributes: item.attributes,
      confidence: item.confidence,
      disputed: item.disputed,
      verification: item.verification,
      last_verified: isoDate(item.lastVerified),
    })),
  };
}
