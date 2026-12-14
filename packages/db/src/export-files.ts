/**
 * Writes every gym's GYM.md into the repo's gyms/ folder, so the files can be
 * read, forked and corrected on GitHub. Usage: pnpm gyms:export
 * Set SITE_URL to put each gym's page address in its file.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb } from './client.ts';
import { renderGymMarkdown } from './export.ts';
import { listGymSlugs } from './queries.ts';
import { getGymRecord } from './record.ts';

const folder = fileURLToPath(new URL('../../../gyms/', import.meta.url));
const { db, close } = createDb({ max: 1 });

try {
  mkdirSync(folder, { recursive: true });
  const slugs = await listGymSlugs(db);
  for (const { slug } of slugs) {
    const record = await getGymRecord(db, slug);
    if (!record) continue;
    writeFileSync(`${folder}${slug}.md`, renderGymMarkdown(record, { siteUrl: process.env.SITE_URL }));
  }
  console.log(`Wrote ${slugs.length} ${slugs.length === 1 ? 'file' : 'files'} to gyms/`);
} finally {
  await close();
}
