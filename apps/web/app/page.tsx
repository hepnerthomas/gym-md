import Link from 'next/link';
import { connection } from 'next/server';
import { countGyms, getDb, getGymRecord, listRecentGyms, renderGymMarkdown } from '@gymmd/db';
import { FilePreview } from '@/components/file-preview';
import { GymCard } from '@/components/gym-card';
import { requestOrigin } from '@/lib/site';

const SAMPLE = `---
slug: your-city-your-gym
name: "Your gym"
city: "Your city"
last_verified: 2026-12-09
---

# Your gym

## Free weights

- Dumbbells (2.5–40 kg) — verified 2026-12-09
- Olympic barbell x6 — verified 2026-12-09

## Racks and benches

- Squat rack x3 (power rack) — verified 2026-12-09
…`;

/** The top of a real file: a few frontmatter keys, then the first sections. */
function excerpt(markdown: string, maxLines: number): string {
  const hidden = /^(lat|lng|maps_url|url|contributors|freshness|verification|address): /;
  const lines = markdown.split('\n').filter((line) => !hidden.test(line));
  return lines.length > maxLines ? [...lines.slice(0, maxLines), '…'].join('\n') : lines.join('\n').trimEnd();
}

export default async function HomePage() {
  await connection();
  const site = await requestOrigin();
  const db = getDb();
  const [total, recent] = await Promise.all([countGyms(db), listRecentGyms(db, 3)]);
  const newest = recent[0] ? await getGymRecord(db, recent[0].slug) : null;

  return (
    <main>
      <section className="hero">
        <div className="hero-copy">
          <h1>
            Every gym needs a <span className="hero-file">GYM.md</span>
          </h1>
          <p className="lead">
            One file that lists what is actually on the gym floor: the racks, the machines, how heavy the dumbbells
            go. Paste it into Claude and the workout it writes is one you can do at your gym.
          </p>
          <p className="actions">
            <Link className="button" href="/gyms">
              Find a gym
            </Link>
            <Link className="button button-quiet" href="/add">
              Add your gym
            </Link>
          </p>
          <p className="hero-count">
            {total === 0
              ? 'No gyms listed yet. Yours can be the first.'
              : `${total} ${total === 1 ? 'gym has' : 'gyms have'} a file so far.`}
          </p>
        </div>
        {newest ? (
          <FilePreview
            filename={`${newest.gym.slug}.md`}
            text={excerpt(renderGymMarkdown(newest), 19)}
            label={`The file for ${newest.gym.name}`}
          />
        ) : (
          <FilePreview filename="your-city-your-gym.md" text={SAMPLE} label="A sample gym file" />
        )}
      </section>

      <section className="band" aria-labelledby="how-heading">
        <h2 id="how-heading">How it works</h2>
        <ol className="steps">
          <li>
            <h3>Find your gym</h3>
            <p>Search the directory. If your gym is not there, add it: paste its Google Maps link, and add photos if you have them.</p>
          </li>
          <li>
            <h3>Copy its file into Claude</h3>
            <p>Every gym page has a Copy for Claude button. It copies the whole equipment list in one go.</p>
          </li>
          <li>
            <h3>Ask for a workout</h3>
            <p>Claude plans around the equipment in the file, so no exercise needs a machine your gym does not have.</p>
          </li>
        </ol>
      </section>

      <section className="band" aria-labelledby="ai-heading">
        <h2 id="ai-heading">Or give your AI the link</h2>
        <p className="band-lead">
          Paste <code>{site}</code> into Claude or ChatGPT and say what you need: “Find me a gym in Koramangala with a
          hack squat and a sauna.” The whole directory is written to be read by an assistant, so it can look through
          every gym for you.
        </p>
        <p className="fineprint">
          For assistants: start at <a href="/llms.txt">{site}/llms.txt</a>. Every gym and what it has is in{' '}
          <a href="/gyms.md">{site}/gyms.md</a>.
        </p>
      </section>

      {recent.length > 0 && (
        <section className="band" aria-labelledby="recent-heading">
          <div className="band-head">
            <h2 id="recent-heading">Recently added</h2>
            <Link href="/gyms">All gyms</Link>
          </div>
          <ul className="gym-list">
            {recent.map((gym) => (
              <GymCard key={gym.slug} gym={gym} />
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
