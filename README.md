# GymMD

GymMD turns photos and videos of a gym into a structured equipment inventory and serves every
gym's inventory through an MCP server, so Claude can find a gym with the right equipment and plan
around what is actually there. The full scope is in [GymMD-PRD.md](GymMD-PRD.md).

## Status

Milestone M0 (foundation) is in progress. The equipment taxonomy and the database schema are
written and waiting for review. Migrations have been generated but not applied, and the migrate
and seed commands are added once the schema is approved.

## Requirements

- Node.js 22.18 or newer. Scripts are TypeScript files that Node runs directly; there is no build step.
- pnpm 10.
- Docker, for the local Postgres with PostGIS. Any Postgres 16 with the PostGIS extension also works.

## Run locally

```bash
pnpm install
cp .env.example .env
pnpm db:up
pnpm dev
```

The site is at http://localhost:3000.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Start the web app in development mode |
| `pnpm build` | Production build of the web app |
| `pnpm typecheck` | Type-check every package (TypeScript strict mode) |
| `pnpm test` | Run every package's tests |
| `pnpm taxonomy:validate` | Validate `packages/taxonomy/equipment.json`; fails on duplicate ids or aliases |
| `pnpm db:up` | Start Postgres with PostGIS in Docker |
| `pnpm db:generate` | Generate a SQL migration from a change to `packages/db/src/schema.ts` |

Not built yet: `pnpm db:migrate` and `pnpm db:seed` (rest of M0), `pnpm extract` and
`pnpm bootstrap --city <name>` (M1), and the eval script (M4).

## Layout

```
apps/web/            Next.js app: pages, API routes, /mcp handler
apps/worker/         extraction jobs, ffmpeg, merge (M1)
packages/db/         Drizzle schema, migrations, seed data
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
