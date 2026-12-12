# Gym files

One `GYM.md` per gym: the equipment that is actually on the floor, written so a person can read it
and an assistant like Claude can plan a workout from it.

## Add your gym

The quick way is the form on the site: paste the gym's Google Maps link, add photos or a video if you have them, and publish.

To write a file by hand, copy [TEMPLATE.md](TEMPLATE.md) and follow these rules:

- One line per piece of equipment, under the heading for its category. Delete lines the gym does not
  have and leave a category empty if nothing applies.
- Use the equipment names from [`packages/taxonomy/equipment.json`](../packages/taxonomy/equipment.json),
  so every file calls the same thing by the same name.
- Add `xN` when there is more than one (`Squat rack x3`). Leave it off for things you would not
  count, such as dumbbells or showers.
- Put details in brackets: a weight range in kg (`2.5–40 kg`) or a type (`plate loaded`, `bumper`).
- End each line with the date you last saw it in the gym: `— verified 2026-01-31`.
- Only list what you have seen yourself.

## Using a file

Paste the whole file into a chat with Claude and ask for a workout. The Copy for Claude button on
each gym's page does this in one step.

Files written by the site are produced with `pnpm gyms:export`.

The records under `gb/` and `us/` come from the first version of this repository and keep its
format: an equipment list, sources and a last-checked date.
