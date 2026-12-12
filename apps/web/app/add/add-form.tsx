'use client';

import Link from 'next/link';
import { startTransition, useActionState, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  equipment,
  type Attributes,
  type Category,
  type EquipmentItem,
} from '@gymmd/taxonomy';
import { prepareMedia } from '@/lib/media';
import { MAX_PHOTOS, type AutoItem, type AutoReadResponse, type PhotoReading, type PretickResponse } from '@/lib/photo-reading';
import { publishGym, type AddGymState } from './actions';
import { PhotoPanel } from './photo-panel';

export interface Ticked {
  count: number;
  attributes: Attributes;
}

interface Props {
  /** Set when updating a listed gym; its name and place are fixed. */
  gym?: { slug: string; name: string; city: string; address: string };
  initial: Record<string, Ticked>;
  initialPeakTimes: string;
  /** What this site has keys for. Omitted where there are none. */
  photoReading?: PhotoReading;
}

/** The gym the Maps link points at, as its Google Maps listing describes it. */
type Place = AutoReadResponse['place'];

/** Below this the reader only thinks it sees the item, so it is left out. */
const TICK_CONFIDENCE = 0.4;
/** A list shorter than this is not worth publishing unchecked; the person is asked to tick instead. */
const ENOUGH_TO_PUBLISH = 3;

const INITIAL_STATE: AddGymState = { problems: [] };
const DEFAULT_OPEN: Category[] = ['free_weights', 'racks_benches'];
const words = (value: string): string => value.replaceAll('_', ' ');
const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const FROM: Record<AutoItem['from'], string> = { upload: 'your photos', maps: 'Maps photos', website: 'website' };

export function AddGymForm({ gym, initial, initialPeakTimes, photoReading }: Props) {
  const [state, action, pending] = useActionState(publishGym, INITIAL_STATE);
  const [fields, setFields] = useState({ name: '', city: '', address: '', mapsLink: '', peakTimes: initialPeakTimes });
  const [ticked, setTicked] = useState<Record<string, Ticked>>(initial);
  const [filter, setFilter] = useState('');
  // Boxes ticked by a reading that the person has not touched yet, and where each came from.
  const [suggested, setSuggested] = useState<Map<string, string>>(new Map());
  const tickedRef = useRef(ticked);
  tickedRef.current = ticked;
  // Problems from the last attempt are hidden again as soon as the person changes something.
  const [answered, setAnswered] = useState<AddGymState>(INITIAL_STATE);
  const [open, setOpen] = useState<Set<Category>>(
    () => new Set(gym ? CATEGORIES.filter((c) => equipment.some((e) => e.category === c && initial[e.id])) : DEFAULT_OPEN),
  );

  // A new gym needs only its Maps link: "quick" reads everything else on Publish.
  // The checklist is for updating a gym, and for when a reading finds too little to publish.
  const [mode, setMode] = useState<'quick' | 'checklist'>(gym || !photoReading?.auto ? 'checklist' : 'quick');
  const [media, setMedia] = useState<File[]>([]);
  const [stage, setStage] = useState<string | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [notice, setNotice] = useState('');
  // Problems found here, before the server was asked to publish.
  const [local, setLocal] = useState<AddGymState | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  // The server has answered (with problems; success navigates away): the reading is over.
  useEffect(() => setStage(null), [state]);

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

  /** Ticks what a reading found, leaving alone anything the person already ticked. Returns how many boxes that added. */
  function applyRead(items: { equipmentId: string; count: number; attributes: Attributes; confidence: number; from: string }[]): number {
    const next = { ...tickedRef.current };
    const added: [string, string][] = [];
    for (const item of items) {
      if (item.confidence < TICK_CONFIDENCE || next[item.equipmentId]) continue;
      next[item.equipmentId] = { count: item.count, attributes: item.attributes };
      added.push([item.equipmentId, item.from]);
    }
    setTicked(next);
    setSuggested((current) => new Map([...current, ...added]));
    setOpen((current) => {
      const categories = new Set(current);
      for (const item of equipment) if (added.some(([id]) => id === item.id)) categories.add(item.category);
      return categories;
    });
    return added.length;
  }

  const applyPhotos = (result: PretickResponse): number => applyRead(result.items.map((item) => ({ ...item, from: 'photos' })));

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

  /** Too little was found to publish unchecked, or nothing could be read: hand over to the checklist. */
  function toChecklist(found: Place | null, items: AutoItem[], why: string) {
    setStage(null);
    setPlace(found);
    applyRead(items.map((item) => ({ ...item, from: FROM[item.from] })));
    setNotice(why);
    setMode('checklist');
  }

  /**
   * "Publish gym" for a new gym. The link is all there is to go on: the server
   * finds the place, checks it is not listed yet, and reads its website and
   * photos. If that gives a list worth having, it is published as it stands,
   * marked as not yet checked by anyone.
   */
  async function quickPublish() {
    setLocal(null);
    const link = fields.mapsLink.trim();
    if (link === '') {
      setLocal({ problems: ['Paste the Google Maps link for the gym.'] });
      return;
    }
    try {
      let images: Blob[] = [];
      if (media.length > 0) {
        setStage('Preparing your photos and videos.');
        images = (await prepareMedia(media, MAX_PHOTOS)).images;
        if (images.length === 0) {
          setStage(null);
          setLocal({ problems: ['Those files could not be opened on this device. Remove them, or add JPEG or PNG photos.'] });
          return;
        }
      }
      setStage(
        images.length > 0
          ? `Finding the gym, then reading its website and your ${plural(images.length, 'picture', 'pictures')}. This takes about half a minute.`
          : 'Finding the gym, then reading its website and its public photos. This takes about half a minute.',
      );
      const body = new FormData();
      body.set('source', 'auto');
      body.set('mapsLink', link);
      images.forEach((image, index) => body.append('photos', image, `photo-${index}.jpg`));
      const response = await fetch('/api/pretick', { method: 'POST', body });
      const data = (await response.json()) as AutoReadResponse & { error?: string };

      if (response.status === 400 || response.status === 404) {
        setStage(null);
        setLocal({ problems: [data.error ?? 'That link could not be used. Check it and try again.'] });
        return;
      }
      if (!response.ok) {
        toChecklist(null, [], `${data.error ?? 'The gym could not be read just now.'} You can still add it by ticking what it has.`);
        return;
      }
      if (data.existsSlug) {
        setStage(null);
        setLocal({ problems: [`${data.place.name} is already listed.`], existsSlug: data.existsSlug });
        return;
      }

      const usable = data.items.filter((item) => item.confidence >= TICK_CONFIDENCE);
      if (usable.length < ENOUGH_TO_PUBLISH || !data.place.city) {
        const found =
          usable.length === 0
            ? `Nothing about ${data.place.name}'s equipment could be found in public.`
            : `Only ${plural(usable.length, 'thing', 'things')} about ${data.place.name}'s equipment could be found in public.`;
        toChecklist(data.place, usable, `${found} Tick what it has, and it will be listed.`);
        return;
      }

      setStage(`Publishing ${data.place.name}.`);
      const send = new FormData();
      send.set('name', data.place.name);
      send.set('city', data.place.city);
      send.set('address', data.place.area ?? '');
      send.set('mapsLink', link);
      send.set('placeId', data.place.placeId);
      send.set('read', images.length > 0 ? 'member' : 'maps_bootstrap');
      send.set('website', String(new FormData(formRef.current ?? undefined).get('website') ?? ''));
      send.set(
        'items',
        JSON.stringify(
          usable.map(({ equipmentId, count: howMany, attributes, confidence, countUnknown }) => ({
            equipmentId,
            count: howMany,
            attributes,
            confidence,
            countUnknown,
          })),
        ),
      );
      startTransition(() => action(send));
    } catch {
      toChecklist(null, [], 'The gym could not be read just now. Check your connection. You can still add it by ticking what it has.');
    }
  }

  // Submitting through `action=` would reset the form when the server answers, unticking
  // every box after a validation error. Dispatching by hand keeps what the person entered.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === 'quick') {
      void quickPublish();
      return;
    }
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  }

  const forget = () => {
    setAnswered(state);
    setLocal(null);
  };
  const problems = local ?? (state !== answered ? state : null);
  const working = stage !== null || pending;

  return (
    <form ref={formRef} onSubmit={submit} onChange={forget} onClick={forget}>
      <input type="hidden" name="items" value={payload} />
      {gym && <input type="hidden" name="gym" value={gym.slug} />}
      <label className="trap" aria-hidden="true">
        Website
        <input type="text" name="website" tabIndex={-1} autoComplete="off" />
      </label>

      {!gym && mode === 'quick' && (
        <section className="form-section" aria-labelledby="gym-heading">
          <h2 id="gym-heading">The gym</h2>
          <div className="form-grid">
            <label className="field field-wide">
              <span>Google Maps link</span>
              <input
                name="mapsLink"
                type="url"
                inputMode="url"
                value={fields.mapsLink}
                onChange={set('mapsLink')}
                required
                disabled={working}
                placeholder="https://maps.app.goo.gl/…"
              />
              <span className="field-hint">
                Open the gym in Google Maps, choose Share, then copy the link. Its name and area come from the link.
              </span>
            </label>
            <label className="field field-wide">
              <span>Photos or a walk-through video of the gym floor (optional)</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,video/*"
                multiple
                disabled={working}
                onChange={(event) => setMedia([...(event.target.files ?? [])])}
              />
              <span className="field-hint">
                Your own photos give a far fuller list. Without them, the gym&apos;s website and its public Google Maps
                photos are read instead, and those show only part of the floor. Up to {MAX_PHOTOS} pictures are read; a
                video is sampled on your device and not uploaded. Nothing is kept.
              </span>
            </label>
          </div>
        </section>
      )}

      {!gym && mode === 'checklist' && (
        <section className="form-section" aria-labelledby="gym-heading">
          <h2 id="gym-heading">The gym</h2>
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
          {place?.city ? (
            <>
              <p className="adding">
                Adding <strong>{place.name}</strong>, {[place.area, place.city].filter(Boolean).join(', ')}.
              </p>
              <input type="hidden" name="name" value={place.name} />
              <input type="hidden" name="city" value={place.city} />
              <input type="hidden" name="address" value={place.area ?? ''} />
              <input type="hidden" name="placeId" value={place.placeId} />
              <input type="hidden" name="mapsLink" value={fields.mapsLink} />
            </>
          ) : (
            <div className="form-grid">
              <label className="field">
                <span>Gym name</span>
                <input
                  name="name"
                  value={fields.name || (place?.name ?? '')}
                  onChange={set('name')}
                  required
                  maxLength={80}
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span>City</span>
                <input name="city" value={fields.city} onChange={set('city')} required maxLength={60} />
              </label>
              <label className="field field-wide">
                <span>Area (optional)</span>
                <input name="address" value={fields.address} onChange={set('address')} maxLength={160} />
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
                <span className="field-hint">Open the gym in Google Maps, choose Share, then copy the link.</span>
              </label>
              {place && <input type="hidden" name="placeId" value={place.placeId} />}
            </div>
          )}
        </section>
      )}

      {mode === 'checklist' && photoReading?.upload && <PhotoPanel onResult={applyPhotos} />}

      {mode === 'checklist' && (
        <>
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

        </>
      )}

      {problems && problems.problems.length > 0 && (
        <div className="problems" role="alert">
          <p>Not published yet</p>
          <ul>
            {problems.problems.slice(0, 8).map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
          {problems.existsSlug && (
            <p>
              <Link href={`/gyms/${problems.existsSlug}`}>See its page</Link>, or{' '}
              <Link href={`/add?gym=${problems.existsSlug}`}>update its list</Link>.
            </p>
          )}
        </div>
      )}

      {stage && (
        <p className="reading" role="status">
          {stage}
        </p>
      )}

      <div className="submit-bar">
        <span>
          {mode === 'quick'
            ? media.length > 0
              ? `${plural(media.length, 'file', 'files')} to read`
              : 'Reads its website and public photos'
            : `${plural(count, 'item', 'items')} ticked`}
        </span>
        <button className="button" type="submit" disabled={working}>
          {stage !== null && !pending ? 'Reading…' : pending ? 'Publishing…' : gym ? 'Publish update' : 'Publish gym'}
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
