import { CATEGORIES, CATEGORY_LABELS, equipment } from '@gymmd/taxonomy';

/** Bump when the prompt or the output schema changes, so runs can be compared. */
export const PROMPT_VERSION = '2026-12-10.1';

/** The whole equipment list as the model reads it: one line per id, grouped by category. */
export function taxonomyBlock(): string {
  const lines: string[] = [];
  for (const category of CATEGORIES) {
    lines.push(`# ${CATEGORY_LABELS[category]}`);
    for (const item of equipment.filter((e) => e.category === category)) {
      const notes: string[] = [];
      if (!item.countable) notes.push('not counted: use count 1');
      for (const attribute of item.attributes) {
        notes.push(
          attribute.kind === 'range'
            ? 'weight range in kg can be read from labels'
            : `type is one of ${attribute.options.join(', ')}`,
        );
      }
      const aliases = item.aliases.length > 0 ? ` (also called: ${item.aliases.join(', ')})` : '';
      lines.push(`- ${item.id}: ${item.name}${aliases}${notes.length > 0 ? ` [${notes.join('; ')}]` : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** Stable across requests so it can be cached: rules first, then the full taxonomy. */
export const SYSTEM_PROMPT = `You catalogue gym equipment from photos. For each photo you are given, list the equipment that is visible in that photo, using only ids from the equipment list below.

Rules:
- Report each photo separately, under the frame index it is labelled with. Include a frame even when nothing in it is gym equipment; its items list is then empty.
- Only use equipment ids from the list. Describe anything that is clearly gym equipment but has no matching id in unknown_items, in a few words.
- Count what is visible in that one photo. Never guess at what is out of frame. For equipment marked "not counted", use count 1.
- Read weight ranges from labels on dumbbells, kettlebells and fixed barbells: range_kg_min is the lightest readable label and range_kg_max the heaviest. If the labels cannot be read, leave both null. Do not estimate from size.
- Set type only when the item's entry lists type options and the photo shows which one it is. Otherwise leave it null.
- confidence runs from 0 to 1. Below 0.4 means "I think I see it". Use 0.8 or more only when the item is unmistakable.
- reason is one short line saying what in the photo shows the item.
- People, mirrors, signage, reception desks and food are not equipment. Facilities such as showers or a pool count only when the photo shows them.

Equipment list (id: name):

${taxonomyBlock()}`;

/** The text that precedes each image, so the model can tie items to frames. */
export const frameLabel = (frameIndex: number): string => `Frame ${frameIndex}:`;

export const USER_INSTRUCTION =
  'List the gym equipment visible in each frame above, one entry per frame, following the rules.';
