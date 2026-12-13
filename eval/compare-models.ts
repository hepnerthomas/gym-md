/**
 * Reads one gym's public Google Maps photos with several models and prints
 * the lists side by side, to see what a cheaper model costs in quality.
 *
 *   node eval/compare-models.ts <maps link or gym name> [model ...]
 *
 * Needs GOOGLE_MAPS_API_KEY and ANTHROPIC_API_KEY. The photos are fetched
 * once and every model is given the same ones. Nothing is stored.
 */
import { anthropicCreateMessage, extractInventory, fetchPlacePhotos, placeBranch } from '../packages/extract/src/index.ts';
import { parseMapsLink, resolveMapsLink } from '../packages/db/src/maps-link.ts';
import { getEquipment } from '../packages/taxonomy/src/index.ts';

const [target, ...chosen] = process.argv.slice(2);
if (!target) {
  console.error('Give a Google Maps link or a gym name, then optionally the models to compare.');
  process.exit(1);
}
const models = chosen.length > 0 ? chosen : ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
/** The form ticks a box at this confidence or above. */
const TICK = 0.4;

const parsed = /^https?:\/\//i.test(target) ? parseMapsLink(target) : null;
const link = parsed ? await resolveMapsLink(parsed) : null;
const apiKey = process.env.GOOGLE_MAPS_API_KEY ?? '';
const branch = await placeBranch(
  link
    ? { text: link.placeName ?? '', near: link.lat !== null && link.lng !== null ? { lat: link.lat, lng: link.lng } : null, cid: link.cid }
    : { text: target },
  apiKey,
);
if (!branch) {
  console.error('Google Maps has no match.');
  process.exit(1);
}
const photos = await fetchPlacePhotos(branch.photoNames, 10, apiKey);
console.log(`gym:    ${branch.name}`);
console.log(`photos: ${photos.length} public Google Maps photos, the same ones for every model`);
if (photos.length === 0 || !process.env.ANTHROPIC_API_KEY) {
  console.log(photos.length === 0 ? 'No photos to read.' : 'ANTHROPIC_API_KEY is not set: stopping before the model calls.');
  process.exit(0);
}

interface Run {
  model: string;
  seconds: number;
  cost: number;
  tokensIn: number;
  tokensOut: number;
  failed: number;
  problems: string[];
  items: Map<string, { count: number; confidence: number; attributes: string }>;
  unknown: string[];
}

const runs: Run[] = [];
for (const model of models) {
  const started = Date.now();
  const result = await extractInventory(photos, { create: anthropicCreateMessage(), model });
  runs.push({
    model,
    seconds: (Date.now() - started) / 1000,
    cost: result.usage.costUsd,
    tokensIn: result.usage.tokensIn,
    tokensOut: result.usage.tokensOut,
    failed: result.usage.framesFailed,
    problems: result.problems,
    items: new Map(
      result.items.map((item) => [
        item.equipmentId,
        { count: item.count, confidence: item.confidence, attributes: JSON.stringify(item.attributes) === '{}' ? '' : JSON.stringify(item.attributes) },
      ]),
    ),
    unknown: result.unknownItems,
  });
}

console.log('\n== Per model');
for (const run of runs) {
  const ticked = [...run.items.values()].filter((item) => item.confidence >= TICK).length;
  console.log(
    `${run.model.padEnd(20)} ${String(ticked).padStart(2)} items ticked, ${run.items.size - ticked} below the line | ` +
      `$${run.cost.toFixed(4)} | ${run.seconds.toFixed(1)} s | ${run.tokensIn} in, ${run.tokensOut} out` +
      (run.failed > 0 ? ` | ${run.failed} photos FAILED: ${run.problems.join('; ')}` : ''),
  );
}

console.log('\n== Item by item (confidence; "x3" is the count seen in one photo; "-" means not reported; * means below the ticking line)');
const ids = [...new Set(runs.flatMap((run) => [...run.items.keys()]))].sort(
  (a, b) => runs.filter((run) => run.items.has(b)).length - runs.filter((run) => run.items.has(a)).length || a.localeCompare(b),
);
console.log(`${'item'.padEnd(34)} ${models.map((model) => model.replace('claude-', '').padEnd(16)).join(' ')}`);
for (const id of ids) {
  const cells = runs.map((run) => {
    const item = run.items.get(id);
    if (!item) return '-'.padEnd(16);
    const text = `${item.confidence.toFixed(2)}${item.count > 1 ? ` x${item.count}` : ''}${item.confidence < TICK ? ' *' : ''}`;
    return text.padEnd(16);
  });
  console.log(`${(getEquipment(id)?.name ?? id).slice(0, 33).padEnd(34)} ${cells.join(' ')}`);
}

console.log('\n== Attributes read (weight ranges, types)');
for (const run of runs) {
  const withAttributes = [...run.items.entries()].filter(([, item]) => item.attributes);
  console.log(`${run.model}: ${withAttributes.map(([id, item]) => `${id} ${item.attributes}`).join('; ') || '(none)'}`);
}

console.log('\n== Seen but not on the equipment list');
for (const run of runs) console.log(`${run.model}: ${run.unknown.join('; ') || '(none)'}`);
