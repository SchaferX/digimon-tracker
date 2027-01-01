// Parts of the page that the tracker (app.js) and the all cards page (database.js) share. Loaded after filters.js and before them.
// Each page has its own: state, pool() = the cards being searched, applyFilters(), openCard(id, artIndex), updateAddress() and TYPING_PAUSE.
const PICTURES = 'https://digimon-images.dcardstracker.workers.dev/'; // online picture storage, see worker/pictures.js
const ON_PC = location.protocol === 'file:' || ['localhost', '127.0.0.1'].includes(location.hostname);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const src = (img) => esc(`${!ON_PC && img.file.startsWith('images/') ? PICTURES : ''}${img.file}?v=${img.v}`);
const colorVars = (c) => { const a = COLORS[c.colors[0]] ?? '#94a3b8'; return `--c1:${a};--c2:${COLORS[c.colors[1]] ?? a}`; };

function storage(key, value) {
  try { return value === undefined ? localStorage.getItem(key) : localStorage.setItem(key, value); } catch { return null; }
}
const tileSize = () => Number(storage('tile')) || 150;

// Keeps the address in step with the page, so it can be shared. Waits a moment, because Safari limits how often it may change.
let addressTimer;
function setAddress(address) {
  clearTimeout(addressTimer);
  addressTimer = setTimeout(() => history.replaceState(null, '', address()), 250);
}

// ---------- filter panel ----------
// It starts small: one filter with its choices, and the names of the others. One press on a name adds that filter to the panel.
// Next to the cards on a wide screen, and a window over the whole screen on a phone. The browser remembers which filters were added.
const FIRST_FILTER = 'type';
const FILTER_ORDER = ['type', 'color', 'level', 'rarity', 'cost', 'dp', 'trait', 'keyword', 'form', 'version', 'note', 'alt', 'limit'];
const PHONE = matchMedia('(max-width: 720px)');
const place = (order, v) => (order?.includes(v) ? order.indexOf(v) : 99); // values nobody expected go last
const labelOf = (k, v) => FACETS[k].names?.[v] ?? v;
const filterName = (k) => FACETS[k]?.label ?? RANGES[k];
/** Every filter that can be in the panel. Those with "own" are shown by the page itself. */
const panelFilters = () => { const all = [...Object.keys(FACETS).filter((k) => !FACETS[k].own), ...Object.keys(RANGES)]; return all.sort((a, b) => place(FILTER_ORDER, a) - place(FILTER_ORDER, b)); };
let addedFilters = (storage('filters') ?? '').split(',').filter(Boolean);
const saveAdded = () => storage('filters', addedFilters.join(','));

/** Every choice there is in these cards. Kept per filter, because it only changes with the cards, and reading all keywords takes a while. */
const choicesIn = remember(() => new Map());
function allChoices(k) {
  const known = choicesIn(pool());
  if (!known.has(k)) known.set(k, [...survey(pool(), noFilters(), [k]).choices.get(k).keys()]);
  return known.get(k);
}
/** The choices of a filter, plus any picked in another set, so a pick never disappears. */
const valuesOf = (k) => [...new Set([...allChoices(k), ...state.filters[k]])];

const filtersHtml = () => `<dialog id="filters" class="filters" aria-label="Filters">
      <div class="filters-top"><h2>Filters</h2><button class="shut" data-panel aria-label="Close filters">×</button></div>
      <div class="chips"></div>
      <div id="sections"></div>
      <div class="done"><button class="primary" data-done></button></div>
    </dialog>`;
const filtersButton = () => `<button id="filters-button" class="filters-button" data-panel aria-expanded="${state.panel}" aria-controls="filters">Filters<span id="filters-count" class="badge"></span></button>`;

function filterSection(k) {
  let body;
  if (k in RANGES) {
    const values = [...new Set([...pool().map((c) => c[k]).filter(Boolean).map(Number), ...state.filters[k].filter((v) => v !== null)])].sort((a, b) => a - b);
    const select = (end, name) => `<label>${name} <select data-range="${k}" data-end="${end}" aria-label="${RANGES[k]} ${name.toLowerCase()}"><option value="">Any</option>${values.map((v) => `<option>${v}</option>`).join('')}</select></label>`;
    body = `<div class="range">${select(0, 'From')}${select(1, 'To')}</div>`;
  } else if (FACETS[k].search) {
    body = `<div class="combo"><input type="text" data-combo="${k}" role="combobox" aria-expanded="false" aria-controls="list-${k}" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Search ${valuesOf(k).length} ${FACETS[k].search}" aria-label="${FACETS[k].label}">
        <div id="list-${k}" class="options" role="listbox" aria-multiselectable="true" aria-label="${FACETS[k].label}" hidden></div></div>
        <div class="picked" data-picked="${k}"></div>`;
  } else {
    const { order } = FACETS[k];
    const values = valuesOf(k).sort((a, b) => place(order, a) - place(order, b));
    body = `<div class="choices">${values.map((v) => `<button data-pick="${k}" value="${esc(v)}">${k === 'color' ? `<i style="--c:${COLORS[v] ?? '#94a3b8'}"></i>` : ''}${esc(labelOf(k, v))}<small></small></button>`).join('')}</div>
      ${k === 'color' ? `<div class="mode" hidden><span>Cards with</span>${[['', 'Any of these'], ['all', 'All of these']].map(([m, l]) => `<button data-mode="${m}">${l}</button>`).join('')}</div>` : ''}`;
  }
  return `<div class="filter" data-filter="${k}" role="group" aria-label="${filterName(k)}" tabindex="-1"><div class="filter-top"><h3>${filterName(k)}</h3>${k === FIRST_FILTER ? '' : `<button data-drop-filter="${k}" aria-label="Remove the filter ${filterName(k)}" title="Remove this filter">×</button>`}</div>${body}</div>`;
}

const shownFilters = () => [...document.querySelectorAll('#sections [data-filter]')].map((el) => el.dataset.filter);
function renderSections() {
  const all = panelFilters();
  const here = (k) => facetOn(state.filters, k) || pool().some((c) => (k in RANGES ? c[k] : FACETS[k].of(c).length));
  if (!pool().some((c) => c.name)) { $('sections').innerHTML = '<p class="muted">No cards are revealed in this set yet, so there is nothing to filter.</p>'; return; }
  addedFilters = [...new Set([...addedFilters.filter((k) => k !== FIRST_FILTER && all.includes(k)), ...activeFilters(state.filters).filter((k) => k !== FIRST_FILTER && all.includes(k))])];
  const scroll = $('filters').scrollTop;
  $('sections').innerHTML = [FIRST_FILTER, ...addedFilters].filter(here).map(filterSection).join('')
    + `<div class="more-filters" role="group" aria-label="Add a filter"><h3>Add a filter</h3><div class="choices">${all.filter((k) => k !== FIRST_FILTER && !addedFilters.includes(k) && here(k)).map((k) => `<button data-show-filter="${k}"><span aria-hidden="true">+</span> ${filterName(k)}</button>`).join('')}</div></div>`;
  $('filters').scrollTop = scroll;
}
function showFilter(k) {
  addedFilters.push(k);
  saveAdded();
  renderSections();
  updatePanel(lastCards);
  const section = document.querySelector(`[data-filter="${k}"]`);
  section.focus({ preventScroll: true });
  section.scrollIntoView({ block: 'nearest' });
}
function dropFilter(k) {
  addedFilters = addedFilters.filter((x) => x !== k);
  saveAdded();
  const used = facetOn(state.filters, k);
  state.filters[k] = noFilters()[k];
  renderSections();
  if (used) applyFilters(); else updatePanel(lastCards);
  document.querySelector(`[data-show-filter="${k}"]`)?.focus({ preventScroll: true });
}

/** Opens or closes the panel. Also called after the page was drawn again, so that it stays the way it was. */
function showFilters(open) {
  const box = $('filters');
  state.panel = open;
  $('filters-button').setAttribute('aria-expanded', open);
  if (open) {
    renderSections();
    updatePanel(lastCards);
    if (!box.open) { if (PHONE.matches) box.showModal(); else box.setAttribute('open', ''); } // not show(), because that moves the keyboard focus
  } else if (box.open) box.close();
  markOpen();
  updateSize();
}
/** Classes for style.css. Not :has(), because then every change on the page would make the browser check all of it again. */
function markOpen() {
  const { open } = $('filters');
  document.querySelector('.results').classList.toggle('with-filters', open);
  document.documentElement.classList.toggle('locked', open && PHONE.matches);
}
document.addEventListener('close', (e) => { // Escape, on a phone
  if (e.target.id !== 'filters' || $('filters').open || !state.panel) return;
  state.panel = false;
  $('filters-button').setAttribute('aria-expanded', false);
  markOpen();
}, true);
PHONE.addEventListener('change', () => { if (!$('filters')?.open) return; $('filters').close(); showFilters(true); });

// ---------- search fields for long lists (traits, keywords) ----------
const MAX_OPTIONS = 50; // draw no more than this, however long the list gets
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); // "ice snow" finds "Ice-Snow"
const comboInput = (k) => document.querySelector(`[data-combo="${k}"]`);

function findOptions(k, text) {
  const counts = survey(pool(), state.filters, [k]).choices.get(k);
  const q = plain(text);
  const order = FACETS[k].order;
  const rank = (v) => (plain(v).startsWith(q) ? 0 : v.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(q)) ? 1 : 2);
  const n = (v) => counts.get(v) ?? 0;
  return valuesOf(k)
    // Without a search, leave out choices that would find nothing.
    .filter((v) => (q ? plain(labelOf(k, v)).includes(q) : n(v) || state.filters[k].includes(v)))
    .map((v) => ({ v, n: n(v), rank: q ? rank(labelOf(k, v)) : 0 }))
    .sort((a, b) => a.rank - b.rank || (order ? place(order, a.v) - place(order, b.v) : b.n - a.n || a.v.localeCompare(b.v)));
}

function openOptions(k, active = null) {
  const input = comboInput(k);
  const box = $(`list-${k}`);
  const found = findOptions(k, input.value);
  const shown = found.slice(0, MAX_OPTIONS);
  const at = shown.findIndex((o) => o.v === active);
  const on = at < 0 && input.value.trim() && shown.length ? 0 : at; // while typing, Enter takes the best match
  const scroll = box.scrollTop;
  box.innerHTML = shown.map((o, i) => `<div role="option" id="${k}-${i}" data-option="${k}" data-value="${esc(o.v)}" aria-selected="${state.filters[k].includes(o.v)}" class="${i === on ? 'on' : ''} ${o.n ? '' : 'none'}"><span>${esc(labelOf(k, o.v))}</span><small>${o.n}</small></div>`).join('')
    + (found.length > shown.length ? `<p>Showing ${shown.length} of ${found.length}. Type to find more.</p>` : found.length ? '' : `<p>No ${FACETS[k].search} found</p>`);
  box.hidden = false;
  box.scrollTop = scroll;
  input.setAttribute('aria-expanded', 'true');
  if (on < 0) input.removeAttribute('aria-activedescendant'); else {
    input.setAttribute('aria-activedescendant', `${k}-${on}`);
    const row = $(`${k}-${on}`); // scroll the list only, not the page
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
  }
  // The panel scrolls too, so make sure that the list is not below its edge
  const below = box.getBoundingClientRect().bottom + 12 - Math.min($('filters').getBoundingClientRect().bottom, document.querySelector('.done').getBoundingClientRect().top || Infinity);
  if (below > 0) $('filters').scrollTop += below;
}
function closeOptions(k) {
  const input = comboInput(k);
  if (!input) return;
  input.value = '';
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  $(`list-${k}`).hidden = true;
}
const activeOption = (k) => $(`list-${k}`).querySelector('.on')?.dataset.value;
function pickOption(k, value) {
  pick(k, value);
  openOptions(k, value);
  comboInput(k).select(); // typing again starts a new search
}
function comboKey(e, k) {
  const input = e.target;
  const open = input.getAttribute('aria-expanded') === 'true';
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!open) return openOptions(k);
    const rows = [...$(`list-${k}`).querySelectorAll('[data-option]')];
    const at = rows.findIndex((row) => row.classList.contains('on'));
    const next = e.key === 'ArrowDown' ? (at + 1) % rows.length : at <= 0 ? rows.length - 1 : at - 1;
    if (rows.length) openOptions(k, rows[next].dataset.value);
  } else if (e.key === 'Enter' && open && activeOption(k) !== undefined) {
    e.preventDefault();
    pickOption(k, activeOption(k));
  } else if (e.key === 'Escape' && open) {
    e.preventDefault();
    closeOptions(k);
  } else if (e.key === 'Backspace' && !input.value && state.filters[k].length) {
    pick(k, state.filters[k].at(-1));
    if (open) openOptions(k);
  }
}

let lastCards = [];
// Updates the panel in place, so the keyboard focus and scroll position stay where they are.
function updatePanel(cards) {
  const f = state.filters;
  lastCards = cards;
  const chips = chipList(f);
  document.querySelectorAll('.chips').forEach((box) => { box.innerHTML = chips.length ? `${chips.join('')}<button class="clear" data-clear="all">Clear all</button>` : ''; });
  $('filters-count').textContent = activeFilters(f).filter((k) => !FACETS[k]?.own).reduce((sum, k) => sum + (k in RANGES ? 1 : f[k].length), 0) || '';
  document.querySelector('[data-done]').textContent = cards.length ? `Show ${cards.length.toLocaleString('en-US')} ${cards.length === 1 ? 'card' : 'cards'}` : 'No cards match';
  if (!state.panel) return; // counting is the slowest part, so it waits until the panel is open
  if (activeFilters(f).some((k) => !FACETS[k]?.own && !shownFilters().includes(k))) renderSections();
  const counts = survey(pool(), f, shownFilters().filter((k) => k in FACETS && !FACETS[k].search)).choices;
  for (const [k, n] of counts) {
    document.querySelectorAll(`[data-pick="${k}"]`).forEach((el) => {
      el.setAttribute('aria-pressed', f[k].includes(el.value));
      el.querySelector('small').textContent = n.get(el.value) ?? 0;
      el.classList.toggle('none', !n.get(el.value));
    });
  }
  document.querySelectorAll('[data-picked]').forEach((box) => { const k = box.dataset.picked; box.innerHTML = f[k].map((v) => `<button data-unpick="${k}" value="${esc(v)}" aria-label="Remove ${esc(labelOf(k, v))}">${esc(labelOf(k, v))}<span aria-hidden="true">×</span></button>`).join(''); });
  document.querySelectorAll('.mode').forEach((el) => { el.hidden = f.color.length < 2; }); // with one color, both mean the same
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.mode === 'all') === f.colorAll));
  document.querySelectorAll('[data-range]').forEach((el) => { el.value = f[el.dataset.range][el.dataset.end] ?? ''; });
  // Only offer what the chosen card types have: a Tamer has no level
  const ofType = f.type.length ? pool().filter(matcher({ ...noFilters(), type: f.type })) : [];
  document.querySelectorAll('[data-show-filter]').forEach((b) => { const k = b.dataset.showFilter; b.hidden = ofType.length > 0 && !ofType.some((c) => (k in RANGES ? c[k] : FACETS[k].of(c).length)); });
  document.querySelectorAll('.more-filters').forEach((el) => { el.hidden = !el.querySelector('button:not([hidden])'); });
}

const MOST_CHIPS = 3; // of the page's own filter: 28 sets are one button, not 28
/** One button for each choice, so that each can be undone without the others. */
function chipList(f) {
  const chip = (k, text, v) => `<button class="filter-chip" data-clear="${k}" ${v === undefined ? '' : `value="${esc(v)}"`} aria-label="Remove ${esc(text)}">${esc(text)}<span aria-hidden="true">×</span></button>`;
  return activeFilters(f).flatMap((k) => {
    if (k in RANGES || (FACETS[k].own && f[k].length > MOST_CHIPS)) return [chip(k, filterText(f, k))];
    return f[k].map((v, i) => chip(k, `${k === 'color' && f.colorAll && i ? 'and ' : ''}${['level', 'trait', 'keyword'].includes(k) ? `${FACETS[k].label}${k === 'level' ? ' ' : ': '}` : ''}${FACETS[k].short?.(v) ?? labelOf(k, v)}`, v));
  });
}
function filterText(f, k) {
  if (k in RANGES) {
    const [from, to] = f[k];
    return `${RANGES[k]}: ${from === to ? from : from === null ? `up to ${to}` : to === null ? `${from} or more` : `${from} to ${to}`}`;
  }
  const { label, own } = FACETS[k];
  if (f[k].length > 1 && own) return `${f[k].length} ${own}`;
  return k === 'alt' || k === 'note' ? labelOf(k, f[k][0]) : `${label}: ${f[k].map((v) => labelOf(k, v)).join(k === 'color' && f.colorAll ? ' and ' : ' or ')}`;
}

/** What an empty list says: which filter is in the way, and a button to take it away. "more" is extra HTML for the buttons. */
function noMatch(more = '') {
  const f = state.filters;
  const q = f.query.trim();
  const others = activeFilters(f).length + (f.show === 'all' ? 0 : 1);
  const fixes = [...survey(pool(), f).without].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const name = (k) => (k === 'query' ? `the search “${q}”` : k === 'show' ? 'only missing or revealed' : filterText(f, k));
  const buttons = fixes.map(([k, n]) => `<button data-clear="${k}">Without ${esc(name(k))}<small>${n.toLocaleString('en-US')} ${n === 1 ? 'card' : 'cards'}</small></button>`);
  if (!others) return `<strong>Nothing found for “${esc(q)}”</strong>Check the spelling, or type only a part of the name.<p class="start"><button data-clear="query">Clear the search</button>${more}</p>`;
  return `<strong>No cards match all of this</strong>${fixes.length ? 'You would see cards again without one of these.' : 'Taking away one filter is not enough. Clear them and start again.'}
    <p class="start">${buttons.join('')}${fixes.length ? '' : '<button data-clear="all">Clear all</button>'}${more}</p>`;
}

// ---------- search, sorting and card size ----------
const searchHtml = (hint) => `<div class="search-row"><input type="search" id="query" aria-label="Search cards" placeholder="${hint}" value="${esc(state.filters.query)}" autocomplete="off" spellcheck="false"><button class="clear-search" data-clear="query" aria-label="Clear the search">×</button></div>`;

/** One list with every order in plain words. "directions" are the words for [up, down], for those that are not simply low and high. */
const sortHtml = (sorts, directions) => `<div class="sort"><label for="sort">Sort by</label><select id="sort">${Object.entries(sorts).flatMap(([k, label]) => {
  const texts = directions[k] ?? [`${label}, low to high`, `${label}, high to low`];
  return (HIGH_FIRST.includes(k) ? [1, 0] : [0, 1]).map((desc) => `<option value="${k}${desc ? '-desc' : ''}" ${state.sort === k && Number(state.desc) === desc ? 'selected' : ''}>${texts[desc]}</option>`);
}).join('')}</select></div>`;

/** A slider that looks the same in every browser, with a short text in front and a button on both sides. It is a normal range field, so the keyboard and screen readers work. */
const sliderHtml = (id, text, label, less, more) => `<div class="slider" role="group" aria-label="${label}"><span aria-hidden="true">${text}</span><button data-slide="-1" aria-label="${less}">−</button><input type="range" id="${id}" min="0" step="1" aria-label="${label}"><button data-slide="1" aria-label="${more}">+</button></div>`;
/** "text" is what a screen reader says instead of the bare number. */
function setSlider(input, value, max, text) {
  input.max = max;
  input.value = value;
  input.style.setProperty('--at', max ? value / max : 0);
  input.setAttribute('aria-valuetext', text);
  input.title = text;
  const [less, more] = input.parentElement.querySelectorAll('button');
  if ((value <= 0 && document.activeElement === less) || (value >= max && document.activeElement === more)) input.focus({ preventScroll: true }); // a disabled button loses the focus
  less.disabled = value <= 0;
  more.disabled = value >= max;
}

const sizeHtml = () => sliderHtml('size', 'Size', 'Card size', 'Smaller cards', 'Larger cards');
/** Cards per row at a tile size. The same sum as .grid in style.css. */
function perRow(tile, width) {
  const gap = Math.min(12, Math.max(6, tile * 0.08));
  return Math.floor((width + gap) / (Math.min(tile, width * 0.44) + gap) + 1e-6);
}
/** The sizes that make a difference on this screen, from many cards in a row to few: [[tile size, cards per row]]. */
function sizeSteps(width) {
  const sizes = new Map();
  for (let tile = 50; tile <= 260; tile++) { const n = perRow(tile, width); sizes.set(n, [...(sizes.get(n) ?? []), tile]); }
  return [...sizes].sort(([a], [b]) => b - a).map(([n, tiles]) => [tiles[Math.floor(tiles.length / 2)], n]);
}
function updateSize() {
  const width = $('grid')?.parentElement.clientWidth;
  if (!width) return;
  const steps = sizeSteps(width);
  const now = perRow(tileSize(), width);
  const at = steps.findIndex(([, n]) => n <= now);
  setSlider($('size'), at < 0 ? steps.length - 1 : at, steps.length - 1, `${now} cards in a row`);
}
function chooseSize(at) {
  const steps = sizeSteps($('grid').parentElement.clientWidth);
  const [tile] = steps[Math.max(0, Math.min(steps.length - 1, at))];
  document.documentElement.style.setProperty('--tile', `${tile}px`);
  storage('tile', tile);
  updateSize();
}
window.addEventListener('resize', updateSize);

// ---------- cards ----------
/** Which picture shows a card, as its place in "art". For one version of a card (see versionCard()) it comes from the price file, and "sure" is false if it is not known. */
function versionArt(c) {
  if (!c.version || c.version === 'r' || !c.art?.length) return { index: 0, sure: true };
  const picture = PRICES?.cards[c.n]?.v?.find(([, , id]) => id === c.version)?.[3]; // "P1", or "" if it looks like the regular card. See arts.mjs
  const index = picture ? c.art.findIndex((a) => a.file.startsWith(`images/${c.n}_${picture}.`)) : 0;
  return { index: Math.max(0, index), sure: picture !== undefined && index >= 0 };
}
/** The picture of a tile. If it is not certain what a version looks like, it is the regular art, and it says so. */
function faceHtml(c) {
  const { index, sure } = versionArt(c);
  const art = c.art?.[index];
  return `<span class="face">${art ? `<img loading="lazy" src="${src(art)}" alt="${esc(c.name)}">` : `<span class="noart">${esc(c.name)}<br>(no picture yet)</span>`}${sure ? '' : '<span class="unsure">Regular art shown</span>'}</span>`;
}
/** The address of the open card. One version of a card has the address of the card itself. */
const cardAddress = () => `#${$('card').dataset.id.split('~')[0]}`;

/** "extra" is the small text at the bottom right. */
function cardTile(c, extra = '', fresh = false) {
  return `<button class="tile ${fresh ? 'fresh' : ''}" data-card="${c.id}" data-n="${c.id}" title="${esc(c.name)}${fresh ? ' (new)' : ''}" style="${colorVars(c)}">
    ${faceHtml(c)}
    <span class="cap"><span>${c.n}</span>${extra}</span></button>`;
}
const moreArt = (c) => (c.art?.length > 1 ? `<span class="alts">+${c.art.length - 1} art </span>` : '');

// ---------- card details ----------
const markup = (text) => esc(text)
  .replace(/^(?:\[[^\]]+\] ?|\{[^}]+\} ?)+/gm, (m) => m.replace(/[[{]([^\]}]+)[\]}]/g, '<mark>$1</mark>'))
  .replace(/&#60;(.+?)&#62;/g, '<mark class="kw">$1</mark>')
  .replace(/\((Once Per Turn|Twice Per Turn)\)/g, '<mark class="once">$1</mark>');

const LIMITS = { banned: 'Banned', restricted: 'Restricted to 1 per deck', choice: 'Banned pair' };
const LIMIT_NOTES = { banned: 'This card cannot be used in official play.', restricted: 'A deck can have only 1 copy of this card.', choice: 'This card cannot be in the same deck as certain other cards.' };

// ---------- prices ----------
// Each card has a regular price "p" and a list "v" of its other versions. Without "p", no version is the regular one. See prices.mjs.
const PRICES = window.DCG_PRICES;
const dollars = (price) => price.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const priceDate = PRICES && new Date(PRICES.updated).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

/** The versions of a card, as [label, price]: "main" is the card itself, "others" are its other versions. "amount" is its price, or null. */
function cardPrices(c) {
  const known = Object.hasOwn(PRICES.cards, c.n) ? PRICES.cards[c.n] : {};
  let main = 'p' in known ? [['', known.p]] : [];
  let others = known.v ?? [];
  if (c.reprint) { // the reprint in this LM pack comes first, and the regular card becomes one of the others
    const here = ([label]) => label === c.pack || label.startsWith(`${c.pack} `);
    others = [...main.map(([, price]) => ['Regular card', price]), ...others.filter((v) => !here(v))];
    main = (known.v ?? []).filter(here);
  } else if (!main.length && others.length === 1) [main, others] = [others, []];
  const cheapest = (list) => Math.min(...list.map(([, price]) => price ?? Infinity));
  const amount = main.length === 1 ? main[0][1] : cheapest(main.length ? main : others);
  return { main, others, amount: amount && amount !== Infinity ? amount : null };
}
if (PRICES) SORT_VALUES.price = (c) => cardPrices(c).amount ?? NaN;

/** "versions" also lists the other versions. Visitors with a collection see those next to their copies instead. */
function priceBlock(c, versions = true) {
  if (!PRICES) return '';
  const { main, others, amount } = cardPrices(c);
  const shown = amount ? `${main.length === 1 ? '' : '<small>From</small> '}${dollars(amount)}` : '<span class="muted">No price yet</span>';
  const list = [...(main.length > 1 ? main : []), ...others].sort((a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity) || 0);
  return `<div class="price">
    <h3>Market price${main.length === 1 && main[0][0] ? `, ${esc(main[0][0])}` : ''}</h3>
    <p class="amount">${shown}</p>
    ${versions && list.length ? `<h3>${main.length === 1 ? 'Other versions' : 'Versions'}</h3><ul>${list.map(([label, price]) => `<li><span>${esc(label)}</span><b>${price ? dollars(price) : '<span class="muted">No price</span>'}</b></li>`).join('')}</ul>` : ''}
    <p class="when">US dollars, updated ${priceDate}</p>
  </div>`;
}
if (PRICES) $('prices-note').innerHTML = `US market prices come from <a href="https://tcgcsv.com" target="_blank" rel="noopener">tcgcsv.com</a>, updated ${priceDate}.`;

/** Opens the details of a card. "list" holds the IDs that the arrows go through, "notes" are lines of HTML under the name. */
function showCard(c, list, { artIndex = 0, notes = [], revealed = '', form = [] } = {}) {
  const at = list.indexOf(c.id);
  const art = c.art?.[artIndex];
  // Where a Digimon can digivolve from is shown under its cost. Some have more than one cost.
  const evolve = c.evoFrom?.length ? c.evoFrom : c.evo ? [[c.evo, '']] : [];
  const stats = [['Level', c.level], [c.type === 'Option' ? 'Use cost' : 'Play cost', c.cost], ...evolve.map(([cost, from]) => ['Digivolve cost', cost, from]), ['DP', c.dp], ['Rarity', c.rarity]].filter(([, v]) => v);
  $('card').innerHTML = `<div class="detail">
    <div class="art">
      ${art ? `<img src="${src(art)}" alt="${esc(c.name)} card">` : '<div class="empty">No picture yet</div>'}
      ${c.art?.length > 1 ? `<div class="arts">${c.art.map((a, i) => `<button data-art="${i}" aria-pressed="${i === artIndex}" aria-label="Art ${i + 1}"><img src="${src(a)}" alt=""></button>`).join('')}</div>` : ''}
    </div>
    <div class="info">
      <div class="detail-nav">
        <button data-go="${list[at - 1] ?? ''}" ${at > 0 ? '' : 'disabled'} aria-label="Previous card">‹</button>
        <button data-go="${list[at + 1] ?? ''}" ${at < list.length - 1 ? '' : 'disabled'} aria-label="Next card">›</button>
        <button data-close aria-label="Close">×</button>
      </div>
      <div>
        <p class="mono muted">${c.n}</p>
        <h2>${esc(c.name)}</h2>
        <p class="sub"><span class="dots">${c.colors.map((x) => `<i style="--c:${COLORS[x] ?? '#94a3b8'}" title="${esc(x)}"></i>`).join('')}</span>${esc([c.type === 'Ace' ? 'Digimon ACE' : c.type, ...form, c.attribute, ...c.traits].filter(Boolean).join(' · '))}</p>
        ${notes.map((note) => `<p class="from">${note}</p>`).join('')}
        ${c.limit ? `<p class="limit"><b>${LIMITS[c.limit]}</b> ${LIMIT_NOTES[c.limit]} <a href="https://world.digimoncard.com/rule/restriction_card/" target="_blank" rel="noopener">Official list</a></p>` : ''}
      </div>
      ${stats.length ? `<dl class="stats">${stats.map(([k, v, small]) => `<div><dt>${k}</dt><dd>${esc(v)}${small ? `<small>from ${esc(small)}</small>` : ''}</dd></div>`).join('')}</dl>` : ''}
      ${priceBlock(c, !mine || Boolean(guest))}
      ${ownBlock(c)}
      ${(c.text ?? []).map(([label, text]) => `<div class="text-block"><h3>${esc(label)}</h3><p>${markup(text)}</p></div>`).join('')}
      ${c.manual ? '<p class="muted">Added by hand. Full details appear once the wiki has this card.</p>' : ''}
      <p class="foot">${revealed && `<span>${revealed}</span>`}${c.artist ? `<span>Art by ${esc(c.artist)}</span>` : ''}<a href="https://digimoncardgame.fandom.com/wiki/${c.n}" target="_blank" rel="noopener">Wiki page</a></p>
    </div></div>`;
  $('card').dataset.id = c.id;
  if (!$('card').open) $('card').showModal();
  updateAddress();
}

// ---------- events ----------
/** Handles a click on any shared part. Returns false if it was something else. */
function sharedClick(t) {
  const d = t.dataset;
  if (ownClick(t)) return true;
  if (d.card) openCard(d.card);
  else if (d.go) openCard(d.go);
  else if (d.art) openCard($('card').dataset.id, Number(d.art));
  else if ('close' in d) $('card').close();
  else if ('panel' in d) {
    showFilters(!state.panel);
    $('filters-button').focus({ preventScroll: true });
  } else if (d.showFilter) showFilter(d.showFilter);
  else if (d.dropFilter) dropFilter(d.dropFilter);
  else if (d.pick) pick(d.pick, t.value);
  else if (d.slide) chooseSize(Number($('size').value) + Number(d.slide));
  else if (d.option) pickOption(d.option, d.value);
  else if (d.combo) openOptions(d.combo);
  else if (d.unpick) {
    const group = t.closest('.filter');
    pick(d.unpick, t.value);
    (group.querySelector('[data-unpick]') ?? group).focus({ preventScroll: true }); // the pressed button is gone
  } else if ('done' in d) {
    showFilters(false);
    document.querySelector('.active').scrollIntoView({ block: 'start' });
    $('filters-button').focus({ preventScroll: true });
  } else if ('mode' in d) {
    state.filters.colorAll = d.mode === 'all';
    applyFilters();
  } else if (d.clear) {
    const inPanel = Boolean(t.closest('.filters'));
    if (d.clear === 'all') state.filters = noFilters();
    else if (t.value) state.filters[d.clear] = state.filters[d.clear].filter((v) => v !== t.value);
    else state.filters[d.clear] = noFilters()[d.clear];
    $('query').value = state.filters.query;
    applyFilters();
    if (d.clear === 'query') $('query').focus({ preventScroll: true });
    else ((inPanel ? document.querySelector('#filters .chips button') ?? document.querySelector('#filters [data-panel]') : document.querySelector('.active .chips button')) ?? $('filters-button')).focus({ preventScroll: true }); // the pressed button is gone
  } else return false;
  return true;
}
function pick(k, value) {
  const picked = state.filters[k];
  state.filters[k] = picked.includes(value) ? picked.filter((v) => v !== value) : [...picked, value];
  applyFilters();
}
let typingTimer;
document.addEventListener('input', (e) => {
  const { id, value, dataset: d } = e.target;
  if (id === 'size') chooseSize(Number(value));
  else if (id === 'query') {
    state.filters.query = value;
    clearTimeout(typingTimer);
    if (TYPING_PAUSE) typingTimer = setTimeout(applyFilters, TYPING_PAUSE); else applyFilters();
  } else if (id === 'sort') {
    const [sort, desc] = value.split('-');
    Object.assign(state, { sort, desc: desc === 'desc' });
    applyFilters();
  } else if (d.combo) openOptions(d.combo);
  else if (d.range) {
    const range = state.filters[d.range];
    const end = Number(d.end);
    range[end] = value ? Number(value) : null;
    if (range[0] !== null && range[1] !== null && range[0] > range[1]) range[1 - end] = range[end]; // keep "from" below "to"
    applyFilters();
  }
});
let pressing = false;
document.addEventListener('mousedown', (e) => {
  pressing = true;
  if (e.target.closest('.options')) e.preventDefault(); // keep the focus in the search field
});
document.addEventListener('mouseup', () => { pressing = false; });
document.addEventListener('focusout', ({ target }) => {
  const k = target.dataset?.combo;
  if (!k) return;
  const close = () => { if (document.activeElement !== target) closeOptions(k); };
  // Closing the list can move what is below it, so wait until the click on that is over
  if (pressing) document.addEventListener('mouseup', () => setTimeout(close), { once: true }); else close();
});
/** Keys for the search fields and the card details. Returns true if the page has nothing left to do. */
function sharedKey(e) {
  if (e.target.dataset?.combo) { comboKey(e, e.target.dataset.combo); return true; }
  if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.target.matches('input, select, textarea') || e.target.closest('#filters')) return true;
  if (!$('card').open) return false;
  document.querySelectorAll('[data-go]')[e.key === 'ArrowRight' ? 1 : 0].click();
  return true;
}
$('card').addEventListener('close', () => updateAddress());
// On a PC, pictures come from its own folder, and any that are missing there come from the online storage.
if (ON_PC) document.addEventListener('error', ({ target }) => {
  const file = target.tagName === 'IMG' && target.getAttribute('src');
  if (file && file.startsWith('images/')) target.src = PICTURES + file;
}, true);
document.documentElement.style.setProperty('--tile', `${tileSize()}px`);
