'use client';

import Link from 'next/link';
import { startTransition, useActionState, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  equipment,
  type Attributes,
  type Category,
  type EquipmentItem,
} from '@gymmd/taxonomy';
import type { PhotoReading, PretickResponse } from '@/lib/photo-reading';
import { publishGym, type AddGymState } from './actions';
import { PhotoPanel } from './photo-panel';
import { WebsiteRead } from './website-read';

export interface Ticked {
  count: number;
  attributes: Attributes;
}

interface Props {
  /** Set when updating a listed gym; its name and place are fixed. */
  gym?: { slug: string; name: string; city: string; address: string };
  initial: Record<string, Ticked>;
  initialPeakTimes: string;
  /** Which photo-reading options this site has keys for. Omitted where there are none. */
  photoReading?: PhotoReading;
}

/** Below this the model only thinks it sees the item, so the box is left for the person. */
const TICK_CONFIDENCE = 0.4;

const INITIAL_STATE: AddGymState = { problems: [] };
const DEFAULT_OPEN: Category[] = ['free_weights', 'racks_benches'];
const words = (value: string): string => value.replaceAll('_', ' ');

export function AddGymForm({ gym, initial, initialPeakTimes, photoReading }: Props) {
  const [state, action, pending] = useActionState(publishGym, INITIAL_STATE);
  const [fields, setFields] = useState({ name: '', city: '', address: '', mapsLink: '', peakTimes: initialPeakTimes });
  const [ticked, setTicked] = useState<Record<string, Ticked>>(initial);
  const [filter, setFilter] = useState('');
  // Boxes ticked by photo reading that the person has not touched yet.
  const [suggested, setSuggested] = useState<Map<string, 'photos' | 'website'>>(new Map());
  const [placeId, setPlaceId] = useState('');
  const tickedRef = useRef(ticked);
  tickedRef.current = ticked;
  // Problems from the last attempt are hidden again as soon as the person changes something.
  const [answered, setAnswered] = useState<AddGymState>(INITIAL_STATE);
  const [open, setOpen] = useState<Set<Category>>(
    () => new Set(gym ? CATEGORIES.filter((c) => equipment.some((e) => e.category === c && initial[e.id])) : DEFAULT_OPEN),
  );

  const needle = filter.trim().toLowerCase();
  const groups = useMemo(
    () =>
      CATEGORIES.map((category) => ({
        category,
        all: equipment.filter((item) => item.category === category),
        shown: equipment.filter(
          (item) =>
            item.category === category &&
            (needle === '' ||
              item.name.toLowerCase().includes(needle) ||
              item.aliases.some((alias) => alias.includes(needle))),
        ),
      })),
    [needle],
  );

  const count = Object.keys(ticked).length;
  const payload = JSON.stringify(
    Object.entries(ticked).map(([equipmentId, value]) => ({ equipmentId, count: value.count, attributes: value.attributes })),
  );

  const set = (key: keyof typeof fields) => (event: { target: { value: string } }) =>
    setFields((current) => ({ ...current, [key]: event.target.value }));

  const touched = (id: string) =>
    setSuggested((current) => {
      if (!current.has(id)) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });

  /** Ticks what the photos or website showed, leaving alone anything the person already ticked. */
  function applyPhotos(result: PretickResponse): number {
    const next = { ...tickedRef.current };
    const added: string[] = [];
    for (const item of result.items) {
      if (item.confidence < TICK_CONFIDENCE || next[item.equipmentId]) continue;
      next[item.equipmentId] = { count: item.count, attributes: item.attributes };
      added.push(item.equipmentId);
    }
    setTicked(next);
    const from = result.source === 'website' ? 'website' : 'photos';
    setSuggested((current) => new Map([...current, ...added.map((id) => [id, from] as const)]));
    setOpen((current) => {
      const categories = new Set(current);
      for (const item of equipment) if (added.includes(item.id)) categories.add(item.category);
      return categories;
    });
    if (result.placeId) setPlaceId(result.placeId);
    return added.length;
  }

  function toggle(item: EquipmentItem, on: boolean) {
    touched(item.id);
    setTicked((current) => {
      const next = { ...current };
      if (on) next[item.id] = { count: 1, attributes: {} };
      else delete next[item.id];
      return next;
    });
  }

  function update(id: string, change: (value: Ticked) => Ticked) {
    touched(id);
    setTicked((current) => (current[id] ? { ...current, [id]: change(current[id]) } : current));
  }

  function setAttribute(id: string, key: string, value: Attributes[string] | undefined) {
    update(id, (current) => {
      const attributes = { ...current.attributes };
      if (value === undefined) delete attributes[key];
      else attributes[key] = value;
      return { ...current, attributes };
    });
  }

  // Submitting through `action=` would reset the form when the server answers, unticking
  // every box after a validation error. Dispatching by hand keeps what the person entered.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  }

  return (
    <form onSubmit={submit} onChange={() => setAnswered(state)} onClick={() => setAnswered(state)}>
      <input type="hidden" name="items" value={payload} />
      {gym && <input type="hidden" name="gym" value={gym.slug} />}
      {placeId && <input type="hidden" name="placeId" value={placeId} />}
      <label className="trap" aria-hidden="true">
        Website
        <input type="text" name="website" tabIndex={-1} autoComplete="off" />
      </label>

      {!gym && (
        <section className="form-section" aria-labelledby="gym-heading">
          <h2 id="gym-heading">The gym</h2>
          <div className="form-grid">
            <label className="field">
              <span>Gym name</span>
              <input name="name" value={fields.name} onChange={set('name')} required maxLength={80} autoComplete="off" />
            </label>
            <label className="field">
              <span>City</span>
              <input name="city" value={fields.city} onChange={set('city')} required maxLength={60} />
            </label>
            <label className="field field-wide">
              <span>Area or address</span>
              <input name="address" value={fields.address} onChange={set('address')} required maxLength={160} />
            </label>
            <label className="field field-wide">
              <span>Google Maps link</span>
              <input
                name="mapsLink"
                type="url"
                inputMode="url"
                value={fields.mapsLink}
                onChange={set('mapsLink')}
                required
                placeholder="https://maps.app.goo.gl/…"
              />
              <span className="field-hint">
                Open the gym in Google Maps, choose Share, then copy the link.
                {photoReading?.maps && ' The gym’s own website is then read for you, and what it names is ticked below.'}
              </span>
            </label>
            <WebsiteRead
              enabled={Boolean(photoReading?.maps)}
              name={fields.name}
              city={fields.city}
              mapsLink={fields.mapsLink}
              onResult={applyPhotos}
            />
          </div>
        </section>
      )}

      {photoReading && (
        <PhotoPanel
          reading={photoReading}
          maps={gym ? null : { name: fields.name, city: fields.city, mapsLink: fields.mapsLink }}
          onResult={applyPhotos}
        />
      )}

      <section className="form-section" aria-labelledby="floor-heading">
        <h2 id="floor-heading">What is on the floor</h2>
        <p>
          Tick everything the gym has. Skip anything you are not sure about: a short list that is right beats a long
          one that is not.
        </p>
        <div className="form-grid">
          <label className="field field-wide">
            <span>Find equipment</span>
            <input
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="hack squat, sled, sauna…"
              autoComplete="off"
            />
          </label>
        </div>

        {groups.map(({ category, all, shown }) => {
          if (shown.length === 0) return null;
          const tickedHere = all.filter((item) => ticked[item.id]).length;
          return (
            <details
              key={category}
              className="category"
              open={needle !== '' || open.has(category)}
              onToggle={(event) => {
                if (needle !== '') return;
                const isOpen = event.currentTarget.open;
                setOpen((current) => {
                  const next = new Set(current);
                  if (isOpen) next.add(category);
                  else next.delete(category);
                  return next;
                });
              }}
            >
              <summary>
                {CATEGORY_LABELS[category]}
                <span className="category-count" data-some={tickedHere > 0}>
                  {tickedHere} of {all.length}
                </span>
              </summary>
              {shown.map((item) => {
                const value = ticked[item.id];
                return (
                  <div key={item.id} className="item" data-on={value !== undefined}>
                    <label className="item-main">
                      <input
                        type="checkbox"
                        checked={value !== undefined}
                        onChange={(event) => toggle(item, event.target.checked)}
                      />
                      <span className="item-name">{item.name}</span>
                      {value && suggested.has(item.id) && <span className="item-tag">from {suggested.get(item.id)}</span>}
                    </label>
                    {value && (item.countable || item.attributes.length > 0) && (
                      <div className="item-controls">
                        {item.countable && (
                          <fieldset>
                            <legend className="trap">How many {item.name}</legend>
                            <span aria-hidden="true">How many</span>
                            <span className="stepper">
                              <button
                                type="button"
                                aria-label={`One fewer ${item.name}`}
                                onClick={() => update(item.id, (v) => ({ ...v, count: Math.max(1, v.count - 1) }))}
                              >
                                −
                              </button>
                              <output aria-live="polite">{value.count}</output>
                              <button
                                type="button"
                                aria-label={`One more ${item.name}`}
                                onClick={() => update(item.id, (v) => ({ ...v, count: Math.min(200, v.count + 1) }))}
                              >
                                +
                              </button>
                            </span>
                          </fieldset>
                        )}
                        {item.attributes.map((def) => {
                          if (def.kind === 'enum') {
                            const current = value.attributes[def.key];
                            return (
                              <label key={def.key}>
                                {words(def.key).replace(/^./, (c) => c.toUpperCase())}
                                <select
                                  value={typeof current === 'string' ? current : ''}
                                  onChange={(event) => setAttribute(item.id, def.key, event.target.value || undefined)}
                                >
                                  <option value="">Not sure</option>
                                  {def.options.map((option) => (
                                    <option key={option} value={option}>
                                      {words(option)}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            );
                          }
                          return (
                            <RangeInput
                              key={def.key}
                              name={item.name}
                              value={value.attributes[def.key]}
                              onChange={(range) => setAttribute(item.id, def.key, range)}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </details>
          );
        })}
        {needle !== '' && groups.every((group) => group.shown.length === 0) && (
          <p className="empty">Nothing matches “{filter.trim()}”. Try another name for it.</p>
        )}
      </section>

      <section className="form-section" aria-labelledby="extra-heading">
        <h2 id="extra-heading">Good to know</h2>
        <div className="form-grid">
          <label className="field field-wide">
            <span>Peak times (optional)</span>
            <input
              name="peakTimes"
              value={fields.peakTimes}
              onChange={set('peakTimes')}
              maxLength={200}
              placeholder="Packed 6 to 9 pm on weekdays"
            />
          </label>
        </div>
      </section>

      {state !== answered && state.problems.length > 0 && (
        <div className="problems" role="alert">
          <p>Not published yet</p>
          <ul>
            {state.problems.slice(0, 8).map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
          {state.existsSlug && (
            <p>
              <Link href={`/add?gym=${state.existsSlug}`}>Update the listed gym</Link>, or add the area to the name
              if this is a different branch.
            </p>
          )}
        </div>
      )}

      <div className="submit-bar">
        <span>
          {count} {count === 1 ? 'item' : 'items'} ticked
        </span>
        <button className="button" type="submit" disabled={pending}>
          {pending ? 'Publishing…' : gym ? 'Publish update' : 'Publish gym'}
        </button>
      </div>
    </form>
  );
}

function RangeInput({
  name,
  value,
  onChange,
}: {
  name: string;
  value: Attributes[string] | undefined;
  onChange: (range: { min: number; max: number } | undefined) => void;
}) {
  const start = typeof value === 'object' ? value : undefined;
  const [min, setMin] = useState(start ? String(start.min) : '');
  const [max, setMax] = useState(start ? String(start.max) : '');

  function push(nextMin: string, nextMax: string) {
    const low = Number(nextMin);
    const high = Number(nextMax);
    const valid = nextMin !== '' && nextMax !== '' && Number.isFinite(low) && Number.isFinite(high) && low >= 0 && low <= high;
    onChange(valid ? { min: low, max: high } : undefined);
  }

  return (
    <fieldset>
      <legend className="trap">{name} weight range in kg</legend>
      <span aria-hidden="true">From</span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        max={500}
        step={0.5}
        value={min}
        aria-label={`Lightest ${name} in kg`}
        onChange={(event) => {
          setMin(event.target.value);
          push(event.target.value, max);
        }}
      />
      <span aria-hidden="true">to</span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        max={500}
        step={0.5}
        value={max}
        aria-label={`Heaviest ${name} in kg`}
        onChange={(event) => {
          setMax(event.target.value);
          push(min, event.target.value);
        }}
      />
      <span aria-hidden="true">kg</span>
    </fieldset>
  );
}
