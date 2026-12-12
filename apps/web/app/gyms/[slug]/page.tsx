import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  COPY_FOR_CLAUDE_PREAMBLE,
  attributePhrases,
  coverageOf,
  getDb,
  getGymRecord,
  groupByCategory,
  hoursRows,
  renderGymMarkdown,
  whereLine,
} from '@gymmd/db';
import { FRESHNESS_LABELS, VERIFICATION_LABELS, formatDate, requestOrigin, siteUrl } from '@/lib/site';
import { AiLinkButton } from '@/components/ai-link';
import { CopyButton } from './copy-button';
import { GooglePlace } from './google-place';

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const record = await getGymRecord(getDb(), slug);
  if (!record) return { title: 'Gym not found' };
  return {
    title: `${record.gym.name}, ${record.gym.city}`,
    description: `Equipment at ${record.gym.name}: ${record.equipment.length} items, ready to copy into Claude.`,
    // The same record as a plain file, for an assistant that was handed this page's address.
    alternates: {
      types: {
        'text/markdown': [{ url: `/gyms/${record.gym.slug}.md`, title: `${record.gym.name} as GYM.md` }],
        'application/json': [{ url: `/gyms/${record.gym.slug}.json`, title: `${record.gym.name} as JSON` }],
      },
    },
  };
}

export default async function GymPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const record = await getGymRecord(getDb(), slug);
  if (!record) notFound();

  const { gym } = record;
  const published = (await searchParams).published !== undefined;
  const coverage = coverageOf(record);
  const origin = await requestOrigin();
  const markdown = renderGymMarkdown(record, { siteUrl: siteUrl() });
  const groups = groupByCategory(record.equipment);
  const hours = hoursRows(gym.hoursJson);

  // The record in schema.org terms, for search engines and for programs that read structured data.
  const structured = {
    '@context': 'https://schema.org',
    '@type': 'ExerciseGym',
    name: gym.name,
    url: `${siteUrl()}/gyms/${gym.slug}`,
    address: { '@type': 'PostalAddress', streetAddress: gym.address || undefined, addressLocality: gym.city },
    ...(gym.lat !== null && gym.lng !== null ? { geo: { '@type': 'GeoCoordinates', latitude: gym.lat, longitude: gym.lng } } : {}),
    ...(gym.mapsUrl ? { hasMap: gym.mapsUrl } : {}),
    amenityFeature: record.equipment.map((item) => ({
      '@type': 'LocationFeatureSpecification',
      name: item.name,
      value: item.countable && !item.countUnknown ? item.count : true,
    })),
  };

  return (
    <main className="page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structured).replace(/</g, '\\u003c') }} />
      {published && (
        <p className="notice" role="status">
          {coverage === 'checked'
            ? 'Published. This is your gym’s file. Copy it into Claude and ask for a workout.'
            : 'Published as a first draft. Check the list below and correct anything that is wrong or missing.'}
        </p>
      )}

      <p className="crumb">
        <Link href="/gyms">Gyms</Link> / {gym.city}
      </p>
      <h1 className="page-title">{gym.name}</h1>
      <p className="lead">{whereLine(gym)}</p>
      <p className="tags">
        <span className={`tag tag-${gym.verification}`}>{VERIFICATION_LABELS[gym.verification]}</span>
        <span className={`tag tag-${gym.freshness}`}>{FRESHNESS_LABELS[gym.freshness]}</span>
        {record.lastVerified && <span className="tag tag-plain">{coverage === 'checked' ? 'Last checked' : 'Read'} {formatDate(record.lastVerified)}</span>}
        {record.contributors > 0 && (
          <span className="tag tag-plain">
            {record.contributors} {record.contributors === 1 ? 'contribution' : 'contributions'}
          </span>
        )}
      </p>
      {process.env.GOOGLE_MAPS_API_KEY && <GooglePlace slug={gym.slug} />}

      {coverage !== 'checked' && (
        <aside className="limited" aria-label="How complete this list is">
          <p className="limited-title">{coverage === 'public_only' ? 'Limited listing' : 'Unchecked listing'}</p>
          {coverage === 'public_only' ? (
            <p>
              This list only covers what is visible in the gym&apos;s public Google Maps photos and on its website.
              Those show a small part of the floor, so the gym certainly has more than is listed here. Nobody who
              trains there has checked it yet.
            </p>
          ) : (
            <p>
              This list was read from a member&apos;s photos and nobody has checked it yet. Items and counts may be
              off, and anything out of shot is missing.
            </p>
          )}
          <p>
            Train here? <Link href={`/add?gym=${gym.slug}`}>Add what is missing</Link>.
          </p>
        </aside>
      )}

      <div className="actions">
        <CopyButton text={`${COPY_FOR_CLAUDE_PREAMBLE}\n\n${markdown}`} />
      </div>
      <div className="actions actions-ai">
        <AiLinkButton
          quiet
          text={`This is the equipment at my gym, ${gym.name}: ${origin}/gyms/${gym.slug}.md (how to read it: ${origin}/llms.txt). Plan my workouts around it. `}
        />
      </div>
      <p className="actions actions-secondary">
        <a href={`/gyms/${gym.slug}.md`} download={`${gym.slug}.md`}>
          Download GYM.md
        </a>
        <Link href={`/add?gym=${gym.slug}`}>Update this gym</Link>
        {gym.mapsUrl && (
          <a href={gym.mapsUrl} rel="noopener noreferrer nofollow" target="_blank">
            Open in Google Maps
          </a>
        )}
      </p>

      <section className="file file-wide" aria-label="Equipment">
        <p className="file-tab">
          <a href={`/gyms/${gym.slug}.md`}>{gym.slug}.md</a>
        </p>
        <div className="inventory">
          {groups.length === 0 && <p className="empty">No equipment recorded yet.</p>}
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
                        <span className="inventory-count" aria-label={item.countUnknown ? 'count unknown' : `${item.count}`}>
                          {item.countUnknown ? '?' : `×${item.count}`}
                        </span>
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

      <p className="fineprint">
        Something missing or gone? <Link href={`/add?gym=${gym.slug}`}>Update this gym</Link>. The raw file is at{' '}
        <a href={`/gyms/${gym.slug}.md`}>/gyms/{gym.slug}.md</a> and{' '}
        <a href={`/gyms/${gym.slug}.json`}>.json</a>.
      </p>
    </main>
  );
}
