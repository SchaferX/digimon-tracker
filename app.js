const SETS = window.DCG_DATA?.sets ?? [];
const COLORS = { Red: '#e6002e', Blue: '#2a93d1', Yellow: '#f6d41b', Green: '#00a878', Black: '#5b6472', Purple: '#8b4fd8', White: '#f1f5f9' };
const KINDS = { ALL: 'All sets', BT: 'Boosters', EX: 'Extra boosters', ST: 'Starter decks', LM: 'LM packs', PROMO: 'Promos' };
const KIND_NAMES = { BT: 'Booster', EX: 'Extra booster', ST: 'Starter deck', AD: 'Advanced booster', RB: 'Reboot booster', LM: 'Limited card pack', PROMO: 'Promo cards' };
const DATE_SOURCES = { official: 'Confirmed by Bandai', retailer: 'From retailer listings', wiki: 'From the wiki, not confirmed', manual: 'Entered by hand' };
const NEW_FOR_DAYS = 3;
const PICTURES = 'https://digimon-images.dcardstracker.workers.dev/'; // online picture storage, see worker/pictures.js
const ON_PC = location.protocol === 'file:' || ['localhost', '127.0.0.1'].includes(location.hostname);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const src = (img) => esc(`${!ON_PC && img.file.startsWith('images/') ? PICTURES : ''}${img.file}?v=${img.v}`);
const revealed = (set) => set.cards.filter((c) => c.name);
// Reprints in an LM pack share their number with the original card, so they get their own link: #LM-09/BT23-013.
for (const s of SETS) for (const c of s.cards) Object.assign(c, { id: c.reprint ? `${s.code}/${c.n}` : c.n, ...(c.reprint && { pack: s.code }) });
const isNew = (c) => Date.now() - new Date(c.revealed) < NEW_FOR_DAYS * 864e5;
const colorVars = (c) => { const a = COLORS[c.colors[0]] ?? '#94a3b8'; return `--c1:${a};--c2:${COLORS[c.colors[1]] ?? a}`; };

const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
const isReleased = (s) => Boolean(s.date) && s.date < today.slice(0, s.date.length);
const regular = SETS.filter((s) => s.kind !== 'LM' && s.kind !== 'PROMO'); // the page opens on the next one of these
const nextSet = regular.find((s) => s.date && !isReleased(s)) ?? regular[0] ?? SETS[0];

// ---------- filters ----------
// matches() and everything it uses know nothing about the page, so another page can reuse them.
const keywords = (c) => [...new Set((c.text ?? []).flatMap(([, text]) => [...text.matchAll(/<([^<>]+)>/g)]
  .map((m) => m[1].replace(/\(.*\)|\[.*\]/g, '').replace(/\s[+-]?\d+/g, '').trim())).filter(Boolean))]; // "De-Digivolve 4" is "De-Digivolve"
const oneOrNone = (v) => (v ? [v] : []);
const FACETS = {
  color: { label: 'Color', of: (c) => c.colors ?? [], order: Object.keys(COLORS) },
  type: { label: 'Type', of: (c) => (c.type === 'Dual' ? ['Digimon', 'Option', 'Dual'] : oneOrNone(c.type)), order: ['Digi-Egg', 'Digimon', 'Tamer', 'Option', 'Dual'] },
  rarity: { label: 'Rarity', of: (c) => oneOrNone(c.rarity), order: ['C', 'U', 'R', 'SR', 'UR', 'SEC', 'P'] },
  level: { label: 'Level', of: (c) => oneOrNone(c.level), order: ['2', '3', '4', '5', '6', '7'] },
  alt: { label: 'Alternate art', of: (c) => (c.art?.length > 1 ? ['yes'] : []), names: { yes: 'Has alternate art' } },
  trait: { label: 'Trait', of: (c) => c.traits ?? [], search: 'traits' }, // "search" makes it a search field, for lists too long for buttons
  keyword: { label: 'Keyword', of: keywords, search: 'keywords' },
};
const RANGES = { cost: 'Play cost', dp: 'DP' };
const noFilters = () => ({ show: 'all', query: '', colorAll: false, ...Object.fromEntries(Object.keys(FACETS).map((k) => [k, []])), cost: [null, null], dp: [null, null] });

const facetOn = (f, k) => f[k].some((v) => v !== null);
const activeFilters = (f) => [...Object.keys(FACETS), ...Object.keys(RANGES)].filter((k) => facetOn(f, k));

function matches(c, f) {
  if (f.show === 'revealed' && !c.name) return false;
  if (f.show === 'missing' && c.name) return false;
  const q = f.query.trim().toLowerCase();
  if (q && ![c.n, c.name, c.jp, c.type, c.artist, c.source?.name, ...(c.traits ?? []), ...(c.text ?? []).flat()].some((v) => v?.toLowerCase().includes(q))) return false;
  const on = activeFilters(f);
  if (on.length && !c.name) return false; // an unrevealed card has no details to compare
  return on.every((k) => {
    if (k in RANGES) {
      const value = c[k] ? Number(c[k]) : NaN;
      return value >= (f[k][0] ?? -Infinity) && value <= (f[k][1] ?? Infinity);
    }
    const has = FACETS[k].of(c);
    return k === 'color' && f.colorAll ? f[k].every((v) => has.includes(v)) : f[k].some((v) => has.includes(v));
  });
}

// How many cards each choice of a filter gives, with all the other filters still applied.
function countChoices(cards, f, k) {
  const others = k === 'color' && f.colorAll ? f : { ...f, [k]: [] };
  const counts = new Map();
  for (const c of cards) if (matches(c, others)) for (const v of new Set(FACETS[k].of(c))) counts.set(v, (counts.get(v) ?? 0) + 1);
  return counts;
}

// Filters as the part of a link after "?", such as color=Red,Black&cost=3-7, and back again.
// Values from a link are only used if a card really has them.
function filtersToLink(f) {
  const safe = (v) => encodeURIComponent(v).replace(/[.!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`); // chat apps cut links at these
  const parts = activeFilters(f).map((k) => `${k}=${k in RANGES ? f[k].map((v) => v ?? 'any').join('-') : f[k].map(safe).join(',')}`);
  if (f.colorAll && f.color.length) parts.push('colors=all');
  if (f.show !== 'all') parts.unshift(`show=${f.show}`);
  if (f.query.trim()) parts.unshift(`q=${safe(f.query.trim())}`);
  return parts;
}
function readLink(text) {
  const params = new Map();
  for (const part of text.split('&')) {
    const [, key, value] = /^(\w+)=(.*)$/.exec(part) ?? [];
    if (key) params.set(key, decode(value));
  }
  return params;
}
function filtersFromLink(params, cards) {
  const f = noFilters();
  f.query = (params.get('q') ?? '').slice(0, 100);
  if (['revealed', 'missing'].includes(params.get('show'))) f.show = params.get('show');
  f.colorAll = params.get('colors') === 'all';
  for (const k of Object.keys(FACETS)) {
    if (!params.has(k)) continue;
    const known = new Set(cards.flatMap(FACETS[k].of));
    f[k] = [...new Set(params.get(k).split(','))].filter((v) => known.has(v));
  }
  for (const k of Object.keys(RANGES)) {
    const found = /^(any|\d{1,6})-(any|\d{1,6})$/.exec(params.get(k) ?? '');
    if (!found) continue;
    f[k] = found.slice(1).map((v) => (v === 'any' ? null : Number(v)));
    if (f[k][0] !== null && f[k][1] !== null) f[k].sort((a, b) => a - b);
  }
  return f;
}
function decode(text) {
  try { return decodeURIComponent(text); } catch { return ''; }
}

const SORTS = { number: 'Number', revealed: 'Reveal date', level: 'Level', cost: 'Play cost', dp: 'DP' };
function sortCards(cards, key, desc) {
  if (key === 'number') return desc ? [...cards].reverse() : cards; // they already come in number order
  const value = (c) => (!c[key] ? NaN : key === 'revealed' ? Date.parse(c[key]) : Number(c[key]));
  return [...cards].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (isNaN(x) || isNaN(y)) return isNaN(x) - isNaN(y); // cards without the value go last, in both directions
    return desc ? y - x : x - y;
  });
}

const state = { kind: 'ALL', code: nextSet?.code, filters: noFilters(), allSets: false, sort: 'number', desc: false, panel: false, shown: [] };
const current = () => SETS.find((s) => s.code === state.code);
const allCards = () => SETS.flatMap((s) => s.cards);
const pool = () => (state.allSets ? allCards() : current().cards); // the cards being searched
const visibleSets = () => SETS.filter((s) => state.kind === 'ALL' || s.kind === state.kind);

function dateText(iso, opts = {}) {
  if (!iso) return 'To be announced';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d || 1).toLocaleDateString('en-US', { year: 'numeric', month: 'long', ...(d && { day: 'numeric' }), ...opts });
}
function countdown(iso) {
  if (!iso || iso.length < 10) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const days = Math.round((new Date(y, m - 1, d) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return days > 1 ? `in ${days} days` : days === 1 ? 'tomorrow' : days === 0 ? 'today' : 'released';
}
function ago(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 6e4);
  return min < 2 ? 'just now' : min < 90 ? `${min} minutes ago` : min < 2880 ? `${Math.round(min / 60)} hours ago` : `${Math.round(min / 1440)} days ago`;
}
function storage(key, value) {
  try { return value === undefined ? localStorage.getItem(key) : localStorage.setItem(key, value); } catch { return null; }
}
const tileSize = () => Number(storage('tile')) || 150;

// ---------- timeline ----------
function renderTop() {
  $('checked').textContent = window.DCG_CHECKED ? `Last checked for new cards ${ago(window.DCG_CHECKED)}` : '';
  $('kinds').innerHTML = Object.entries(KINDS).map(([k, label]) => `<button data-kind="${k}" aria-pressed="${state.kind === k}">${label}</button>`).join('');

  const dated = SETS.filter((s) => s.date);
  const index = (iso) => { const [y, m] = iso.split('-').map(Number); return y * 12 + m - 1; };
  const from = Math.min(...dated.map((s) => index(s.date)));
  const to = Math.max(...dated.map((s) => index(s.date)));
  const ongoing = visibleSets().filter((s) => s.kind === 'PROMO');
  let html = ongoing.length ? `<div class="month busy"><h3>Ongoing</h3><div class="sets">${ongoing.map(chip).join('')}</div></div>` : '';
  for (let i = from; i <= to; i++) {
    const sets = visibleSets().filter((s) => s.date && index(s.date) === i);
    const label = new Date(Math.floor(i / 12), i % 12).toLocaleDateString('en-US', { month: 'short', ...((i === from || i % 12 === 0) && { year: 'numeric' }) });
    html += `<div class="month ${sets.length ? 'busy' : ''}"><h3>${label}</h3><div class="sets">${sets.map(chip).join('')}</div></div>`;
  }
  const undated = visibleSets().filter((s) => !s.date && s.kind !== 'PROMO');
  if (undated.length) html += `<div class="month busy"><h3>Date TBA</h3><div class="sets">${undated.map(chip).join('')}</div></div>`;
  $('timeline').innerHTML = html;
}

function chip(s) {
  const n = revealed(s).length;
  return `<button class="set-chip kind-${s.kind}" data-set="${s.code}" aria-current="${s.code === state.code && !state.allSets}">
    <span class="row"><b>${s.code}</b><span>${s.kind === 'PROMO' ? `${n} cards` : s.date?.length > 7 ? dateText(s.date, { year: undefined, month: 'short' }) : 'Day TBA'}</span></span>
    <span class="title">${esc(s.name)}</span>
    ${s.kind === 'PROMO' ? '' : `<span class="bar" title="${n} of ${s.total || '?'} revealed"><i style="width:${s.total ? (n / s.total) * 100 : 0}%"></i></span>`}
  </button>`;
}

function renderLatest() {
  const cards = SETS.flatMap(revealed).filter((c) => !c.reprint).sort((a, b) => b.revealed.localeCompare(a.revealed) || a.n.localeCompare(b.n)).slice(0, 20);
  $('latest').innerHTML = cards.map((c) => tile(c, true)).join('') || '<p class="muted">No cards revealed yet.</p>';
}

// ---------- selected set ----------
function renderSet() {
  const s = current();
  if (!s) {
    $('set').innerHTML = '<div class="empty"><strong>No card data yet</strong>Run “Update Cards.bat” in the tracker folder, then reload this page.</div>';
    return;
  }
  const n = revealed(s).length;
  const missing = Math.max(s.total ?? 0, s.cards.length) - n;
  const reprints = s.cards.filter((c) => c.reprint).length;
  const rarities = Object.entries(s.rarities ?? {}).map(([r, count]) => {
    const have = s.cards.filter((c) => c.rarity === r).length;
    return `<div><span><b>${r}</b>${have}/${count}</span><span class="bar"><i style="width:${Math.min(100, (have / count) * 100)}%"></i></span></div>`;
  }).join('');
  const option = (value, label, selected) => `<option value="${value}" ${selected ? 'selected' : ''}>${label}</option>`;

  $('set').className = `panel kind-${s.kind} ${state.allSets ? 'all-sets' : ''}`;
  $('set').innerHTML = `
    <div class="all-head"><p class="code">All sets</p><h2>Every tracked set</h2><p class="muted">Pick a set in the timeline to go back to one set.</p></div>
    <div class="set-head ${s.pack ? '' : 'bare'}">
      ${s.pack ? `<img class="pack" src="${src(s.pack)}" alt="${s.code} packaging">` : ''}
      <div>
        <p class="code">${s.code}</p>
        <h2>${esc(s.name)}</h2>
        <dl class="facts">${s.kind === 'PROMO' ? promoFacts(s) : `
          <div><dt>English release</dt><dd>${dateText(s.date)}${countdown(s.date) ? `, ${countdown(s.date)}` : ''}<small>${s.dateFrom === 'wiki' && isReleased(s) ? 'From the wiki' : DATE_SOURCES[s.dateFrom] ?? ''}</small></dd></div>
          ${s.preRelease && s.preRelease !== s.date ? `<div><dt>Store pre-release</dt><dd>${dateText(s.preRelease)}</dd></div>` : ''}
          <div><dt>Product</dt><dd>${KIND_NAMES[s.kind] ?? s.kind}${s.block ? `, block ${esc(s.block)}` : ''}</dd></div>
          ${s.msrp ? `<div><dt>MSRP</dt><dd>${esc(s.msrp)}</dd></div>` : ''}`}
        </dl>
        <p class="links">${s.official ? `<a href="${esc(s.official)}" target="_blank" rel="noopener">Official page</a>` : ''}${s.wiki ? `<a href="${esc(s.wiki)}" target="_blank" rel="noopener">Wiki page</a>` : ''}</p>
      </div>
      ${s.kind === 'PROMO' ? `<div class="progress">
        <p class="big"><b>${n}</b> promo cards so far</p>
        <p class="muted">${missing ? `${missing} in between not revealed yet. ` : ''}This list has no end: new promo cards are added as they are revealed.</p>
      </div>` : ''}
      ${s.total ? `<div class="progress">
        <p class="big"><b>${n}</b> of ${s.total} cards revealed</p>
        <span class="bar"><i style="width:${(n / s.total) * 100}%"></i></span>
        <p class="muted">${missing ? `${missing} still missing.` : 'Every card is out.'} ${!s.totalSure && !(isReleased(s) && !missing) ? 'Set size is an estimate until Bandai announces it.' : s.kind === 'LM' ? `${s.cards.length - reprints} new cards and ${reprints} reprints with new art.` : s.kind === 'ST' ? 'Reprints and alternate arts not counted.' : 'Alternate arts not counted.'}</p>
        ${rarities && `<div class="rarities">${rarities}</div>`}
      </div>` : ''}
    </div>
    ${s.cards.length || state.allSets ? `
    <div class="map" aria-hidden="true">${s.cards.map((c) => `<a data-jump="${c.id}" title="${c.n}${c.name ? ` ${esc(c.name)}` : ' not revealed'}" ${c.name ? `class="on" style="${colorVars(c)}"` : ''}></a>`).join('')}</div>
    <div class="tools">
      <div class="search-row">
        <div class="scope" role="group" aria-label="Where to search"><button data-scope="set">${s.code}</button><button data-scope="all">All sets</button></div>
        <input type="search" id="query" aria-label="Search cards" value="${esc(state.filters.query)}">
      </div>
      <div class="segmented" role="group" aria-label="Show cards">${['all', 'revealed', 'missing'].map((k) => `<button data-show="${k}"></button>`).join('')}</div>
      <button id="filters-button" class="filters-button" data-panel aria-expanded="${state.panel}" aria-controls="filters">Filters<span id="filters-count" class="badge"></span></button>
      <div class="sort"><label for="sort">Sort by</label><select id="sort">${Object.entries(SORTS).map(([k, label]) => option(k, label, state.sort === k)).join('')}</select><button id="direction" data-direction></button></div>
      <label class="size">Size <input type="range" id="size" min="50" max="260" step="10" value="${tileSize()}"></label>
    </div>
    <section id="filters" class="filters" aria-label="Filters" ${state.panel ? '' : 'hidden'}>${filterPanel()}</section>
    <div class="active"><p id="match-count" role="status"></p><div id="chips"></div></div>
    <p id="legend" class="legend" hidden>Revealed in the last ${NEW_FOR_DAYS} days</p>
    <div id="grid" class="grid"></div>` : `
    <div class="empty" style="margin-top:22px"><strong>No card list yet</strong>This set has been announced, but there are no card numbers to track. They will show up here after an update.</div>`}`;
  if ($('grid')) renderGrid();
}

// The products the promo cards come from, in the order of the list.
function promoFacts(s) {
  const products = new Map();
  for (const c of s.cards) if (c.source) products.set(c.source.name, [...(products.get(c.source.name) ?? []), c]);
  return [...products].map(([name, cards]) => `<div><dt>${esc(name)}</dt><dd>${cards[0].n}${cards.length > 1 ? ` to ${cards.at(-1).n}` : ''}${cards[0].source.dates ? `<small>${esc(cards[0].source.dates)}</small>` : ''}</dd></div>`).join('');
}

function filterPanel() {
  const f = state.filters;
  const cards = pool();
  const group = (k, label, body, extra = '') => `<div class="filter filter-${k}" role="group" aria-label="${label}" tabindex="-1"><h3>${label}${extra}</h3>${body}</div>`;
  const facets = Object.entries(FACETS).map(([k, { label, order, names, search }]) => {
    // Choices come from every card being searched, plus any picked in another set, so a pick never disappears.
    const values = [...new Set([...countChoices(cards, noFilters(), k).keys(), ...f[k]])].sort((a, b) => order?.indexOf(a) - order?.indexOf(b));
    if (!values.length) return '';
    if (search) {
      return group(k, label, `<div class="combo"><input type="text" data-combo="${k}" role="combobox" aria-expanded="false" aria-controls="list-${k}" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Search ${values.length} ${search}" aria-label="${label}">
        <div id="list-${k}" class="options" role="listbox" aria-multiselectable="true" aria-label="${label}" hidden></div></div>
        <div class="picked" data-picked="${k}"></div>`);
    }
    const mode = k === 'color' ? `<span class="mode">${[['', 'Any of these'], ['all', 'All of these']].map(([m, l]) => `<button data-mode="${m}">${l}</button>`).join('')}</span>` : '';
    return group(k, label, `<div class="choices">${values.map((v) => `<button data-pick="${k}" value="${esc(v)}">${k === 'color' ? `<i style="--c:${COLORS[v] ?? '#94a3b8'}"></i>` : ''}${esc(names?.[v] ?? v)}<small></small></button>`).join('')}</div>`, mode);
  });
  const ranges = Object.entries(RANGES).map(([k, label]) => {
    const values = [...new Set([...cards.map((c) => c[k]).filter(Boolean).map(Number), ...f[k].filter((v) => v !== null)])].sort((a, b) => a - b);
    const select = (end, name) => `<label>${name} <select data-range="${k}" data-end="${end}" aria-label="${label} ${name.toLowerCase()}"><option value="">Any</option>${values.map((v) => `<option>${v}</option>`).join('')}</select></label>`;
    return values.length ? group(k, label, `<div class="range">${select(0, 'From')}${select(1, 'To')}</div>`) : '';
  });
  const html = [...facets.slice(0, 4), ...ranges, ...facets.slice(4)].join('');
  return html ? `${html}<div class="done"><button data-done></button></div>` : '<p class="muted">No cards are revealed in this set yet, so there is nothing to filter.</p>';
}

// ---------- search fields for long lists (traits, keywords) ----------
const MAX_OPTIONS = 50; // draw no more than this, however long the list gets
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); // "ice snow" finds "Ice-Snow"
const comboInput = (k) => document.querySelector(`[data-combo="${k}"]`);

function findOptions(k, text) {
  const cards = pool();
  const counts = countChoices(cards, state.filters, k);
  const q = plain(text);
  const rank = (v) => (plain(v).startsWith(q) ? 0 : v.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(q)) ? 1 : 2);
  const n = (v) => counts.get(v) ?? 0;
  return [...new Set([...countChoices(cards, noFilters(), k).keys(), ...state.filters[k]])]
    // Without a search, leave out choices that would find nothing.
    .filter((v) => (q ? plain(v).includes(q) : n(v) || state.filters[k].includes(v)))
    .map((v) => ({ v, n: n(v), rank: q ? rank(v) : 0 }))
    .sort((a, b) => a.rank - b.rank || b.n - a.n || a.v.localeCompare(b.v));
}

function openOptions(k, active = null) {
  const input = comboInput(k);
  const box = $(`list-${k}`);
  const found = findOptions(k, input.value);
  const shown = found.slice(0, MAX_OPTIONS);
  const at = shown.findIndex((o) => o.v === active);
  const on = at < 0 && input.value.trim() && shown.length ? 0 : at; // while typing, Enter takes the best match
  const scroll = box.scrollTop;
  box.innerHTML = shown.map((o, i) => `<div role="option" id="${k}-${i}" data-option="${k}" data-value="${esc(o.v)}" aria-selected="${state.filters[k].includes(o.v)}" class="${i === on ? 'on' : ''} ${o.n ? '' : 'none'}"><span>${esc(o.v)}</span><small>${o.n}</small></div>`).join('')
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

// Updates the panel in place, so the keyboard focus and scroll position stay where they are.
function updateFilters(cards) {
  const f = state.filters;
  const all = pool();
  const on = activeFilters(f);
  for (const k of Object.keys(FACETS)) {
    if (FACETS[k].search) {
      const box = document.querySelector(`[data-picked="${k}"]`);
      if (box) box.innerHTML = f[k].map((v) => `<button data-unpick="${k}" value="${esc(v)}" aria-label="Remove ${esc(v)}">${esc(v)}<span aria-hidden="true">×</span></button>`).join('');
      continue;
    }
    const counts = countChoices(all, f, k);
    document.querySelectorAll(`[data-pick="${k}"]`).forEach((el) => {
      const n = counts.get(el.value) ?? 0;
      el.setAttribute('aria-pressed', f[k].includes(el.value));
      el.querySelector('small').textContent = n;
      el.classList.toggle('none', !n);
    });
  }
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.mode === 'all') === f.colorAll));
  document.querySelectorAll('[data-range]').forEach((el) => { el.value = f[el.dataset.range][el.dataset.end] ?? ''; });
  const known = all.filter((c) => c.name).length;
  const totals = { all: `All ${all.length}`, revealed: `Revealed ${known}`, missing: `Missing ${all.length - known}` };
  document.querySelectorAll('[data-show]').forEach((b) => {
    b.textContent = totals[b.dataset.show];
    b.setAttribute('aria-pressed', b.dataset.show === f.show);
  });
  $('legend').hidden = !cards.some((c) => c.name && isNew(c));
  const done = document.querySelector('[data-done]');
  if (done) done.textContent = cards.length ? `Show ${cards.length} ${cards.length === 1 ? 'card' : 'cards'}` : 'No cards match';
  document.querySelectorAll('[data-scope]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.scope === 'all') === state.allSets));
  $('query').placeholder = `Search ${state.allSets ? 'all sets' : state.code === 'PROMO' ? 'promos' : state.code} by name, trait or effect`;
  const direction = state.sort === 'revealed' ? ['Oldest first', 'Newest first'] : ['Low to high', 'High to low'];
  $('direction').innerHTML = `<span aria-hidden="true">${state.desc ? '↓' : '↑'}</span>${direction[Number(state.desc)]}`;
  $('direction').title = `Switch to ${direction[Number(!state.desc)].toLowerCase()}`;
  $('filters-count').textContent = on.length || '';

  const q = f.query.trim();
  const narrowed = Boolean(on.length || q || f.show !== 'all');
  // A search for a card number works on unrevealed cards too, so it needs no note.
  const byNumber = !on.length && all.some((c) => c.n.toLowerCase().includes(q.toLowerCase()));
  const hidden = f.show === 'revealed' || byNumber ? 0 : all.filter((c) => !c.name && !matches(c, f)).length;
  $('match-count').innerHTML = narrowed ? `<b>${cards.length}</b> ${cards.length === 1 ? 'card matches' : 'cards match'}${state.allSets ? ' in all sets' : ''}${hidden ? ` <span class="muted">${hidden} unrevealed ${hidden === 1 ? 'card is' : 'cards are'} hidden</span>` : ''}` : '';
  $('chips').innerHTML = narrowed ? `${q ? filterChip('query', `Search: ${q}`) : ''}${on.map((k) => filterChip(k, filterText(f, k))).join('')}<button class="clear" data-clear="all">Clear all</button>` : '';
}
const filterChip = (k, text) => `<button class="filter-chip" data-clear="${k}" aria-label="Remove ${esc(text)}">${esc(text)}<span aria-hidden="true">×</span></button>`;

function filterText(f, k) {
  if (k in RANGES) {
    const [from, to] = f[k];
    return `${RANGES[k]}: ${from === to ? from : from === null ? `up to ${to}` : to === null ? `${from} or more` : `${from} to ${to}`}`;
  }
  const { label, names } = FACETS[k];
  return names ? f[k].map((v) => names[v]).join('') : `${label}: ${f[k].join(k === 'color' && f.colorAll ? ' and ' : ' or ')}`;
}

function applyFilters() {
  renderGrid();
  updateAddress();
}

function renderGrid() {
  const f = state.filters;
  const cards = sortCards(pool().filter((c) => matches(c, f)), state.sort, state.desc);
  state.shown = cards.filter((c) => c.name).map((c) => c.id);
  $('grid').className = cards.length ? 'grid' : 'empty';
  // An LM pack's new cards come first in the list, so in number order the two groups only need a heading.
  const grouped = !state.allSets && current().kind === 'LM' && state.sort === 'number' && !state.desc;
  const heading = (c, i) => (grouped && (i === 0 || c.reprint !== cards[i - 1].reprint)
    ? `<h3 class="group">${c.reprint ? 'Reprints with new art' : 'New cards'}<span>${cards.filter((x) => x.reprint === c.reprint).length}</span></h3>` : '');
  $('grid').innerHTML = cards.map((c, i) => heading(c, i) + tile(c)).join('') || `<strong>No cards match</strong>${f.show === 'missing' && activeFilters(f).length
    ? 'Unrevealed cards have no details yet, so filters cannot find them.' : 'Try a different search or clear the filters.'}`;
  updateFilters(cards);
}

function tile(c, compact) {
  if (!c.name) {
    return `<div class="tile missing" data-n="${c.n}"><span class="face">${c.n.split('-')[1]}${c.egg ? '<small>Digi-Egg</small>' : ''}</span><span class="cap">${c.n}</span></div>`;
  }
  const art = c.art?.[0];
  const alts = (c.art?.length ?? 0) - 1;
  const fresh = !compact && isNew(c);
  return `<button class="tile ${fresh ? 'fresh' : ''}" data-card="${c.id}" data-n="${c.id}" title="${esc(c.name)}${fresh ? ' (new)' : ''}" style="${colorVars(c)}">
    <span class="face">${art ? `<img loading="lazy" src="${src(art)}" alt="${esc(c.name)}">` : `<span class="noart">${esc(c.name)}<br>(no picture yet)</span>`}</span>
    <span class="cap"><span>${c.n}</span>${compact ? '' : `<span class="extra">${c.reprint && state.allSets ? `<span class="alts">${c.pack} </span>` : alts > 0 ? `<span class="alts">+${alts} art </span>` : ''}${esc(c.rarity)}</span>`}</span></button>`;
}

// ---------- card details ----------
const markup = (text) => esc(text)
  .replace(/^(?:\[[^\]]+\] ?|\{[^}]+\} ?)+/gm, (m) => m.replace(/[[{]([^\]}]+)[\]}]/g, '<mark>$1</mark>'))
  .replace(/&#60;(.+?)&#62;/g, '<mark class="kw">$1</mark>')
  .replace(/\((Once Per Turn|Twice Per Turn)\)/g, '<mark class="once">$1</mark>');

function openCard(id, artIndex = 0) {
  const set = SETS.find((s) => s.cards.some((c) => c.id === id && c.name));
  if (!set) return;
  const c = set.cards.find((x) => x.id === id);
  const list = state.shown.includes(id) ? state.shown : revealed(set).map((x) => x.id);
  const at = list.indexOf(id);
  const art = c.art?.[artIndex];
  const stats = [['Level', c.level], [c.type === 'Option' ? 'Use cost' : 'Play cost', c.cost], ['Digivolve cost', c.evo], ['DP', c.dp], ['Rarity', c.rarity]].filter(([, v]) => v);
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
        <p class="sub"><span class="dots">${c.colors.map((x) => `<i style="--c:${COLORS[x] ?? '#94a3b8'}" title="${esc(x)}"></i>`).join('')}</span>${esc([c.type, c.attribute, ...c.traits].filter(Boolean).join(' · '))}</p>
        ${c.source ? `<p class="from">From <b>${esc(c.source.name)}</b>${c.source.dates ? `, ${esc(c.source.dates)}` : ''}</p>` : ''}
        ${c.reprint ? `<p class="from">Reprint with new art in <b>${set.code} ${esc(set.name)}</b></p>` : ''}
      </div>
      ${stats.length ? `<dl class="stats">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      ${(c.text ?? []).map(([label, text]) => `<div class="text-block"><h3>${esc(label)}</h3><p>${markup(text)}</p></div>`).join('')}
      ${c.manual ? '<p class="muted">Added by hand. Full details appear once the wiki has this card.</p>' : ''}
      <p class="foot"><span>${c.reprint ? 'New art revealed' : 'Revealed'} ${new Date(c.revealed).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</span>${c.artist ? `<span>Art by ${esc(c.artist)}</span>` : ''}<a href="https://digimoncardgame.fandom.com/wiki/${c.n}" target="_blank" rel="noopener">Wiki page</a></p>
    </div></div>`;
  $('card').dataset.id = id;
  if (!$('card').open) $('card').showModal();
  updateAddress();
}

// Keeps the address in step with the page, so it can be shared. Waits a moment, because Safari limits how often it may change.
let addressTimer;
function updateAddress() {
  clearTimeout(addressTimer);
  addressTimer = setTimeout(() => {
    const options = [...(state.allSets ? ['sets=all'] : []), ...filtersToLink(state.filters), ...(state.sort === 'number' && !state.desc ? [] : [`sort=${state.sort}${state.desc ? '-desc' : ''}`])];
    history.replaceState(null, '', $('card').open ? `#${$('card').dataset.id}` : `#${state.code}${options.length ? `?${options.join('&')}` : ''}`);
  }, 250);
}

function selectSet(code) {
  Object.assign(state, { code, allSets: false }); // the filters stay
  renderTop();
  renderSet();
  updateAddress();
}

function searchAllSets(on) {
  state.allSets = on;
  const tools = document.querySelector('.tools');
  const before = tools.getBoundingClientRect().top;
  $('set').classList.toggle('all-sets', on);
  $('filters').innerHTML = filterPanel();
  renderTop();
  applyFilters();
  scrollBy({ top: tools.getBoundingClientRect().top - before, behavior: 'instant' }); // the set details above come and go, so hold the toolbar still
  if (!on && !current().cards.length) renderSet();
}

// ---------- events ----------
document.addEventListener('click', (e) => {
  if (e.target === $('card')) return $('card').close(); // clicked the backdrop
  const t = e.target.closest('button, [data-jump], [data-option], [data-combo]');
  if (!t) return;
  const d = t.dataset;
  if (d.kind) {
    state.kind = d.kind;
    const sets = visibleSets();
    if (!state.allSets && sets.length && !sets.some((s) => s.code === state.code)) selectSet((sets.find((s) => s.date && !isReleased(s)) ?? sets[0]).code); else renderTop();
  } else if (d.set) selectSet(d.set);
  else if (d.scope) { if ((d.scope === 'all') !== state.allSets) searchAllSets(d.scope === 'all'); }
  else if (d.card) openCard(d.card);
  else if (d.go) openCard(d.go);
  else if (d.art) openCard($('card').dataset.id, Number(d.art));
  else if ('close' in d) $('card').close();
  else if (d.show) {
    state.filters.show = d.show;
    applyFilters();
  } else if ('panel' in d) {
    state.panel = !state.panel;
    t.setAttribute('aria-expanded', state.panel);
    $('filters').hidden = !state.panel;
  } else if (d.pick) pick(d.pick, t.value);
  else if ('direction' in d) {
    state.desc = !state.desc;
    applyFilters();
  } else if (d.option) pickOption(d.option, d.value);
  else if (d.combo) openOptions(d.combo);
  else if (d.unpick) {
    const group = t.closest('.filter');
    pick(d.unpick, t.value);
    (group.querySelector('[data-unpick]') ?? group).focus({ preventScroll: true }); // the pressed button is gone
  } else if ('done' in d) {
    $('filters-button').click();
    document.querySelector('.active').scrollIntoView({ block: 'start' });
    $('filters-button').focus({ preventScroll: true });
  } else if ('mode' in d) {
    state.filters.colorAll = d.mode === 'all';
    applyFilters();
  } else if (d.clear) {
    if (d.clear === 'all') state.filters = noFilters(); else state.filters[d.clear] = noFilters()[d.clear];
    $('query').value = state.filters.query;
    applyFilters();
    (document.querySelector('#chips button') ?? $('filters-button')).focus({ preventScroll: true }); // the pressed button is gone
  } else if (d.jump) {
    const el = document.querySelector(`#grid [data-n="${d.jump}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1500);
  }
});
function pick(k, value) {
  const picked = state.filters[k];
  state.filters[k] = picked.includes(value) ? picked.filter((v) => v !== value) : [...picked, value];
  applyFilters();
}
document.addEventListener('input', (e) => {
  const { id, value, dataset: d } = e.target;
  if (id === 'size') {
    document.documentElement.style.setProperty('--tile', `${value}px`);
    storage('tile', value);
  } else if (id === 'query') {
    state.filters.query = value;
    applyFilters();
  } else if (id === 'sort') {
    // The direction carries over, except that reveal dates start with the newest.
    state.desc = value === 'revealed' || (state.sort !== 'revealed' && state.desc);
    state.sort = value;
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
document.addEventListener('mousedown', (e) => {
  if (e.target.closest('.options')) e.preventDefault(); // keep the focus in the search field
});
document.addEventListener('focusout', (e) => {
  if (e.target.dataset?.combo) closeOptions(e.target.dataset.combo);
});
document.addEventListener('keydown', (e) => {
  if (e.target.dataset?.combo) return comboKey(e, e.target.dataset.combo);
  if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.target.matches('input, select') || e.target.closest('#filters')) return;
  const step = e.key === 'ArrowRight' ? 1 : -1;
  if ($('card').open) return document.querySelectorAll('[data-go]')[step > 0 ? 1 : 0].click();
  if (state.allSets) return;
  const sets = visibleSets();
  const next = sets[sets.findIndex((s) => s.code === state.code) + step];
  if (next) selectSet(next.code);
});
$('card').addEventListener('close', updateAddress);

// Links like index.html#BT-28, #EX14-077, #LM-09/BT23-013 or #BT-27?color=Red,Black open that set, card or filtered view.
function fromHash() {
  const [, target, options] = /^#?([^?]*)\??(.*)$/.exec(location.hash);
  const hash = decode(target);
  const params = readLink(options);
  const set = SETS.find((s) => s.code === hash || s.cards.some((c) => c.id === hash));
  if (set) state.code = set.code;
  state.filters = filtersFromLink(params, allCards());
  state.allSets = params.get('sets') === 'all';
  const [sort, desc] = (params.get('sort') ?? '').split('-');
  state.sort = Object.hasOwn(SORTS, sort) ? sort : 'number';
  state.desc = Object.hasOwn(SORTS, sort) && desc === 'desc';
  renderTop();
  renderSet();
  if (set && set.code !== hash) openCard(hash); else if ($('card').open) $('card').close();
}
window.addEventListener('hashchange', fromHash);
// On a PC, pictures come from its own folder, and any that are missing there come from the online storage.
if (ON_PC) document.addEventListener('error', ({ target }) => {
  const file = target.tagName === 'IMG' && target.getAttribute('src');
  if (file && file.startsWith('images/')) target.src = PICTURES + file;
}, true);
document.documentElement.style.setProperty('--tile', `${tileSize()}px`);
renderLatest();
fromHash();
document.querySelector('.set-chip[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
