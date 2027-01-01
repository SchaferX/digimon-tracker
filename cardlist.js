// The searchable list of cards, with its set selector, filters, sorting and result pages. Shared by the all cards page (database.js) and the collection page (collection.js).
// Loaded after allcards.js and before them. Each page has its own: state, pool() = the cards being searched, choosePool() = the same but worked out again (the collection page has a card in it once for every version), drawn() = called after every draw, isStart() = nothing was asked for yet,
// renderPage(), tile(c), startScreen(), nothingFound(), cardWord(amount), pageClick(button), pageLink() and readPageLink(params) = its own part of the address.
const TYPING_PAUSE = 120; // searching on every key would feel slow on a phone
const PER_PAGE = 120; // the largest set has 115 cards, so every set fits on one page. Also fills rows of 2, 3, 4, 5, 6, 8 and 10
const SORTS = { set: 'Release', number: 'Number', name: 'Name', level: 'Level', cost: 'Play cost', dp: 'DP', ...(PRICES && { price: 'Price' }) };
const DIRECTIONS = { set: ['Newest first', 'Oldest first'], name: ['Name, A to Z', 'Name, Z to A'] };
const FORM_OF_LEVEL = { 2: 'In-Training', 3: 'Rookie', 4: 'Champion', 5: 'Ultimate', 6: 'Mega', 7: 'Mega' }; // the wiki only writes the form down when it is another one

// ---------- cards ----------
// SETS, CARDS and byId come from allcards.js.
const ORDERS = { set: [CARDS, oldestFirst.flatMap((s) => s.cards)] };
ORDERS.number = [[...CARDS].sort(byNumber)];
ORDERS.number.push([...ORDERS.number[0]].reverse());
ORDERS.name = [[...CARDS].sort((a, b) => a.name.localeCompare(b.name))];
ORDERS.name.push([...ORDERS.name[0]].reverse());

const isDigimon = (c) => ['Digimon', 'Digi-Egg', 'Dual', 'Ace'].includes(c.type);
Object.assign(FACETS, {
  form: { label: 'Form', of: (c) => c.form ?? (isDigimon(c) ? oneOrNone(FORM_OF_LEVEL[c.level]) : []), order: ['In-Training', 'Rookie', 'Champion', 'Ultimate', 'Mega', 'Armor Form', 'Hybrid', 'Stnd.', 'Sup.', 'Ult.', 'God', 'D-Reaper', 'Eater', 'Appmon', 'Unknown'] },
  limit: { label: 'Deck limit', of: (c) => oneOrNone(c.limit), order: Object.keys(LIMITS), names: LIMITS },
  set: { label: 'Set', of: (c) => [c.set], own: 'sets', short: (v) => (SETS.get(v).date ? v : SETS.get(v).name), order: newestFirst.map((s) => s.code), names: Object.fromEntries(newestFirst.map((s) => [s.code, setName(s)])) },
});

const KINDS = [['BT', 'Boosters'], ['EX', 'Extra boosters'], ['ST', 'Starter decks'], ['', 'Promos and others']];
const kindOf = (code) => { const kind = code.split('-')[0]; return KINDS.some(([k]) => k === kind) ? kind : ''; };
const setsOfKind = (kind) => newestFirst.filter((s) => kindOf(s.code) === kind).map((s) => s.code);

const number = (n) => n.toLocaleString('en-US');

/** What every list starts with. "all" means the visitor asked for every card. */
const listState = () => ({ filters: noFilters(), all: false, sort: 'set', desc: false, page: 1, panel: false, setPanel: false, shown: [], cards: [] });
const nothingAsked = () => !state.all && !state.filters.query.trim() && !activeFilters(state.filters).length;

// ---------- list ----------
/** The toolbar, filters and cards. Call renderGrid() and then showFilters(state.panel) after putting it in the page. */
const listHtml = () => `
    <div class="tools">
      ${searchHtml('Name, number, trait or effect')}
      <div class="set-row">
        <button id="sets-button" class="sets-button" data-sets aria-expanded="${state.setPanel}" aria-controls="sets"></button>
        <section id="sets" class="set-panel" aria-label="Choose sets" ${state.setPanel ? '' : 'hidden'}>${setPanel()}</section>
      </div>
      ${filtersButton()}
      ${sortHtml(SORTS, DIRECTIONS)}
    </div>
    <div class="results">${filtersHtml()}
      <div class="list">
        <div class="active"><p id="match-count" role="status"></p><div class="chips"></div><div id="pages-top" class="pager"></div>${sizeHtml()}</div>
        <div id="grid" class="grid"></div>
        <nav id="pages" class="pager" aria-label="Result pages"></nav>
      </div>
    </div>`;

function renderGrid() {
  const { filters: f, sort, desc } = state;
  const start = isStart();
  const matching = matcher(f);
  const here = new Map(); // number -> the card, or its versions
  for (const c of choosePool()) if (here.has(c.n)) here.get(c.n).push(c); else here.set(c.n, [c]);
  const found = start ? [] : (ORDERS[sort]?.[Number(desc)] ?? CARDS).flatMap((c) => here.get(c.n) ?? []).filter(matching);
  state.cards = ORDERS[sort] ? found : sortCards(found, sort, desc);
  state.shown = state.cards.map((c) => c.id);
  drawPage();

  updatePanel(start ? pool() : state.cards);
  updateSets();
  $('cards').classList.toggle('starting', start); // sorting and size have nothing to work on yet
  updateSize();
  drawn();
}

const lastPage = () => Math.max(1, Math.ceil(state.cards.length / PER_PAGE));
// Only one page of cards exists at a time, so the page stays light however many cards match.
function drawPage() {
  const total = state.cards.length;
  state.page = Math.min(Math.max(1, state.page), lastPage());
  const from = (state.page - 1) * PER_PAGE;
  $('grid').className = total ? 'grid' : 'empty';
  $('grid').innerHTML = total ? state.cards.slice(from, from + PER_PAGE).map(tile).join('') : isStart() ? startScreen() : nothingFound();
  $('match-count').innerHTML = isStart() ? '' : lastPage() > 1 ? `<b>${number(from + 1)} to ${number(Math.min(from + PER_PAGE, total))}</b> of ${number(total)} ${cardWord(total)}` : `<b>${number(total)}</b> ${cardWord(total)}`;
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


// ---------- set selector ----------
function setPanel() {
  const option = (code) => {
    const s = SETS.get(code);
    return `<button data-pickset="${code}" title="${esc(setName(s))}"><b>${s.date ? code : esc(s.name)}</b>${s.date ? `<span>${esc(s.name)}</span>` : ''}<small></small></button>`;
  };
  return `<div class="set-top"><p>Choose one or more sets</p><button class="clear" data-all>All sets</button><button class="primary" data-sets>Done</button></div>
    <div class="set-list">${KINDS.map(([kind, label]) => `<div role="group" aria-label="${label}"><h3>${label}<button class="clear" data-kind="${kind}"></button></h3><div class="set-options">${setsOfKind(kind).map(option).join('')}</div></div>`).join('')}</div>`;
}
// Updated in place, so the list keeps its scroll position.
function updateSets() {
  const picked = state.filters.set;
  const names = picked.map((code) => setName(SETS.get(code)));
  const text = !names.length ? (isStart() ? 'Choose a set' : 'All sets') : names.length === 1 ? names[0] : `${names.length} sets: ${picked.map((code) => (SETS.get(code).date ? code : SETS.get(code).name)).join(', ')}`;
  $('sets-button').innerHTML = `<span class="muted">Set</span><b>${esc(text)}</b><i aria-hidden="true"></i>`;
  if (!state.setPanel) return;
  const counts = survey(pool(), state.filters, ['set']).choices.get('set');
  document.querySelectorAll('#sets [data-pickset]').forEach((el) => {
    const n = counts.get(el.dataset.pickset) ?? 0;
    el.setAttribute('aria-pressed', picked.includes(el.dataset.pickset));
    el.querySelector('small').textContent = n;
    el.classList.toggle('none', !n);
  });
  document.querySelectorAll('#sets [data-kind]').forEach((el) => { el.textContent = setsOfKind(el.dataset.kind).every((code) => picked.includes(code)) ? 'Remove all' : 'Select all'; });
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
/** Every press adds or removes one set. The list stays open, so that choosing two sets needs no extra step. */
function pickSet(code) {
  const picked = state.filters.set;
  chooseSets(picked.includes(code) ? picked.filter((v) => v !== code) : [...picked, code]);
  if (!state.setPanel) $('sets-button').focus({ preventScroll: true }); // it was a button in the empty list, which is gone now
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

function openCard(id, artIndex) {
  const c = byId.get(id);
  if (!c) return;
  const s = SETS.get(c.set);
  const list = state.shown.includes(id) ? state.shown : s.cards.map((x) => (x.n === c.n ? id : x.id));
  showCard(c, list, { artIndex: artIndex ?? versionArt(c).index, form: FACETS.form.of(c), notes: [c.source ? `From <b>${esc(c.source.name)}</b>` : `From <b>${esc(setName(s))}</b>${releaseNote(s)}`] });
}

// ---------- address ----------
function address() {
  if ($('card').open && !guest) return cardAddress(); // a link to somebody's collection has to stay one
  const options = [...pageLink(), ...(state.all && !state.filters.set.length ? ['set=all'] : []), ...filtersToLink(state.filters), ...(state.sort === 'set' && !state.desc ? [] : [`sort=${state.sort}${state.desc ? '-desc' : ''}`]), ...(state.page > 1 ? [`page=${state.page}`] : [])];
  return options.length ? `#?${options.join('&')}` : location.pathname + location.search;
}
const updateAddress = () => setAddress(address);

// Links like database.html#BT7-002, #BT-07 or #?color=Red&set=BT-07&page=2 open that card, set or filtered view.
function fromHash() {
  const [, target, options] = /^#?([^?]*)\??(.*)$/.exec(location.hash);
  const hash = decode(target);
  const params = readLink(options);
  readPageLink(params);
  state.filters = filtersFromLink(params, CARDS);
  if (SETS.has(hash)) state.filters.set = [hash];
  state.all = params.get('set') === 'all';
  state.page = Number(/^\d{1,3}$/.exec(params.get('page') ?? '')?.[0] ?? 1);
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
  if ('done' in d && isStart()) { state.all = true; applyFilters(); } // the button says "Show 4,679 cards", so do that
  if (pageClick(t)) return;
  if (d.pickset) pickSet(d.pickset);
  else if (d.page) goToPage(Number(d.page));
  else if ('sets' in d) { if (state.setPanel) closeSets(); else openSets(true); }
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
warmUp(CARDS);
