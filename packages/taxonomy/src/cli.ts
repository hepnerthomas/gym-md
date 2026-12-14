/**
 * Validates equipment.json and prints a per-category summary.
 * Usage: pnpm taxonomy:validate [path/to/file.json]
 * Exits 1 on any problem, including duplicate ids or aliases.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CATEGORIES, CATEGORY_LABELS } from './types.ts';
import { validateTaxonomy } from './validate.ts';

const path = process.argv[2] ?? fileURLToPath(new URL('../equipment.json', import.meta.url));

let raw: unknown;
try {
  raw = JSON.parse(readFileSync(path, 'utf8'));
} catch (error) {
  console.error(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

const { items, errors } = validateTaxonomy(raw);

if (errors.length > 0) {
  console.error(`${path}: ${errors.length} problem${errors.length === 1 ? '' : 's'}`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

const aliasCount = items.reduce((sum, item) => sum + item.aliases.length, 0);
console.log(`${path}: valid`);
for (const category of CATEGORIES) {
  const count = items.filter((item) => item.category === category).length;
  console.log(`  ${CATEGORY_LABELS[category].padEnd(18)} ${String(count).padStart(3)}`);
}
console.log(`  ${'Total'.padEnd(18)} ${String(items.length).padStart(3)} items, ${aliasCount} aliases`);
