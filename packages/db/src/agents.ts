/**
 * The site as an AI assistant reads it. A person pastes the site's address
 * into an assistant and says what they need ("a gym in Koramangala with a hack
 * squat and a sauna"); the assistant can only follow links it has been shown,
 * so everything here is plain text with full links: a guide (llms.txt), an
 * index of every gym with its equipment, and the equipment vocabulary.
 */
import { and, count, eq, inArray, ne } from 'drizzle-orm';
import { CATEGORIES, CATEGORY_LABELS, equipment, getEquipment, isEquipmentId, type Attributes } from '@gymmd/taxonomy';
import type { Db } from './client.ts';
import { attributePhrases, coverageOf, whereLine, type Coverage } from './export.ts';
import { listGymSummaries, type GymFilters } from './queries.ts';
import { gymEquipment, gyms, submissions } from './schema.ts';

export interface GymIndexItem {
  equipmentId: string;
  name: string;
  countable: boolean;
  count: number;
  countUnknown: boolean;
  attributes: Attributes;
}

export interface GymIndexEntry {
  slug: string;
  name: string;
  city: string;
  address: string;
  coverage: Coverage;
  /** Newest date anything on the list was read or checked; null for an empty list. */
  lastUpdated: Date | null;
  /** In taxonomy order. */
  items: GymIndexItem[];
}

/** Most gyms one index page lists. Beyond this the reader is told to narrow by city. */
export const INDEX_LIMIT = 300;

const order = new Map(equipment.map((item, index) => [item.id, index]));

/** Every gym matching the filters, each with its whole equipment list. Three queries however many gyms match. */
export async function listGymIndex(db: Db, filters: GymFilters = {}, limit: number = INDEX_LIMIT): Promise<GymIndexEntry[]> {
  const summaries = await listGymSummaries(db, filters, limit);
  if (summaries.length === 0) return [];
  const slugs = summaries.map((gym) => gym.slug);
  const ids = await db.select({ id: gyms.id, slug: gyms.slug }).from(gyms).where(inArray(gyms.slug, slugs));
  const slugOf = new Map(ids.map((row) => [row.id, row.slug]));
  const gymIds = ids.map((row) => row.id);

  const [rows, people] = await Promise.all([
    db.select().from(gymEquipment).where(inArray(gymEquipment.gymId, gymIds)),
    db
      .select({ gymId: submissions.gymId, n: count() })
      .from(submissions)
      .where(and(inArray(submissions.gymId, gymIds), eq(submissions.status, 'confirmed'), ne(submissions.source, 'maps_bootstrap')))
      .groupBy(submissions.gymId),
  ]);
  const contributors = new Map(people.map((row) => [slugOf.get(row.gymId ?? '') ?? '', row.n]));

  const itemsBySlug = new Map<string, GymIndexItem[]>();
  const updatedBySlug = new Map<string, Date>();
  for (const row of rows) {
    const slug = slugOf.get(row.gymId);
    const item = getEquipment(row.equipmentId);
    if (!slug || !item) continue;
    const list = itemsBySlug.get(slug) ?? [];
    list.push({
      equipmentId: item.id,
      name: item.name,
      countable: item.countable,
      count: row.count,
      countUnknown: row.countUnknown,
      attributes: row.attributesJson,
    });
    itemsBySlug.set(slug, list);
    const latest = updatedBySlug.get(slug);
    if (!latest || row.lastVerified > latest) updatedBySlug.set(slug, row.lastVerified);
  }

  return summaries.map((gym) => ({
    slug: gym.slug,
    name: gym.name,
    city: gym.city,
    address: gym.address,
    coverage: coverageOf({ gym: { verification: gym.verification }, contributors: contributors.get(gym.slug) ?? 0 }),
    lastUpdated: updatedBySlug.get(gym.slug) ?? null,
    items: (itemsBySlug.get(gym.slug) ?? []).sort((a, b) => (order.get(a.equipmentId) ?? 0) - (order.get(b.equipmentId) ?? 0)),
  }));
}

const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

const COVERAGE_LINES: Record<Coverage, string> = {
  checked: 'checked by someone who trains there',
  unchecked_photos: 'UNCHECKED: read from a member\'s photos, nobody has confirmed it; items and counts may be off',
  public_only: 'PARTIAL: read from public photos and the gym\'s website only; the gym has more than is listed, so a missing item is unknown, not absent',
};

/** "Squat rack x3 (power rack)", "Dumbbells (2.5–40 kg)", "Treadmill (count unknown)". */
function indexItemLabel(item: GymIndexItem): string {
  let label = item.name;
  if (item.countable && !item.countUnknown && item.count > 1) label += ` x${item.count}`;
  const phrases = attributePhrases(item.equipmentId, item.attributes);
  if (item.countable && item.countUnknown) phrases.push('count unknown');
  return phrases.length > 0 ? `${label} (${phrases.join(', ')})` : label;
}

export interface IndexOptions {
  siteUrl: string;
  filters?: GymFilters;
  /** How many gyms the site lists in all, to say when the page is not the whole directory. */
  totalGyms: number;
  /** Equipment ids in the request that are not in the taxonomy. */
  unknownIds?: string[];
}

/** The index as markdown: one section per gym, with a link to its full file. */
export function renderGymIndexMarkdown(entries: GymIndexEntry[], options: IndexOptions): string {
  const site = options.siteUrl.replace(/\/$/, '');
  const { q, city, has = [] } = options.filters ?? {};
  const narrowed: string[] = [];
  if (city) narrowed.push(`in ${city}`);
  if (has.length > 0) narrowed.push(`with all of: ${has.map((id) => getEquipment(id)?.name ?? id).join(', ')}`);
  if (q) narrowed.push(`matching "${q}"`);

  const lines: string[] = ['# Gyms on GYM.md', ''];
  lines.push(
    narrowed.length > 0
      ? `${entries.length} of the ${options.totalGyms} listed gyms, ${narrowed.join(', ')}.`
      : `All ${entries.length} listed gyms${entries.length < options.totalGyms ? ` of ${options.totalGyms}; narrow by city to see the rest` : ''}.`,
    `Each entry lists what the gym has and links to its full file, which adds dates and notes. How to read this: ${site}/llms.txt`,
    '',
  );
  for (const id of options.unknownIds ?? []) {
    lines.push(`Note: "${id}" is not an equipment id and was ignored. The ids are in ${site}/taxonomy.md`, '');
  }
  if (narrowed.length > 0 && has.length > 0) {
    lines.push(
      'A gym marked PARTIAL may have this equipment without it being listed, so it can be missing from this narrowed list. ' +
        `The full index is ${site}/gyms.md`,
      '',
    );
  }
  if (entries.length === 0) lines.push('No gyms match.', '');

  for (const gym of entries) {
    lines.push(`## [${gym.name}](${site}/gyms/${gym.slug}.md)`, '');
    lines.push(`- Where: ${whereLine(gym)}`);
    lines.push(
      `- List: ${COVERAGE_LINES[gym.coverage]}. ${gym.items.length} ${gym.items.length === 1 ? 'item' : 'items'}` +
        (gym.lastUpdated ? `, last updated ${isoDate(gym.lastUpdated)}.` : '.'),
    );
    lines.push(`- Has: ${gym.items.length > 0 ? gym.items.map(indexItemLabel).join('; ') : 'nothing recorded yet'}`);
    lines.push(`- Page for people: ${site}/gyms/${gym.slug}`, '');
  }
  return lines.join('\n');
}

/** The index as JSON, for a program rather than a reader. */
export function gymIndexJson(entries: GymIndexEntry[], options: IndexOptions) {
  const site = options.siteUrl.replace(/\/$/, '');
  return {
    total_gyms: options.totalGyms,
    count: entries.length,
    filters: options.filters ?? {},
    guide: `${site}/llms.txt`,
    gyms: entries.map((gym) => ({
      slug: gym.slug,
      name: gym.name,
      city: gym.city,
      address: gym.address,
      coverage: gym.coverage,
      last_updated: gym.lastUpdated ? isoDate(gym.lastUpdated) : null,
      url: `${site}/gyms/${gym.slug}`,
      markdown_url: `${site}/gyms/${gym.slug}.md`,
      json_url: `${site}/gyms/${gym.slug}.json`,
      equipment: gym.items.map((item) => ({
        equipment_id: item.equipmentId,
        name: item.name,
        count: item.countable && !item.countUnknown ? item.count : null,
        attributes: item.attributes,
      })),
    })),
  };
}

/** Splits a `has=a,b` value into ids the taxonomy knows and ones it does not. */
export function parseHas(value: string | null | undefined): { has: string[]; unknown: string[] } {
  const ids = [...new Set((value ?? '').split(',').map((id) => id.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
  return { has: ids.filter(isEquipmentId), unknown: ids.filter((id) => !isEquipmentId(id)) };
}

/** The equipment vocabulary as markdown: every id, its name and the other names it goes by. */
export function renderTaxonomyMarkdown(siteUrl: string): string {
  const site = siteUrl.replace(/\/$/, '');
  const lines = [
    '# Equipment on GYM.md',
    '',
    `Every gym's list uses these ${equipment.length} items. The id is what the \`has=\` filter takes: ` +
      `${site}/gyms.md?has=squat_rack,sauna lists gyms that have both.`,
    '',
  ];
  for (const category of CATEGORIES) {
    lines.push(`## ${CATEGORY_LABELS[category]}`, '');
    for (const item of equipment.filter((entry) => entry.category === category)) {
      const also = item.aliases.length > 0 ? ` (also called: ${item.aliases.join(', ')})` : '';
      lines.push(`- \`${item.id}\`: ${item.name}${also}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * /llms.txt: what the site is and how an assistant should use it. Written to
 * be the first thing fetched; every address in it is a full link, because an
 * assistant can usually fetch only links it has been shown.
 */
export function renderLlmsTxt(options: { siteUrl: string; totalGyms: number; cities: { city: string; gyms: number }[] }): string {
  const site = options.siteUrl.replace(/\/$/, '');
  const lines = [
    '# GYM.md',
    '',
    '> A directory of gyms and the equipment each one actually has, kept as plain files for AI assistants to read. ' +
      'Use it to find a gym that fits what someone needs, or to plan workouts around the equipment at their gym.',
    '',
    `${options.totalGyms} ${options.totalGyms === 1 ? 'gym is' : 'gyms are'} listed.`,
    '',
    '## How to answer "find me a gym that has ..."',
    '',
    `1. Fetch the index: ${site}/gyms.md`,
    '   It lists every gym with its area, how complete its list is, and everything it has.',
    '2. Choose the gyms that fit: the area the person named, and the equipment their training needs.',
    `3. Fetch the full file of each gym you shortlist (linked from the index, at ${site}/gyms/<slug>.md) for counts, weight ranges, dates and notes.`,
    '4. Tell the person which gyms fit and why, and say plainly when a list is partial or unchecked.',
    '',
    '## How to plan workouts for one gym',
    '',
    `Fetch that gym's file (${site}/gyms/<slug>.md) and use only equipment it lists. If the list is partial, ask the person before assuming the gym lacks something.`,
    '',
    '## How complete a list is',
    '',
    'Every gym says how its list was made. This matters more than anything else in the file.',
    '',
    '- checked: someone who trains there ticked or corrected the list. An item that is not listed is probably not there.',
    '- PARTIAL (`coverage: public_only`): read from the gym\'s public photos and website only. It shows a small part of the floor. ' +
      'The gym has more than is listed, so never rule a gym out, or tell someone it lacks equipment, because of what a partial list leaves out.',
    '- UNCHECKED (`coverage: unchecked_photos`): read from a member\'s own photos and not yet confirmed. Broader than a partial list, but items and counts may be off.',
    '',
    'A count is given only where somebody could count ("x3"). "count unknown" means the item is there and the number is not known. ' +
      'Each file has the date its list was last updated; equipment moves, so mention the date for anything older than a few months.',
    '',
    '## Narrowing the index',
    '',
    `- By city: ${site}/gyms.md?city=Bengaluru`,
    `- By equipment the gym must have (ids from ${site}/taxonomy.md, comma separated): ${site}/gyms.md?has=squat_rack,sauna`,
    `- By words in the name or area: ${site}/gyms.md?q=koramangala`,
    '- These combine. Filtering by equipment hides partial lists that do not happen to show the item, so prefer filtering by city and reading the lists yourself.',
    '',
  ];
  if (options.cities.length > 0) {
    lines.push('## Cities', '');
    for (const { city, gyms: howMany } of options.cities.slice(0, 200)) {
      lines.push(`- [${city}](${site}/gyms.md?city=${encodeURIComponent(city)}): ${howMany} ${howMany === 1 ? 'gym' : 'gyms'}`);
    }
    lines.push('');
  }
  lines.push(
    '## Everything that can be fetched',
    '',
    `- [Index of all gyms](${site}/gyms.md): markdown. The same as JSON: ${site}/gyms.json (takes the same filters).`,
    `- One gym: ${site}/gyms/<slug>.md, or ${site}/gyms/<slug>.json. The page for people is ${site}/gyms/<slug>`,
    `- [Equipment vocabulary](${site}/taxonomy.md): every item, its id and its other names. As JSON: ${site}/taxonomy.json`,
    `- [Sitemap](${site}/sitemap.xml)`,
    '',
    '## What is not in these files',
    '',
    'Ratings, reviews and opening hours. A gym\'s page for people shows its live Google rating and hours, and links to Google Maps; these files do not carry them. Prices are not recorded.',
    '',
    '## Adding or correcting a gym',
    '',
    `A person adds a gym at ${site}/add by pasting its Google Maps link, and corrects one from its page. There is nothing to submit by program.`,
    '',
  );
  return lines.join('\n');
}
