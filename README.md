# GymMD

GymMD turns photos and videos of a gym into a structured equipment inventory and serves every
gym's inventory through an MCP server, so Claude can find a gym with the right equipment and plan
around what is actually there.

## Status

The launch version is built: a directory of gyms, a page and a `GYM.md` file per gym with a Copy
for AI button, and a form where anyone adds a gym by pasting its Google Maps link. There are no
accounts.

With both keys set, the link is all the form asks for (see "Adding a gym"). Without keys the site
still runs: the form then asks for the gym's name and city and a ticked checklist.

Not built yet, from the original plan: the whole-city bootstrap, the MCP server, and gym claims. Video is read
as still frames taken in the browser, not on a server.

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
| `/gyms` | Directory: a Copy for AI button, and search by name, area and city. Equipment filters are for assistants (`?has=` still works) and are not shown to people |
| `/gyms/<slug>` | A gym's equipment, a Copy for AI button (a sentence with the link to the gym's file), Download GYM.md, Update this gym, and its live Google Maps rating and hours when a Google key is set |
| `/gyms/<slug>.md`, `/gyms/<slug>.json` | The raw file and its JSON form |
| `/add` | Add a gym from its Google Maps link; `/add?gym=<slug>` updates one with the checklist, starting from its current list |
| `/taxonomy.json`, `/sitemap.xml` | The equipment list and the sitemap |

## For AI assistants

The site is meant to be handed to an assistant as a link: "here is gym-md.tech, find me a gym in
Koramangala with a hack squat and a sauna". An assistant can usually fetch only addresses it has
been shown, so everything it needs is plain text with full links, reachable from any page.

| Address | What it is |
| --- | --- |
| `/llms.txt` | The guide, read first: what the site is, which addresses to fetch, and how far each kind of list can be trusted |
| `/gyms.md`, `/gyms.json` | Every gym with its area, how its list was made, and everything it has. Takes `?city=`, `?has=<id>,<id>` and `?q=`. Once more than 150 gyms are listed, the address with nothing to narrow it answers with the cities and a link to each city's gyms, because the whole directory is more than an assistant can read at once |
| `/gyms/<slug>.md`, `.json` | One gym in full, with dates and notes. Ends with links back to the index and the guide |
| `/taxonomy.md`, `/taxonomy.json` | The equipment vocabulary: ids, names, other names |

How an assistant finds these: every page's footer says where to start, every page's `<head>` has a
`rel="alternate" type="text/markdown"` link, a request with `Accept: text/markdown` for `/`,
`/gyms` or a gym's page gets the markdown instead of HTML, `robots.txt` welcomes crawlers, and the
sitemap lists the text pages. Gym pages also carry schema.org `ExerciseGym` data.

Links in these pages use the address the request came in on, so they work the same on the site's
own domain and on the host's address.

The guide is firm about one thing: a list marked PARTIAL was read from public photos and leaves
out most of the gym, so an assistant must not rule a gym out, or tell someone it lacks equipment,
because of what such a list does not show.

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

## Adding a gym

With `ANTHROPIC_API_KEY` and `GOOGLE_MAPS_API_KEY` set, `/add` has two fields: the gym's Google Maps
link, and an optional picker for photos or a walk-through video. Pressing **Publish gym** does the
rest in one request (`POST /api/pretick`, source `auto`):

1. **Find the place.** One Places Text Search for the name in the link. When the link carries
   Google's number for the place, the result with that number is used, so a sister branch is never
   picked by mistake; if the place is not among the results, nothing is read.
2. **Stop if it is listed.** A gym with that place id already exists: the form links to it.
3. **Read, in parallel.** The gym's own website, text and pictures (see "Website reading"), and
   photos: the contributor's if they added any, otherwise up to 10 of the gym's public Google Maps
   photos.
4. **Publish, or hand over.** Three or more items found: the gym is published as it stands, with
   the name (tidied of search padding), city and area taken from its Google Maps listing. Fewer: the
   checklist appears with what was found ticked, and the person finishes it by hand.

A list published this way has not been checked by a person, and says so:

| How the list was made | `verification` | `coverage` in the file | On the gym's page |
| --- | --- | --- | --- |
| Website and public Maps photos only | `unverified` | `public_only` | "Limited listing": covers only what public photos show; the gym has more |
| Contributor's own photos or video | `unverified` | `unchecked_photos` | "Unchecked listing": items and counts may be off |
| Ticked or corrected by a person | `member_verified` | (none) | no flag |

The `GYM.md` file carries the same note, so that whoever plans a workout from it treats a missing
item on a partial list as unknown, not as absent. The first person to update the gym with the
checklist replaces the read list, and the flag goes.

Public photos establish that something is there, never how many: those items have no count. Items
from the contributor's own photos keep the counts the model saw.

Videos are not uploaded. The browser takes still frames from the video (spread evenly through it)
and sends those with any photos, at most 12 pictures per read, each shrunk to 1280 pixels.

What one publish costs, at list prices in December 2026: one Places search and up to ten Places
photos (about 10 cents beyond the free monthly allowance), a read of those photos by
`claude-haiku-5-5` (about half a cent), and a website read (6 to 8 cents for its text with
`claude-opus-5-5`, well under a cent for its pictures). `PHOTO_READS_PER_DAY` (default 100) caps
model reads site-wide; a publish uses up to three.

Two settings choose the models. `PUBLIC_PHOTO_MODEL` (default `claude-haiku-5-5`) reads public
photos: a gym's Google Maps photos and its website's pictures. `EXTRACTION_MODEL` (default
`claude-opus-5-5`) reads a contributor's own photos and a website's text. One comparison on the same
ten Maps photos of a real gym, 12 December 2026: Opus listed 11 items for 20.5 cents, Sonnet 9 for
10.6 cents, Haiku 7 for 0.6 cents; Haiku missed two items the other two both rated highly.
`node eval/compare-models.ts <maps link>` repeats it for any gym.

The gym's name, city and area are stored from its Google Maps listing, and every gym page links
back to the gym on Google Maps.

## Photo reading

How photos are read, whichever way they arrive. Besides the publish flow above, the checklist form
(updating a gym, or adding one where too little was found) has a "Start from photos or a video"
step that ticks boxes for the person to correct.

| Key in `.env` | What it turns on |
| --- | --- |
| `ANTHROPIC_API_KEY` | Contributors' own photos and videos are read, up to 12 pictures at a time. The browser shrinks them first; the server holds them in memory for one model call and does not keep them. |
| `GOOGLE_MAPS_API_KEY` (plus the above) | Publishing from the Maps link alone: the place lookup, the gym's public Google Maps photos, and its website. |

How it works (`packages/extract`): photos go to Claude in batches of 8 with the full taxonomy, and
the model must answer in a fixed JSON shape whose equipment ids are limited to the taxonomy. Sightings
are merged across photos: the count is the most seen in any one photo, never the sum. Items the model
is less than 0.4 sure of are left unticked. A batch that returns an unusable answer is retried once.

For Google Maps photos stricter rules apply: they only show that something is
there, so no count is kept and confidence is capped at 0.6. The photos are downloaded into memory
for the one model call and then dropped: they are never written to disk, stored or served by this
site.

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

Part of publishing a gym from its Maps link: the gym's own website is read for what it says it has,
and its pictures of the gym are read like any other public photo. The website's address comes from
the gym's Google Maps listing. A gym with no website on its listing costs nothing extra. The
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

Items from a website's text are capped at 0.7 confidence, and a count is kept only when the page
states one.

The same care applies to the site's pictures. A chain's branch page mixes the branch's own photos
with stock pictures shown on every branch's page, so on a branch page only pictures tied to the
branch are read: those whose address or description carries the branch's area, postcode, or a
distinctive part of the page's own address (the club number in `.../locations/bengaluru-in-1216`
matches `.../club-photos/IN-1216/floor.jpg`). On a single gym's own site every picture is a
candidate. Logos, icons, portraits, video files and anything under 25 KB are skipped, at most six
pictures are read, and only once the text has shown the pages to be about this branch.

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

## Bulk import

`/api/bootstrap` lists a city's best-known gyms from what is public about them, with nobody filling
in the form. It is off unless `BOOTSTRAP_TOKEN` is set (20 characters or more), and every request
must carry `token=<that value>`; without it the address answers 404.

| Request | What it does |
| --- | --- |
| `?action=discover&city=Bengaluru&areas=Koramangala,Indiranagar&limit=120` | Searches Google Maps for gyms in the city and in each area (20 results a search), drops closed places, places that are not mainly gyms (equipment shops, members' clubs) and ones with no photos, and puts the most reviewed ones not yet listed on the city's work list. Add `prune=1` to also take waiting gyms off the list that the search no longer returns. |
| `?action=run&city=Bengaluru&n=8&target=100` | Takes the next gyms off the list and reads each one's Maps photos and website, exactly as "Publish gym" does. It answers at once and keeps working, four gyms side by side. It stops taking gyms once `target` are listed. Add `chain=1` and it carries on by itself until then, so one request does a whole city. |
| `?action=add&city=Bengaluru&names=Aurum Fitness Koramangala\|Another Gym` | Lists gyms asked for by name, however few reviews they have. Each name is looked up on Google Maps with the city added; the answer says which place was matched. |
| `?action=status&city=Bengaluru` | Counts by state, what was listed or skipped and why, and what the model reads cost. |
| `?action=requeue&city=Bengaluru` | Looks up again, and puts back on the list, gyms an earlier run gave up on because not one photo could be read (the model was out of credit, say). |
| `?action=gather&city=Bengaluru` | Puts gyms an earlier run filed under a village's name (Google's locality for some outskirts) back under the city. New imports already use the city that was searched. |
| `?action=rename&city=Bengaluru&slug=...&name=...&area=...` | Corrects the name, and optionally the area, of a gym the import listed. |
| `?action=remove&city=Bengaluru&slug=...` | Takes down a listing the import made by mistake. Only works on a gym the import listed and nobody has checked since. |

A gym is listed only when at least three items were found; otherwise it is marked `too_little` and
left out. Every gym listed this way is `unverified`, carries the Limited listing flag and has
`coverage: public_only` in its file. "Most reviewed" stands in for "top": Google publishes no
ranking. A row left half-read by a request that died is picked up again after ten minutes.

If not one of a gym's photos can be read, that is the model or Google not answering, not a gym with
little to show: the gym goes back on the list (three tries at most), and after three such gyms in a
row the run stops and leaves the rest of the city waiting, rather than working through it for nothing.

Model reads made by the import are recorded with `origin = 'bootstrap'` and do not use up
`PHOTO_READS_PER_DAY`. The import reads website text with `PUBLIC_PHOTO_MODEL` rather than the main
model, unless `WEBSITE_TEXT_MODEL` names another; on the five test pages in `eval/website-live.ts`
Haiku judged which branch a page belongs to the same way Opus did. Google charges for each search
and each photo fetched; the model cost is in `status`, the Google cost is on your Google Cloud bill.

## Google Maps rating and hours

With `GOOGLE_MAPS_API_KEY` set, a gym's page shows its Google rating, review count, whether it is
open now and today's hours, with a link to its reviews on Google Maps. The browser asks
`/api/gyms/<slug>/google` after the page loads; the page itself never waits on Google.

- **Nothing is stored.** Every view is a fresh request, so the rating and hours are always current,
  and they are not part of `GYM.md`.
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
| `unreviewed` publish (no column) | `gyms`, `gym_equipment` | A list read and published without a person checking it is stored as `unverified`, with the reader's confidence and `count_unknown` per item; `address` may be empty |
| table `daily_counters` | new | How many times a paid outside service was called today, so a daily cap holds across servers |

## Licence and earlier version

The code is under the [MIT License](LICENSE). Gym records are offered under [CC0 1.0](gyms/LICENSE).

This app replaces the first version of the repository, a static directory built from Markdown
files with GitHub issue forms. Its two gym records are kept, in their original format, under
`gyms/gb/` and `gyms/us/`; they are not loaded into the app's database yet.
