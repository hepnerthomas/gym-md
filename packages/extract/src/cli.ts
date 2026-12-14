/**
 * Reads a folder of gym photos and prints the draft inventory.
 * Usage: pnpm extract <folder>      (needs ANTHROPIC_API_KEY)
 */
import { resolve } from 'node:path';
import { getEquipment } from '@gymmd/taxonomy';
import { anthropicCreateMessage, extractInventory } from './extract.ts';
import { folderPhotoSource } from './sources.ts';

const given = process.argv[2];
if (!given) {
  console.error('Usage: pnpm extract <folder of photos>');
  process.exit(1);
}

// pnpm runs scripts from the package folder; INIT_CWD is where the person typed the command.
const folder = resolve(process.env.INIT_CWD ?? process.cwd(), given);
const photos = await folderPhotoSource(folder).photos(120);
if (photos.length === 0) {
  console.error(`No .jpg, .png, .webp or .gif files in ${folder}`);
  process.exit(1);
}

const result = await extractInventory(photos, { create: anthropicCreateMessage() });
for (const item of result.items) {
  const attributes = Object.keys(item.attributes).length > 0 ? ` ${JSON.stringify(item.attributes)}` : '';
  console.log(`${item.confidence.toFixed(2)}  ${getEquipment(item.equipmentId)?.name} x${item.count}${attributes}`);
}
for (const problem of result.problems) console.error(`Failed batch: ${problem}`);
if (result.unknownItems.length > 0) console.log(`\nNot in the taxonomy: ${result.unknownItems.join('; ')}`);
const { usage } = result;
console.log(
  `\n${usage.framesSent} photos (${usage.framesFailed} failed), ${usage.tokensIn} tokens in, ${usage.tokensOut} out, $${usage.costUsd} on ${usage.model}`,
);
