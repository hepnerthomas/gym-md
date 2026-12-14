import Link from 'next/link';
import { connection } from 'next/server';
import { countGyms, getDb, getGymRecord, listRecentGyms, renderGymMarkdown } from '@gymmd/db';
import { FilePreview } from '@/components/file-preview';
import { AiLinkButton } from '@/components/ai-link';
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
  // What the button copies: a sentence for an assistant, pointing at the guide written for it.
  const ask = `Use the gym directory at ${site}/llms.txt to find me a gym, or to plan workouts for the gym I name. Here is what I need: `;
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
            go. Give the link to your AI and it finds the gym that fits you, or plans workouts you can do at yours.
          </p>
          <p className="actions">
            <AiLinkButton text={ask} />
          </p>
          <p className="actions actions-secondary">
            <Link href="/gyms">Browse the gyms</Link>
            <Link href="/add">Add your gym</Link>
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
            <h3>Copy the link</h3>
            <p>
              One link covers every gym here: <code>{site}/llms.txt</code>. The button above copies it with a line
              telling your AI what it is.
            </p>
          </li>
          <li>
            <h3>Tell your AI what you need</h3>
            <p>
              “Find me a gym in Koramangala with a hack squat and a sauna.” “Plan four days a week at my gym.” It
              reads the equipment lists and answers from them, so nothing it suggests needs a machine the gym lacks.
            </p>
          </li>
          <li>
            <h3>Not listed? Add it</h3>
            <p>
              Paste the gym&apos;s Google Maps link, and add photos if you have them. Its list is live in under a
              minute.
            </p>
          </li>
        </ol>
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
