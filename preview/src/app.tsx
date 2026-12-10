import { useEffect, useState, useSyncExternalStore } from 'react';
import { getEquipment } from '@gymmd/taxonomy';
import { AddGymForm, type Ticked } from '@repo/apps/web/app/add/add-form.tsx';
import { CopyButton } from '@repo/apps/web/app/gyms/[slug]/copy-button.tsx';
import { FilePreview } from '@repo/apps/web/components/file-preview.tsx';
import { GymCard } from '@repo/apps/web/components/gym-card.tsx';
import {
  FILTER_EQUIPMENT,
  FRESHNESS_LABELS,
  VERIFICATION_LABELS,
  formatDate,
} from '@repo/apps/web/lib/site.ts';
import {
  COPY_FOR_CLAUDE_PREAMBLE,
  attributePhrases,
  groupByCategory,
  hoursRows,
  renderGymMarkdown,
} from '@repo/packages/db/src/export.ts';
import { sessionFlag } from './stubs/actions.ts';
import Link from './stubs/link.tsx';
import { countGyms, getRecord, getVersion, listCities, listRecent, listSummaries, subscribe } from './store.ts';

const SITE = 'https://gym-md.tech';

function useRoute(): string {
  const [hash, setHash] = useState(() => window.location.hash.slice(1) || 'home');
  useEffect(() => {
    const onChange = () => {
      setHash(window.location.hash.slice(1) || 'home');
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

export function App() {
  useSyncExternalStore(subscribe, getVersion);
  const route = useRoute();

  let page;
  if (route === 'gyms') page = <GymsPage />;
  else if (route === 'add') page = <AddPage key="new" />;
  else if (route.startsWith('update-')) page = <AddPage key={route} slug={route.slice('update-'.length)} />;
  else if (route.startsWith('gym-')) page = <GymPage key={route} slug={route.slice('gym-'.length)} />;
  else page = <HomePage />;

  return (
    <>
      <p className="preview-bar">
        Preview. The three listed gyms are made-up samples, and gyms you add are saved only in this browser.
      </p>
      <header className="site-header">
        <Link href="/" className="wordmark" aria-label="GYM.md home">
          GYM<span>.md</span>
        </Link>
        <nav aria-label="Main">
          <Link href="/gyms">Gyms</Link>
          <Link href="/add" className="nav-cta">
            Add your gym
          </Link>
        </nav>
      </header>
      <div id="main">{page}</div>
      <footer className="site-footer">
        <p>
          Every list on GYM.md was ticked off by someone who trains there. Equipment moves, so check the date on the
          file.
        </p>
        <p>
          <Link href="/gyms">Gyms</Link> · <Link href="/add">Add your gym</Link>
        </p>
      </footer>
    </>
  );
}

function excerpt(markdown: string, maxLines: number): string {
  const hidden = /^(lat|lng|maps_url|url|contributors|freshness|verification|address): /;
  const lines = markdown.split('\n').filter((line) => !hidden.test(line));
  return lines.length > maxLines ? [...lines.slice(0, maxLines), '…'].join('\n') : lines.join('\n').trimEnd();
}

function HomePage() {
  const total = countGyms();
  const recent = listRecent(3);
  const newest = recent[0] ? getRecord(recent[0].slug) : null;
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
            {total} {total === 1 ? 'gym has' : 'gyms have'} a file so far.
          </p>
        </div>
        {newest && (
          <FilePreview
            filename={`${newest.gym.slug}.md`}
            text={excerpt(renderGymMarkdown(newest), 19)}
            label={`The file for ${newest.gym.name}`}
          />
        )}
      </section>

      <section className="band" aria-labelledby="how-heading">
        <h2 id="how-heading">How it works</h2>
        <ol className="steps">
          <li>
            <h3>Find your gym</h3>
            <p>Search the directory. If your gym is not there, add it: paste its Google Maps link and tick what it has.</p>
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
    </main>
  );
}

function GymsPage() {
  const [draft, setDraft] = useState({ q: '', city: '' });
  const [applied, setApplied] = useState({ q: '', city: '' });
  const [has, setHas] = useState<string[]>([]);
  const gyms = listSummaries({ ...applied, has });
  const filtered = applied.q !== '' || applied.city !== '' || has.length > 0;

  return (
    <main className="page">
      <h1 className="page-title">Gyms</h1>
      <form
        className="search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied({ q: draft.q.trim(), city: draft.city });
        }}
      >
        <label className="field">
          <span>Name or area</span>
          <input
            type="search"
            value={draft.q}
            onChange={(event) => setDraft({ ...draft, q: event.target.value })}
            placeholder="Indiranagar"
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>City</span>
          <select value={draft.city} onChange={(event) => setDraft({ ...draft, city: event.target.value })}>
            <option value="">All cities</option>
            {listCities().map((row) => (
              <option key={row.city} value={row.city}>
                {row.city} ({row.gyms})
              </option>
            ))}
          </select>
        </label>
        <button className="button" type="submit">
          Search
        </button>
      </form>

      <div className="chips" role="group" aria-label="Must have">
        <span className="chips-label">Must have</span>
        {FILTER_EQUIPMENT.map((id) => {
          const on = has.includes(id);
          return (
            <button
              key={id}
              type="button"
              className={on ? 'chip chip-on' : 'chip'}
              aria-pressed={on}
              onClick={() => setHas(on ? has.filter((x) => x !== id) : [...has, id])}
            >
              {getEquipment(id)?.name ?? id}
            </button>
          );
        })}
      </div>

      <p className="result-count" aria-live="polite">
        {gyms.length} {gyms.length === 1 ? 'gym' : 'gyms'}
        {filtered && (
          <>
            {' '}
            match.{' '}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setDraft({ q: '', city: '' });
                setApplied({ q: '', city: '' });
                setHas([]);
              }}
            >
              Clear filters
            </button>
          </>
        )}
      </p>

      {gyms.length > 0 ? (
        <ul className="gym-list">
          {gyms.map((gym) => (
            <GymCard key={gym.slug} gym={gym} />
          ))}
        </ul>
      ) : (
        <div className="empty">
          <p>No gym matches that search.</p>
          <p>
            <Link className="button" href="/add">
              Add your gym
            </Link>
          </p>
        </div>
      )}
    </main>
  );
}

function GymPage({ slug }: { slug: string }) {
  const [published] = useState(() => {
    const hit = sessionFlag.published === slug;
    sessionFlag.published = null;
    return hit;
  });
  const [showRaw, setShowRaw] = useState(false);
  const record = getRecord(slug);
  if (!record) return <NotFound />;

  const { gym } = record;
  const markdown = renderGymMarkdown(record, { siteUrl: SITE });
  const groups = groupByCategory(record.equipment);
  const hours = hoursRows(gym.hoursJson);

  return (
    <main className="page">
      {published && (
        <p className="notice" role="status">
          Published. This is your gym&apos;s file. Copy it into Claude and ask for a workout.
        </p>
      )}
      <p className="crumb">
        <Link href="/gyms">Gyms</Link> / {gym.city}
      </p>
      <h1 className="page-title">{gym.name}</h1>
      <p className="lead">{gym.address}</p>
      <p className="tags">
        <span className={`tag tag-${gym.verification}`}>{VERIFICATION_LABELS[gym.verification]}</span>
        <span className={`tag tag-${gym.freshness}`}>{FRESHNESS_LABELS[gym.freshness]}</span>
        {record.lastVerified && <span className="tag tag-plain">Last checked {formatDate(record.lastVerified)}</span>}
        {record.contributors > 0 && (
          <span className="tag tag-plain">
            {record.contributors} {record.contributors === 1 ? 'contribution' : 'contributions'}
          </span>
        )}
      </p>

      <div className="actions">
        <CopyButton text={`${COPY_FOR_CLAUDE_PREAMBLE}\n\n${markdown}`} />
      </div>
      <p className="actions actions-secondary">
        <button type="button" className="link-button" onClick={() => setShowRaw(!showRaw)} aria-expanded={showRaw}>
          {showRaw ? 'Hide the raw file' : 'Show the raw file'}
        </button>
        <Link href={`/add?gym=${gym.slug}`}>Update this gym</Link>
        {gym.mapsUrl && (
          <a href={gym.mapsUrl} rel="noopener noreferrer nofollow" target="_blank">
            Open in Google Maps
          </a>
        )}
      </p>

      {showRaw ? (
        <div className="file-wide">
          <FilePreview filename={`${gym.slug}.md`} text={markdown.trimEnd()} />
        </div>
      ) : (
        <section className="file file-wide" aria-label="Equipment">
          <p className="file-tab">{gym.slug}.md</p>
          <div className="inventory">
            {groups.map((group) => (
              <section key={group.label} className="inventory-group">
                <h2>{group.label}</h2>
                <ul>
                  {group.items.map((item) => {
                    const notes = attributePhrases(item.equipmentId, item.attributes);
                    if (item.verification === 'unverified') notes.push('unverified');
                    if (item.disputed) notes.push('count disputed');
                    return (
                      <li key={item.equipmentId}>
                        <span className="inventory-name">{item.name}</span>
                        {notes.length > 0 && <span className="inventory-notes">{notes.join(' · ')}</span>}
                        {item.countable && (
                          <span className="inventory-count">{item.countUnknown ? '?' : `×${item.count}`}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {hours.length > 0 && (
              <section className="inventory-group">
                <h2>Hours</h2>
                <ul>
                  {hours.map((row) => (
                    <li key={row.day}>
                      <span className="inventory-name">{row.day}</span>
                      <span className="inventory-count">{row.text}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {gym.peakTimes && (
              <section className="inventory-group">
                <h2>Peak times</h2>
                <p className="inventory-text">{gym.peakTimes}</p>
              </section>
            )}
          </div>
        </section>
      )}

      <p className="fineprint">
        Something missing or gone? <Link href={`/add?gym=${gym.slug}`}>Update this gym</Link>.
      </p>
    </main>
  );
}

function AddPage({ slug }: { slug?: string }) {
  if (!slug) {
    return (
      <main className="page">
        <h1 className="page-title">Add your gym</h1>
        <p className="lead">
          Takes about two minutes. Paste the gym&apos;s Google Maps link, tick what it has, and its file is live.
        </p>
        <AddGymForm initial={{}} initialPeakTimes="" />
      </main>
    );
  }
  const record = getRecord(slug);
  if (!record) return <NotFound />;
  const initial: Record<string, Ticked> = {};
  for (const item of record.equipment) initial[item.equipmentId] = { count: item.count, attributes: item.attributes };
  return (
    <main className="page">
      <h1 className="page-title">Update {record.gym.name}</h1>
      <p className="lead">
        This is the gym&apos;s current list. Tick what is new, untick what is gone, fix any counts, then publish.
      </p>
      <AddGymForm
        gym={{ slug: record.gym.slug, name: record.gym.name, city: record.gym.city, address: record.gym.address }}
        initial={initial}
        initialPeakTimes={record.gym.peakTimes ?? ''}
      />
    </main>
  );
}

function NotFound() {
  return (
    <main className="page">
      <h1 className="page-title">No file here</h1>
      <p className="lead">This gym is not in the preview. It may be listed under a different name.</p>
      <p className="actions">
        <Link className="button" href="/gyms">
          Search gyms
        </Link>
      </p>
    </main>
  );
}
