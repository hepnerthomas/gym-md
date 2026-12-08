'use strict';

const search = document.querySelector('#filter');
if (search) {
  const listings = [...document.querySelectorAll('[data-search]')];
  const summary = document.querySelector('#result-count');
  const empty = document.querySelector('#empty');
  const fold = value => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[-–—]+/g, ' ');
  const update = () => {
    const terms = search.value.trim().split(/\s+/).map(fold).filter(Boolean);
    let matches = 0;
    for (const listing of listings) {
      const text = fold(listing.dataset.search);
      listing.hidden = !terms.every(term => text.includes(term));
      if (!listing.hidden) matches++;
    }
    summary.textContent = terms.length
      ? `${matches} of ${listings.length} locations`
      : `${matches} ${matches === 1 ? 'location' : 'locations'}`;
    empty.hidden = matches !== 0;
  };
  search.addEventListener('input', update);
  document.querySelector('[data-search-box]').hidden = false;
  update();
}

const copy = document.querySelector('[data-copy]');
if (copy) {
  const raw = document.querySelector('#markdown').content.textContent;
  const status = document.querySelector('#copy-status');
  copy.hidden = false;
  copy.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(raw);
      status.textContent = 'Copied. Paste the equipment list into your workout planner.';
    } catch {
      status.textContent = 'Copy is unavailable here. Open “View raw file” to select and copy the text.';
    }
  });
}
