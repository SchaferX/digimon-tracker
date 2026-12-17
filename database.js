// The all cards page. It loads data/database.js, and data/cards.js for the cards that the tracker follows.
const TYPING_PAUSE = 120; // searching on every key would feel slow on a phone
const PER_PAGE = 120; // the largest set has 115 cards, so every set fits on one page. Also fills rows of 2, 3, 4, 5, 6, 8 and 10
const SORTS = { set: 'Release', number: 'Card number', name: 'Name', level: 'Level', cost: 'Play cost', dp: 'DP', ...(PRICES && { price: 'Price' }) };
const DIRECTIONS = { set: ['Newest first', 'Oldest first'], name: ['A to Z', 'Z to A'] };
const FORM_OF_LEVEL = { 2: 'In-Training', 3: 'Rookie', 4: 'Champion', 5: 'Ultimate', 6: 'Mega', 7: 'Mega' }; // the wiki only writes the form down when it is another one

// ---------- cards ----------
// Both lists become one. If a card is in both, the tracker's copy is used, because it is updated daily.
const SETS = new Map();
const addSet = (code, name, date) => { if (!SETS.has(code)) SETS.set(code, { code, name, date: date ?? null, cards: [] }); return SETS.get(code); };
const seen = new Set();
for (const s of window.DCG_DATA?.sets ?? []) {
  for (const c of s.cards) {
    if (!c.name || c.reprint) continue; // an LM reprint is one more picture of a card that is already here
    const set = s.kind === 'LM' ? addSet('LM', 'Limited cards') : addSet(s.code, s.name, s.date);
    set.cards.push({ ...c, id: c.n, set: set.code });
    seen.add(c.n);
  }
}
for (const s of window.DCG_DATABASE?.sets ?? []) {
  const set = addSet(s.code, s.name, s.date);
  for (const c of s.cards) {
    if (seen.has(c.n)) continue;
    const art = (c.art ?? []).map((a) => { const [file, v] = a.split('?'); return { file: `images/${file}`, v }; });
    set.cards.push({ ...c, id: c.n, set: s.code, colors: c.colors ?? [], traits: c.traits ?? [], art, source: c.source && { name: c.source } });
  }
}
const byNumber = (() => { const { compare } = new Intl.Collator('en', { numeric: true }); return (a, b) => compare(a.n, b.n); })();
for (const s of SETS.values()) s.cards.sort(byNumber);
// Promo and LM cards came out over many years, so they have no date and go last.
const oldestFirst = [...SETS.values()].sort((a, b) => !a.date - !b.date || (a.date ?? '').localeCompare(b.date ?? '') || a.code.localeCompare(b.code, 'en', { numeric: true }));
const dated = oldestFirst.filter((s) => s.date);
const undated = oldestFirst.filter((s) => !s.date);
const newestFirst = [...[...dated].reverse(), ...undated];
const CARDS = newestFirst.flatMap((s) => s.cards);
const byId = new Map(CARDS.map((c) => [c.id, c]));
const ORDERS = { set: [CARDS, oldestFirst.flatMap((s) => s.cards)] };
ORDERS.number = [[...CARDS].sort(byNumber)];
ORDERS.number.push([...ORDERS.number[0]].reverse());
ORDERS.name = [[...CARDS].sort((a, b) => a.name.localeCompare(b.name))];
ORDERS.name.push([...ORDERS.name[0]].reverse());

const setName = (s) => (s.date ? `${s.code} ${s.name}` : s.name);
const isDigimon = (c) => ['Digimon', 'Digi-Egg', 'Dual', 'Ace'].includes(c.type);
Object.assign(FACETS, {
  form: { label: 'Form', of: (c) => c.form ?? (isDigimon(c) ? oneOrNone(FORM_OF_LEVEL[c.level]) : []), order: ['In-Training', 'Rookie', 'Champion', 'Ultimate', 'Mega', 'Armor Form', 'Hybrid', 'Stnd.', 'Sup.', 'Ult.', 'God', 'D-Reaper', 'Eater', 'Appmon', 'Unknown'] },
  limit: { label: 'Deck limit', of: (c) => oneOrNone(c.limit), order: Object.keys(LIMITS), names: LIMITS },
  set: { label: 'Set', of: (c) => [c.set], own: 'sets', order: newestFirst.map((s) => s.code), names: Object.fromEntries(newestFirst.map((s) => [s.code, setName(s)])) },
});

const KINDS = [['BT', 'Boosters'], ['EX', 'Extra boosters'], ['ST', 'Starter decks'], ['', 'Promos and others']];
const kindOf = (code) => { const kind = code.split('-')[0]; return KINDS.some(([k]) => k === kind) ? kind : ''; };
const setsOfKind = (kind) => newestFirst.filter((s) => kindOf(s.code) === kind).map((s) => s.code);

// "all" means the visitor asked for every card. Without it, and without a search or filter, the page starts empty.
const state = { filters: noFilters(), all: false, sort: 'set', desc: false, page: 1, panel: false, setPanel: false, several: false, shown: [], cards: [] };
const pool = () => CARDS;
const isStart = () => !state.all && !state.filters.query.trim() && !activeFilters(state.filters).length;
const number = (n) => n.toLocaleString('en-US');

// ---------- page ----------
function renderPage() {
  $('count').textContent = `${number(CARDS.length)} cards from ${SETS.size} sets`;
  $('cards').innerHTML = `
    <div class="tools">
      <div class="search-row"><input type="search" id="query" aria-label="Search cards" placeholder="Search by name, number, trait or effect" value="${esc(state.filters.query)}"></div>
      <div class="set-row">
        <button id="sets-button" class="sets-button" data-sets aria-expanded="${state.setPanel}" aria-controls="sets"></button>
        <section id="sets" class="set-panel" aria-label="Choose sets" ${state.setPanel ? '' : 'hidden'}>${setPanel()}</section>
      </div>
      <button id="filters-button" class="filters-button" data-panel aria-expanded="${state.panel}" aria-controls="filters">Filters<span id="filters-count" class="badge"></span></button>
      <div class="sort"><label for="sort">Sort by</label><select id="sort">${Object.entries(SORTS).map(([k, label]) => `<option value="${k}" ${state.sort === k ? 'selected' : ''}>${label}</option>`).join('')}</select><button id="direction" data-direction></button></div>
      <label class="size">Size <input type="range" id="size" min="50" max="260" step="10" value="${tileSize()}"></label>
    </div>
    <section id="filters" class="filters" aria-label="Filters" ${state.panel ? '' : 'hidden'}>${filterPanel()}</section>
    <div class="active"><p id="match-count" role="status"></p><div id="chips"></div><div id="pages-top" class="pager"></div></div>
    <div id="grid" class="grid"></div>
    <nav id="pages" class="pager" aria-label="Result pages"></nav>`;
  renderGrid();
}

function renderGrid() {
  const { filters: f, sort, desc } = state;
  const start = isStart();
  const found = start ? [] : (ORDERS[sort]?.[Number(desc)] ?? CARDS).filter(matcher(f));
  state.cards = ORDERS[sort] ? found : sortCards(found, sort, desc);
  state.shown = state.cards.map((c) => c.id);
  drawPage();

  updatePanel(start ? CARDS : state.cards);
  updateSets();
  const direction = DIRECTIONS[sort] ?? ['Low to high', 'High to low'];
  $('direction').innerHTML = `<span aria-hidden="true">${desc ? '↓' : '↑'}</span>${direction[Number(desc)]}`;
  $('direction').title = `Switch to ${direction[Number(!desc)].toLowerCase()}`;
}

const tile = (c) => cardTile(c, `<span class="extra">${moreArt(c)}${esc(c.rarity)}</span>`);
const lastPage = () => Math.max(1, Math.ceil(state.cards.length / PER_PAGE));
// Only one page of cards exists at a time, so the page stays light however many cards match.
function drawPage() {
  const total = state.cards.length;
  state.page = Math.min(Math.max(1, state.page), lastPage());
  const from = (state.page - 1) * PER_PAGE;
  $('grid').className = total ? 'grid' : 'empty';
  $('grid').innerHTML = total ? state.cards.slice(from, from + PER_PAGE).map(tile).join('') : isStart() ? startScreen() : '<strong>No cards match</strong>Try a different search, or clear the filters.';
  $('match-count').innerHTML = isStart() ? '' : lastPage() > 1 ? `<b>${number(from + 1)} to ${number(Math.min(from + PER_PAGE, total))}</b> of ${number(total)} cards` : `<b>${number(total)}</b> ${total === 1 ? 'card' : 'cards'}`;
  $('pages-top').innerHTML = lastPage() > 1 ? `${step(-1)}${step(1)}` : '';
  $('pages').innerHTML = lastPage() > 1 ? `${step(-1)}${pageNumbers().map((n) => (n ? `<button data-page="${n}" ${n === state.page ? 'aria-current="page"' : ''} aria-label="Page ${n}">${n}</button>` : '<span>…</span>')).join('')}${step(1)}` : '';
}
const step = (by) => `<button data-page="${state.page + by}" ${state.page + by < 1 || state.page + by > lastPage() ? 'disabled' : ''} aria-label="${by < 0 ? 'Previous' : 'Next'} page">${by < 0 ? '‹' : '›'}</button>`;
/** The first, last and nearby pages, with 0 for a gap: 1 0 6 7 8 0 39 */
function pageNumbers() {
  const last = lastPage();
  const near = [...new Set([1, state.page - 1, state.page, state.page + 1, last])].filter((n) => n >= 1 && n <= last);
  return near.flatMap((n, i) => (i && n - near[i - 1] === 2 ? [n - 1, n] : i && n - near[i - 1] > 2 ? [0, n] : [n]));
}
function goToPage(n) {
  clearTimeout(addressTimer);
  history.replaceState(null, '', address()); // the page being left, so the browser's back button returns to it
  state.page = n;
  drawPage();
  history.pushState(null, '', address());
  document.querySelector('.active').scrollIntoView({ block: 'start' });
}

function startScreen() {
  const newest = dated.filter((s) => s.date <= today).at(-1);
  return `<strong>Search for a card, or choose a set</strong>You can also start with one of these.
    <p class="start">${newest ? `<button data-pickset="${newest.code}">Newest set: ${esc(setName(newest))}</button>` : ''}<button data-all>All ${number(CARDS.length)} cards</button></p>`;
}

// ---------- set selector ----------
function setPanel() {
  const option = (code) => {
    const s = SETS.get(code);
    return `<button data-pickset="${code}" title="${esc(setName(s))}"><b>${s.date ? code : esc(s.name)}</b>${s.date ? `<span>${esc(s.name)}</span>` : ''}<small></small></button>`;
  };
  return `<div class="set-top"><div class="segmented" role="group" aria-label="How many sets"><button data-several="">One set</button><button data-several="1">Several sets</button></div>
      <button class="clear" data-all>All sets</button><button class="clear" data-sets>Close</button></div>
    <div class="set-list">${KINDS.map(([kind, label]) => `<div role="group" aria-label="${label}"><h3>${label}<button class="clear" data-kind="${kind}"></button></h3><div class="set-options">${setsOfKind(kind).map(option).join('')}</div></div>`).join('')}</div>`;
}
// Updated in place, so the list keeps its scroll position.
function updateSets() {
  const picked = state.filters.set;
  const names = picked.map((code) => setName(SETS.get(code)));
  const text = !names.length ? (isStart() ? 'Choose a set' : 'All sets') : names.length === 1 ? names[0] : `${names.length} sets: ${picked.map((code) => (SETS.get(code).date ? code : SETS.get(code).name)).join(', ')}`;
  $('sets-button').innerHTML = `<span class="muted">Set</span><b>${esc(text)}</b><i aria-hidden="true"></i>`;
  if (!state.setPanel) return;
  const counts = countChoices(CARDS, state.filters, 'set');
  document.querySelectorAll('#sets [data-pickset]').forEach((el) => {
    const n = counts.get(el.dataset.pickset) ?? 0;
    el.setAttribute('aria-pressed', picked.includes(el.dataset.pickset));
    el.querySelector('small').textContent = n;
    el.classList.toggle('none', !n);
  });
  document.querySelectorAll('#sets [data-several]').forEach((el) => el.setAttribute('aria-pressed', Boolean(el.dataset.several) === state.several));
  document.querySelectorAll('#sets [data-kind]').forEach((el) => {
    el.hidden = !state.several;
    el.textContent = setsOfKind(el.dataset.kind).every((code) => picked.includes(code)) ? 'Remove all' : 'Select all';
  });
}
function openSets(open) {
  state.setPanel = open;
  $('sets').hidden = !open;
  $('sets-button').setAttribute('aria-expanded', open);
  updateSets();
}
function chooseSets(codes) {
  state.filters.set = newestFirst.map((s) => s.code).filter((code) => codes.includes(code));
  state.all = false;
  applyFilters();
}
function pickSet(code) {
  const picked = state.filters.set;
  if (state.several) return chooseSets(picked.includes(code) ? picked.filter((v) => v !== code) : [...picked, code]);
  chooseSets(picked.length === 1 && picked[0] === code ? [] : [code]);
  closeSets();
}
function closeSets() {
  if (!state.setPanel) return;
  openSets(false);
  $('sets-button').focus({ preventScroll: true });
}

function applyFilters() {
  state.page = 1;
  renderGrid();
  updateAddress();
}

const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
function releaseNote(s) {
  if (!s.date) return '';
  const [y, m, d] = s.date.split('-').map(Number);
  const date = new Date(y, m - 1, d || 1).toLocaleDateString('en-US', { year: 'numeric', month: 'long', ...(d && { day: 'numeric' }) });
  return `, ${s.date > today ? 'out' : 'released'} ${date}`;
}

function openCard(id, artIndex = 0) {
  const c = byId.get(id);
  if (!c) return;
  const s = SETS.get(c.set);
  const list = state.shown.includes(id) ? state.shown : s.cards.map((x) => x.id);
  showCard(c, list, { artIndex, form: FACETS.form.of(c), notes: [c.source ? `From <b>${esc(c.source.name)}</b>` : `From <b>${esc(setName(s))}</b>${releaseNote(s)}`] });
}

// ---------- address ----------
function address() {
  if ($('card').open) return `#${$('card').dataset.id}`;
  const options = [...(state.all && !state.filters.set.length ? ['set=all'] : []), ...filtersToLink(state.filters), ...(state.sort === 'set' && !state.desc ? [] : [`sort=${state.sort}${state.desc ? '-desc' : ''}`]), ...(state.page > 1 ? [`page=${state.page}`] : [])];
  return options.length ? `#?${options.join('&')}` : location.pathname + location.search;
}
const updateAddress = () => setAddress(address);

// Links like database.html#BT7-002, #BT-07 or #?color=Red&set=BT-07&page=2 open that card, set or filtered view.
function fromHash() {
  const [, target, options] = /^#?([^?]*)\??(.*)$/.exec(location.hash);
  const hash = decode(target);
  const params = readLink(options);
  state.filters = filtersFromLink(params, CARDS);
  if (SETS.has(hash)) state.filters.set = [hash];
  state.all = params.get('set') === 'all';
  state.page = Number(/^\d{1,3}$/.exec(params.get('page') ?? '')?.[0] ?? 1);
  state.several ||= state.filters.set.length > 1;
  const [sort, desc] = (params.get('sort') ?? '').split('-');
  state.sort = Object.hasOwn(SORTS, sort) ? sort : 'set';
  state.desc = Object.hasOwn(SORTS, sort) && desc === 'desc';
  renderPage();
  if (byId.has(hash)) openCard(hash); else if ($('card').open) $('card').close();
}

document.addEventListener('click', (e) => {
  if (e.target === $('card')) return $('card').close(); // clicked the backdrop
  const t = e.target.closest('button, [data-option], [data-combo]');
  if (state.setPanel && !e.target.closest('.set-row')) openSets(false);
  if (!t) return;
  const d = t.dataset;
  if (d.clear === 'all') state.all = false; // back to the empty start
  if (d.pickset) pickSet(d.pickset);
  else if (d.page) goToPage(Number(d.page));
  else if ('sets' in d) { if (state.setPanel) closeSets(); else openSets(true); }
  else if ('several' in d) { state.several = Boolean(d.several); updateSets(); }
  else if ('kind' in d) {
    const codes = setsOfKind(d.kind);
    const picked = state.filters.set;
    chooseSets(codes.every((code) => picked.includes(code)) ? picked.filter((code) => !codes.includes(code)) : [...picked, ...codes]);
  } else if ('all' in d) {
    state.filters.set = [];
    state.all = true;
    applyFilters();
    closeSets();
  } else sharedClick(t);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.setPanel && !$('card').open) return closeSets();
  sharedKey(e);
});
window.addEventListener('hashchange', fromHash);
if (CARDS.length) fromHash(); else $('cards').innerHTML = '<div class="empty"><strong>No card data yet</strong>Run “node database.mjs” in the tracker folder, then reload this page.</div>';
