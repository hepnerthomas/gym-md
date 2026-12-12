'use client';

import { useEffect, useState } from 'react';
import type { PlaceSummary } from '@gymmd/extract';

const count = new Intl.NumberFormat('en');

/**
 * The gym's rating and opening hours, fetched from Google Maps when the page
 * is opened. Shows nothing if Google has no match or cannot be reached: the
 * equipment list is the page, and this is a courtesy beside it.
 */
export function GooglePlace({ slug }: { slug: string }) {
  const [state, setState] = useState<'loading' | 'none' | PlaceSummary>('loading');

  useEffect(() => {
    let current = true;
    fetch(`/api/gyms/${encodeURIComponent(slug)}/google`)
      .then((response) => (response.ok ? (response.json() as Promise<PlaceSummary>) : null))
      .then((place) => current && setState(place ?? 'none'))
      .catch(() => current && setState('none'));
    return () => {
      current = false;
    };
  }, [slug]);

  if (state === 'none') return null;
  if (state === 'loading') return <div className="place place-loading" aria-hidden="true" />;

  const place = state;
  const hasRating = place.rating !== null && place.ratingCount !== null && place.ratingCount > 0;
  const hasHours = place.openNow !== null || place.todayHours !== null;
  if (!hasRating && !hasHours) return null;
  const link = place.reviewsUrl ?? place.mapsUrl;

  return (
    <aside className="place" aria-label="From Google Maps">
      <p className="place-facts">
        {hasRating && (
          <span className="place-rating">
            <strong>{place.rating?.toFixed(1)}</strong>
            <span aria-hidden="true"> ★</span>
            <span className="visually-hidden"> out of 5</span>
            <span className="place-count">
              {' '}
              from {count.format(place.ratingCount ?? 0)} {place.ratingCount === 1 ? 'review' : 'reviews'}
            </span>
          </span>
        )}
        {place.openNow !== null && (
          <span className={place.openNow ? 'place-open' : 'place-closed'}>{place.openNow ? 'Open now' : 'Closed now'}</span>
        )}
        {place.todayHours && <span>Today: {place.todayHours}</span>}
      </p>
      <p className="place-source">
        {place.name ? `${place.name} on ` : 'From '}
        <span className="place-google" translate="no">
          Google Maps
        </span>
        {link && (
          <>
            {' · '}
            <a href={link} rel="noopener noreferrer nofollow" target="_blank">
              Read the reviews
            </a>
          </>
        )}
        {hasRating && ' · Google does not verify reviews.'}
      </p>
    </aside>
  );
}
