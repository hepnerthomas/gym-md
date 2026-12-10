# GymMD

GymMD turns photos and videos of a gym into a structured equipment inventory and serves every
gym's inventory through an MCP server, so Claude can find a gym with the right equipment and plan
around what is actually there. The full scope is in [GymMD-PRD.md](GymMD-PRD.md).

## Status

The launch version is built: a directory of gyms, a page and a `GYM.md` file per gym with a Copy
for Claude button, and a form where anyone adds or updates a gym by pasting its Google Maps link
and ticking the equipment it has. There are no accounts and no API keys.

Not built yet, from the PRD: reading equipment from photos or video, the city bootstrap from Google
Maps, the MCP server, and gym claims.

## Requirements

- Node.js 22.18 or newer. Scripts are TypeScript files that Node runs directly; there is no build step.
- pnpm 10.
- Docker, for the local Postgres with PostGIS. Any Postgres 16 with the PostGIS extension also works.

## Run locally

```bash
pnpm install
cp .env.example .env
pnpm db:up
pnpm db:migrate
pnpm db:seed
pnpm dev
```

The site is at http://localhost:3000, with three fictional sample gyms at http://localhost:3000/gyms.

`pnpm db:up` starts Postgres in Docker. To use your own Postgres instead, skip that step and set
`DATABASE_URL` in `.env`; the database user must be allowed to run `CREATE EXTENSION postgis`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Start the web app in development mode |
| `pnpm build` | Production build of the web app |
| `pnpm typecheck` | Type-check every package (TypeScript strict mode) |
| `pnpm test` | Run every package's tests |
| `pnpm taxonomy:validate` | Validate `packages/taxonomy/equipment.json`; fails on duplicate ids or aliases |
| `pnpm db:up` | Start Postgres with PostGIS in Docker |
| `pnpm db:migrate` | Apply pending migrations from `packages/db/migrations` |
| `pnpm db:seed` | Insert 3 fictional gyms with inventories; safe to re-run. Development only |
| `pnpm gyms:export` | Write every gym's `GYM.md` into `gyms/` |
| `pnpm db:generate` | Generate a SQL migration from a change to `packages/db/src/schema.ts` |

`pnpm preview:build` writes `preview/index.html`, a single-file clickable preview of the site that
needs no database: it holds the three sample gyms in the browser and reuses the real form, styles
and file renderer.

`pnpm test` includes tests that write to the database in `DATABASE_URL` under a throwaway city and
delete what they create. They are skipped when `DATABASE_URL` is not set.

Not built yet: `pnpm extract <path> --gym <slug>` and `pnpm bootstrap --city <name>`, and the eval
script.

## Pages

| Address | What it is |
| --- | --- |
| `/` | What GYM.md is, with the newest gym's file |
| `/gyms` | Directory: search by name or area, filter by city and by equipment a gym must have |
| `/gyms/<slug>` | A gym's equipment, Copy for Claude, Download GYM.md, Update this gym |
| `/gyms/<slug>.md`, `/gyms/<slug>.json` | The raw file and its JSON form |
| `/add` | Add a gym; `/add?gym=<slug>` updates one, starting from its current list |
| `/taxonomy.json`, `/sitemap.xml` | The equipment list and the sitemap |

## How a submission is merged

A published checklist becomes a confirmed submission and is merged into the gym's record at once
(`packages/db/src/submit.ts`):

- A new gym gets the slug `city-name`. If that slug exists, the form sends the person to update the
  listed gym instead.
- An update starts from the gym's current list, so an item the person unticks is removed.
- A member's entry replaces unverified items and never changes owner-verified ones.
- A count that differs by more than 1 from one entered in the last 30 days is marked disputed.
- Every submission and its items are kept, so a bad edit can be traced and undone by hand.

The Google Maps link is stored as pasted. The site never calls a Google API and never reads a Maps
page; it only follows a share link's redirect to pick up coordinates when the link has none.

## Deploy

Not done yet, and untested: these are the steps the code expects.

1. Create a Postgres database whose user may run `CREATE EXTENSION postgis`.
2. Set `DATABASE_URL` and `SITE_URL` (for example `https://gym-md.tech`) on the host.
3. Run `pnpm db:migrate` against that database. Do not run `pnpm db:seed`: the sample gyms are fictional.
4. Build and start the app in `apps/web` with `pnpm build` and `pnpm --filter @gymmd/web start`,
   on Node.js 22.18 or newer. On a platform that builds Next.js itself, set the project root to
   `apps/web`.

Known gaps before a public launch: anyone can edit any gym, and the only flood protection is a
hidden form field and a site-wide cap of 40 submissions an hour.

## Layout

```
apps/web/            Next.js app: pages, API routes, /mcp handler
apps/worker/         extraction jobs, ffmpeg, merge (M1)
packages/db/         Drizzle schema, migrations, seed, merge, GYM.md export
gyms/                GYM.md template and contributor guide
packages/taxonomy/   equipment.json, loader, validator
packages/extract/    prompt templates, batch runner, reconcile, schema (M1)
packages/mcp/        tool definitions shared by server and tests (M2)
eval/                ground-truth gyms and the scoring script (M4)
```

## Equipment taxonomy

`packages/taxonomy/equipment.json` is the schema everything else hangs off: 153 items in 8
categories. Each item has a stable snake_case `id`, a display `name`, `aliases`, a `countable`
flag, optional `attributes` (an `enum` such as plate type, or a `range` such as dumbbell kg) and
`muscle_groups`. An id, name or alias may belong to only one item, so any term a person types
resolves to at most one piece of equipment. Run `pnpm taxonomy:validate` after every edit.

## Database

The schema is `packages/db/src/schema.ts` and the generated SQL is in `packages/db/migrations/`.
`equipment_id` columns hold taxonomy ids; the taxonomy is a file, so there is no foreign key.
Radius search uses a PostGIS index over `lat` and `lng`.

The schema has every field in the PRD's table list, plus these additions. `lat` and `lng` are
optional, because a pasted Maps link does not always carry coordinates.

| Addition | Where | Why |
| --- | --- | --- |
| `count_unknown` | `gym_equipment`, `submission_items` | Bootstrap counts are placeholders |
| `frames_total`, `frames_done`, `error`, status `failed` | `submissions` | Progress ("34 of 80 frames") and a retryable error state |
| `extraction_failed` | `assets` | Frames whose batch returned invalid output twice |
| `peak_times` | `submissions`, `gyms` | Optional field on the confirm form, shown in `gym.md` |
| `unknown_items` | `submissions` | Things the model saw that are not in the taxonomy |
| source `user_removed` | `submission_items` | A contributor marking an item as gone |
| `maps_url` | `gyms` | The Google Maps link a contributor pasted |
