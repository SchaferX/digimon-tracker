const SETS = window.DCG_DATA?.sets ?? [];
const KINDS = { ALL: 'All sets', BT: 'Boosters', EX: 'Extra boosters', ST: 'Starter decks', LM: 'LM packs', PROMO: 'Promos' };
const KIND_NAMES = { BT: 'Booster', EX: 'Extra booster', ST: 'Starter deck', AD: 'Advanced booster', RB: 'Reboot booster', LM: 'Limited card pack', PROMO: 'Promo cards' };
const DATE_SOURCES = { official: 'Confirmed by Bandai', retailer: 'From retailer listings', wiki: 'From the wiki, not confirmed', manual: 'Entered by hand' };
const NEW_FOR_DAYS = 3;
const SORTS = { number: 'Number', revealed: 'Reveal date', level: 'Level', cost: 'Play cost', dp: 'DP' };
const TYPING_PAUSE = 0; // few enough cards to search on every key

const revealed = (set) => set.cards.filter((c) => c.name);
// Reprints in an LM pack share their number with the original card, so they get their own link: #LM-09/BT23-013.
for (const s of SETS) for (const c of s.cards) Object.assign(c, { id: c.reprint ? `${s.code}/${c.n}` : c.n, ...(c.reprint && { pack: s.code }) });
const isNew = (c) => Date.now() - new Date(c.revealed) < NEW_FOR_DAYS * 864e5;

const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
const isReleased = (s) => Boolean(s.date) && s.date < today.slice(0, s.date.length);
const regular = SETS.filter((s) => s.kind !== 'LM' && s.kind !== 'PROMO'); // the page opens on the next one of these
const nextSet = regular.find((s) => s.date && !isReleased(s)) ?? regular[0] ?? SETS[0];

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

// ---------- cards ----------
// Updates everything around the cards: the panel, the counts and the toolbar.
function updateFilters(cards) {
  updatePanel(cards);
  const f = state.filters;
  const all = pool();
  const on = activeFilters(f);
  const known = all.filter((c) => c.name).length;
  const totals = { all: `All ${all.length}`, revealed: `Revealed ${known}`, missing: `Missing ${all.length - known}` };
  document.querySelectorAll('[data-show]').forEach((b) => {
    b.textContent = totals[b.dataset.show];
    b.setAttribute('aria-pressed', b.dataset.show === f.show);
  });
  $('legend').hidden = !cards.some((c) => c.name && isNew(c));
  document.querySelectorAll('[data-scope]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.scope === 'all') === state.allSets));
  $('query').placeholder = `Search ${state.allSets ? 'all sets' : state.code === 'PROMO' ? 'promos' : state.code} by name, trait or effect`;
  const direction = state.sort === 'revealed' ? ['Oldest first', 'Newest first'] : ['Low to high', 'High to low'];
  $('direction').innerHTML = `<span aria-hidden="true">${state.desc ? '↓' : '↑'}</span>${direction[Number(state.desc)]}`;
  $('direction').title = `Switch to ${direction[Number(!state.desc)].toLowerCase()}`;

  const q = f.query.trim();
  const narrowed = Boolean(on.length || q || f.show !== 'all');
  // A search for a card number works on unrevealed cards too, so it needs no note.
  const byNumber = !on.length && all.some((c) => c.n.toLowerCase().includes(q.toLowerCase()));
  const hidden = f.show === 'revealed' || byNumber ? 0 : all.filter((c) => !c.name && !matches(c, f)).length;
  $('match-count').innerHTML = narrowed ? `<b>${cards.length}</b> ${cards.length === 1 ? 'card matches' : 'cards match'}${state.allSets ? ' in all sets' : ''}${hidden ? ` <span class="muted">${hidden} unrevealed ${hidden === 1 ? 'card is' : 'cards are'} hidden</span>` : ''}` : '';
}

function applyFilters() {
  renderGrid();
  updateAddress();
}

function renderGrid() {
  const f = state.filters;
  const cards = sortCards(pool().filter(matcher(f)), state.sort, state.desc);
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
  return cardTile(c, compact ? '' : `<span class="extra">${c.reprint && state.allSets ? `<span class="alts">${c.pack} </span>` : moreArt(c)}${esc(c.rarity)}</span>`, !compact && isNew(c));
}

function openCard(id, artIndex = 0) {
  const set = SETS.find((s) => s.cards.some((c) => c.id === id && c.name));
  if (!set) return;
  const c = set.cards.find((x) => x.id === id);
  const list = state.shown.includes(id) ? state.shown : revealed(set).map((x) => x.id);
  showCard(c, list, {
    artIndex,
    notes: [
      c.source && `From <b>${esc(c.source.name)}</b>${c.source.dates ? `, ${esc(c.source.dates)}` : ''}`,
      c.reprint && `Reprint with new art in <b>${set.code} ${esc(set.name)}</b>`,
    ].filter(Boolean),
    revealed: `${c.reprint ? 'New art revealed' : 'Revealed'} ${new Date(c.revealed).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`,
  });
}

function updateAddress() {
  setAddress(() => {
    const options = [...(state.allSets ? ['sets=all'] : []), ...filtersToLink(state.filters), ...(state.sort === 'number' && !state.desc ? [] : [`sort=${state.sort}${state.desc ? '-desc' : ''}`])];
    return $('card').open ? `#${$('card').dataset.id}` : `#${state.code}${options.length ? `?${options.join('&')}` : ''}`;
  });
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
  if (!t || sharedClick(t)) return;
  const d = t.dataset;
  if (d.kind) {
    state.kind = d.kind;
    const sets = visibleSets();
    if (!state.allSets && sets.length && !sets.some((s) => s.code === state.code)) selectSet((sets.find((s) => s.date && !isReleased(s)) ?? sets[0]).code); else renderTop();
  } else if (d.set) selectSet(d.set);
  else if (d.scope) { if ((d.scope === 'all') !== state.allSets) searchAllSets(d.scope === 'all'); }
  else if (d.show) {
    state.filters.show = d.show;
    applyFilters();
  } else if (d.jump) {
    const el = document.querySelector(`#grid [data-n="${d.jump}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1500);
  }
});
document.addEventListener('keydown', (e) => {
  if (sharedKey(e) || state.allSets) return;
  const step = e.key === 'ArrowRight' ? 1 : -1;
  const sets = visibleSets();
  const next = sets[sets.findIndex((s) => s.code === state.code) + step];
  if (next) selectSet(next.code);
});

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
renderLatest();
fromHash();
document.querySelector('.set-chip[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
