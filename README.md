# GymMD

GymMD turns photos and videos of a gym into a structured equipment inventory and serves every
gym's inventory through an MCP server, so Claude can find a gym with the right equipment and plan
around what is actually there.

## Status

The launch version is built: a directory of gyms, a page and a `GYM.md` file per gym with a Copy
for Claude button, and a form where anyone adds or updates a gym by pasting its Google Maps link
and ticking the equipment it has. There are no accounts, and the site runs without API keys.

With keys set, the form can also read photos and pre-tick the list (see "Photo reading").

Not built yet, from the original plan: reading video, the whole-city bootstrap, the MCP server, and gym claims.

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
| `pnpm extract <folder>` | Read a folder of gym photos and print the draft equipment list. Needs `ANTHROPIC_API_KEY` |
| `pnpm db:generate` | Generate a SQL migration from a change to `packages/db/src/schema.ts` |

`pnpm preview:build` writes `preview/index.html`, a single-file clickable preview of the site that
needs no database: it holds the three sample gyms in the browser and reuses the real form, styles
and file renderer.

`pnpm test` includes tests that write to the database in `DATABASE_URL` under a throwaway city and
delete what they create. They are skipped when `DATABASE_URL` is not set.

Not built yet: `pnpm bootstrap --city <name>` and the eval script.

## Pages

| Address | What it is |
| --- | --- |
| `/` | What GYM.md is, with the newest gym's file |
| `/gyms` | Directory: search by name or area, filter by city and by equipment a gym must have |
| `/gyms/<slug>` | A gym's equipment, Copy for Claude, Download GYM.md, Update this gym, and its live Google Maps rating and hours when a Google key is set |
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

## Photo reading

Optional, and off until its keys are set. On `/add`, a "Start from photos" step ticks the checklist
from photos; the contributor then corrects the list and publishes it as usual. Nothing is published
by this step itself.

| Key in `.env` | What it turns on |
| --- | --- |
| `ANTHROPIC_API_KEY` | Contributors upload up to 10 of their own photos. The browser shrinks them first; the server holds them in memory for one model call and does not keep them. |
| `GOOGLE_MAPS_API_KEY` (plus the above) | "Read the Google Maps photos": the gym is found with Places Text Search and up to 10 of its public photos are read. Also the automatic website read, described in "Website reading". |

How it works (`packages/extract`): photos go to Claude in batches of 8 with the full taxonomy, and
the model must answer in a fixed JSON shape whose equipment ids are limited to the taxonomy. Sightings
are merged across photos: the count is the most seen in any one photo, never the sum. Items the model
is less than 0.4 sure of are left unticked. A batch that returns an unusable answer is retried once.

For Google Maps photos stricter rules apply: they only show that something is
there, so every count is 1 and confidence is capped at 0.6. The photos are downloaded into memory
for the one model call and then dropped: they are never written to disk, stored or served by this
site. The only Places value stored is the place id.

Google's Places policies say "Don't create content based on Google Maps Content" and restrict
storing Places content other than the place id. An equipment list derived from Places photos is
arguably such content, even after a person has confirmed it. Setting `GOOGLE_MAPS_API_KEY` is a
decision to accept that; the upload route has no such issue.

Every read is recorded in `extraction_runs` with its token counts and cost, and
`PHOTO_READS_PER_DAY` (default 100) caps reads site-wide. `EXTRACTION_MODEL` picks the model
(default `claude-opus-5-5`).

Tested against the real services on 10 December 2026: a Places text search matched a gym, six of
its public photos were loaded and read by `claude-opus-5-5` in 15 seconds for $0.11 (20,326 tokens
in, 1,663 out), and 18 items came back at or above the ticking threshold. Nobody has compared that
list with the gym itself, so its accuracy is unmeasured. A second run started from a real
`maps.app.goo.gl` share link: ten photos, 24 seconds, $0.24, 8 items ticked, and eight machines the
model could see but not name. Public photos give a short list, as expected. The form's own "Read the Google
Maps photos" button was then driven in a real browser with real keys: it answered in 27 seconds,
ticked 8 items, and the gym published normally. Two reads of the same gym differed by one item, so
the result is not perfectly repeatable. Uploading a contributor's own photos through the form is
still tested only against a stand-in server.

## Deploy

The app needs two things: somewhere to run the Next.js server, and a Postgres database whose user
may run `CREATE EXTENSION postgis`. Whichever host runs the app, apply the migrations once from any
computer with `DATABASE_URL` pointing at that database:

```bash
pnpm db:migrate
```

Do not run `pnpm db:seed` against it: the sample gyms are fictional.

### Vercel with a hosted Postgres

The least work: Vercel builds Next.js as it is, and `apps/web/vercel.json` applies pending
migrations before each build, so no terminal is needed.

1. Create a Postgres database with a provider that offers PostGIS (Neon does) and copy its
   connection string.
2. In Vercel, import the repository and set the project's Root Directory to `apps/web`.
3. Add the environment variables `DATABASE_URL` and `SITE_URL` (for example `https://gym-md.tech`),
   plus `ANTHROPIC_API_KEY` and `GOOGLE_MAPS_API_KEY` to turn on photo reading.
4. Deploy, then add the domain under the project's Domains settings. Vercel shows the DNS records
   to create at the domain's DNS provider.

Untested on a real Vercel account. The build command was run locally against Postgres.

### Cloudflare Workers

Cloudflare runs the app but has no Postgres of its own, so the database lives with a Postgres host
and the Worker connects to it. The adapter is `@opennextjs/cloudflare`; its settings are in
`apps/web/wrangler.jsonc` and `apps/web/open-next.config.ts`.

From `apps/web`, signed in with `npx wrangler login`:

```bash
npx wrangler secret put DATABASE_URL
```

```bash
npx wrangler secret put SITE_URL
```

```bash
pnpm cf:deploy
```

`SITE_URL` is the public address, for example `https://gym-md.tech`. To turn on photo reading, add
`ANTHROPIC_API_KEY` and `GOOGLE_MAPS_API_KEY` the same way. Then attach the domain to the Worker in
the Cloudflare dashboard (Workers, the `gymd` Worker, Settings, Domains & Routes).

Things to know:

- Build from a clean checkout. The build copies the values of a root `.env` file into the Worker
  as fallbacks, so a developer's local database address would ship with it. Secrets set in
  Cloudflare take precedence over those fallbacks.
- `pnpm cf:preview` builds and runs the Worker locally in Cloudflare's runtime. It reads its
  settings from `apps/web/.dev.vars` (same names as above, one `NAME=value` per line).
- The Worker is about 1.3 MB compressed, inside the 3 MB limit of the free plan. The free plan
  also allows 10 ms of CPU per request, which a server-rendered page can exceed, so expect to need
  the paid Workers plan.
- Each request opens its own database connection, because a Worker cannot reuse one across
  requests. Cloudflare Hyperdrive would pool them; it is not set up.

Tested: the Cloudflare build runs locally in Cloudflare's runtime against Postgres, and the
add, publish, update and photo-reading flows pass there. It has not been deployed to a real
Cloudflare account.

### Any Node.js host

1. Set `DATABASE_URL` and `SITE_URL` on the host, plus the photo-reading keys if wanted.
2. Build and start the app in `apps/web` with `pnpm build` and `pnpm --filter @gymmd/web start`,
   on Node.js 22.18 or newer. On a platform that builds Next.js itself, set the project root to
   `apps/web`.

This route is untested on a real host.

Known gaps before a public launch: anyone can edit any gym, and the only flood protection is a
hidden form field and a site-wide cap of 40 submissions an hour.

## Layout

```
apps/web/            Next.js app: pages, API routes, /mcp handler
apps/worker/         extraction jobs, ffmpeg, merge (M1)
packages/db/         Drizzle schema, migrations, seed, merge, GYM.md export
gyms/                GYM.md template and contributor guide
packages/taxonomy/   equipment.json, loader, validator
packages/extract/    photo reading, website reading, and the Google Places lookups
packages/mcp/        tool definitions shared by server and tests (M2)
eval/                website-live.ts (try the website reader on real gyms); scoring script (M4)
```

## Equipment taxonomy

`packages/taxonomy/equipment.json` is the schema everything else hangs off: 153 items in 8
categories. Each item has a stable snake_case `id`, a display `name`, `aliases`, a `countable`
flag, optional `attributes` (an `enum` such as plate type, or a `range` such as dumbbell kg) and
`muscle_groups`. An id, name or alias may belong to only one item, so any term a person types
resolves to at most one piece of equipment. Run `pnpm taxonomy:validate` after every edit.

## Website reading

When a Google Maps link is pasted into `/add`, the gym's own website is read without being asked:
there is no button. It runs once per link, a moment after the typing stops, and reports under the
link field. It needs both keys: the website's address comes from the gym's Google Maps listing, and
Claude reads the pages. A gym with no website on its listing costs one Places request and no model call. The
address and the page text are used for the one request and not stored; the ticked items are the
gym's own published facts, confirmed by the contributor before anything is saved.

Many gyms are branches of a chain, and a chain's website describes many gyms. Four things keep the
reader on the right branch:

1. **Google's link is per branch.** For a chain, the listing's website is normally that branch's own
   page (checked for PureGym, Anytime Fitness, Cult and Planet Fitness).
2. **It does not wander.** From a page deep in a site, only that page's own sub-pages are followed:
   the pages around a branch page are the chain's general pages and sister branches, which can
   share the same area name. From a front door, the link naming the branch's area is followed, plus
   pages about equipment or facilities. At most three pages are read.
3. **The model judges scope first.** It answers `this_location`, `whole_chain`, `other_location` or
   `unclear`, and lists nothing unless it is this location. Brand-wide marketing on a general page
   is not attributed to a branch.
4. **The pages must back it up.** `this_location` stands only if the pages carry the branch's
   postcode, phone number, street or area as Google has them. Otherwise nothing is ticked.

The form then says which page was read and quotes what tied it to the branch, so the contributor
can see for themselves. Items from a website are tagged "from website" and capped at 0.7
confidence; a count is kept only when the page states one.

Because the server fetches an address it was handed, each address and each redirect hop is checked
before it is fetched: `http` or `https` on the standard ports, an ordinary host name (no IP
addresses, no internal names), resolving only to public IP addresses. The reader identifies itself
as `GYMmdBot`, obeys `robots.txt`, stops reading a page at 1.5 MB, and gives up after 10 seconds.
Sites behind bot protection answer 403 and are reported as "could not be opened". Sites that draw
everything with JavaScript yield no text and are reported the same way.

A website read counts against `PHOTO_READS_PER_DAY` and is recorded in `extraction_runs`.

`node eval/website-live.ts "<gym name and place>"` runs the reader against a real gym and prints
which pages it fetched, what tied them to the branch and what the model listed.
`node eval/website-live.ts fixtures` runs made-up chain pages through the model.

## Google Maps rating and hours

With `GOOGLE_MAPS_API_KEY` set, a gym's page shows its Google rating, review count, whether it is
open now and today's hours, with a link to its reviews on Google Maps. The browser asks
`/api/gyms/<slug>/google` after the page loads; the page itself never waits on Google.

- **Nothing is stored.** Google allows keeping the place id and nothing else, so every view is a
  fresh request and the rating and hours are not part of `GYM.md`.
- **One paid request per view.** Place Details when the gym's place id is known, otherwise a Text
  Search for its name and address. Both bill as Places "Enterprise" requests (rating and opening
  hours are Enterprise fields). Review text is not requested: it bills at a higher rate and comes
  with author-attribution rules.
- **Capped.** `PLACE_LOOKUPS_PER_DAY` (default 100) stops lookups for the rest of the UTC day once
  reached; the count is kept in `daily_counters`. Requests that a browser marks as coming from
  another site are refused.
- **Wrong matches are dropped.** A text search always returns its best guess. If the place Google
  finds does not carry the first distinctive word of the gym's name, nothing is shown.
- **Peak times are not available.** Google shows a "popular times" chart in Maps but does not offer
  it through the Places API. The form's own "Peak times" field is what a gym page shows.

Tested against the real service on 12 December 2026, by place id and by name search, in a browser
at 375 and 1200 pixels wide.

## Database

The schema is `packages/db/src/schema.ts` and the generated SQL is in `packages/db/migrations/`.
`equipment_id` columns hold taxonomy ids; the taxonomy is a file, so there is no foreign key.
Radius search uses a PostGIS index over `lat` and `lng`.

The schema started from the original plan's table list, plus these additions. `lat` and `lng` are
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
| `submission_id` optional | `extraction_runs` | A photo read that pre-ticks a form belongs to no submission yet |
| table `daily_counters` | new | How many times a paid outside service was called today, so a daily cap holds across servers |

## Licence and earlier version

The code is under the [MIT License](LICENSE). Gym records are offered under [CC0 1.0](gyms/LICENSE).

This app replaces the first version of the repository, a static directory built from Markdown
files with GitHub issue forms. Its two gym records are kept, in their original format, under
`gyms/gb/` and `gyms/us/`; they are not loaded into the app's database yet.
