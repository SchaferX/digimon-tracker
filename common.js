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
const place = (order, v) => (order?.includes(v) ? order.indexOf(v) : 99); // values nobody expected go last

function filterPanel() {
  const f = state.filters;
  const cards = pool();
  const group = (k, label, body, extra = '') => `<div class="filter filter-${k}" role="group" aria-label="${label}" tabindex="-1"><h3>${label}${extra}</h3>${body}</div>`;
  const facets = Object.entries(FACETS).filter(([, { own }]) => !own).map(([k, { label, order, names, search }]) => {
    // Choices come from every card being searched, plus any picked in another set, so a pick never disappears.
    const values = [...new Set([...countChoices(cards, noFilters(), k).keys(), ...f[k]])].sort((a, b) => place(order, a) - place(order, b));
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
const labelOf = (k, v) => FACETS[k].names?.[v] ?? v;
const comboInput = (k) => document.querySelector(`[data-combo="${k}"]`);

function findOptions(k, text) {
  const cards = pool();
  const counts = countChoices(cards, state.filters, k);
  const q = plain(text);
  const order = FACETS[k].order;
  const rank = (v) => (plain(v).startsWith(q) ? 0 : v.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(q)) ? 1 : 2);
  const n = (v) => counts.get(v) ?? 0;
  return [...new Set([...countChoices(cards, noFilters(), k).keys(), ...state.filters[k]])]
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
  const all = pool();
  const on = activeFilters(f);
  lastCards = cards;
  for (const k of Object.keys(FACETS)) {
    if (FACETS[k].own) continue; // the page shows this one itself
    if (FACETS[k].search) {
      const box = document.querySelector(`[data-picked="${k}"]`);
      if (box) box.innerHTML = f[k].map((v) => `<button data-unpick="${k}" value="${esc(v)}" aria-label="Remove ${esc(labelOf(k, v))}">${esc(labelOf(k, v))}<span aria-hidden="true">×</span></button>`).join('');
      continue;
    }
    if (!state.panel) continue; // counting is the slowest part, so it waits until the panel is open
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
  const done = document.querySelector('[data-done]');
  if (done) done.textContent = cards.length ? `Show ${cards.length} ${cards.length === 1 ? 'card' : 'cards'}` : 'No cards match';
  $('filters-count').textContent = on.filter((k) => !FACETS[k]?.own).length || '';
  const q = f.query.trim();
  const narrowed = Boolean(on.length || q || f.show !== 'all');
  $('chips').innerHTML = narrowed ? `${q ? filterChip('query', `Search: ${q}`) : ''}${on.map((k) => filterChip(k, filterText(f, k))).join('')}<button class="clear" data-clear="all">Clear all</button>` : '';
}
const filterChip = (k, text) => `<button class="filter-chip" data-clear="${k}" aria-label="Remove ${esc(text)}">${esc(text)}<span aria-hidden="true">×</span></button>`;

function filterText(f, k) {
  if (k in RANGES) {
    const [from, to] = f[k];
    return `${RANGES[k]}: ${from === to ? from : from === null ? `up to ${to}` : to === null ? `${from} or more` : `${from} to ${to}`}`;
  }
  const { label, names } = FACETS[k];
  if (f[k].length > 1 && FACETS[k].own) return `${f[k].length} ${FACETS[k].own}`;
  return k === 'alt' ? f[k].map((v) => names[v]).join('') : `${label}: ${f[k].map((v) => labelOf(k, v)).join(k === 'color' && f.colorAll ? ' and ' : ' or ')}`;
}

// ---------- cards ----------
/** "extra" is the small text at the bottom right. */
function cardTile(c, extra = '', fresh = false) {
  const art = c.art?.[0];
  return `<button class="tile ${fresh ? 'fresh' : ''}" data-card="${c.id}" data-n="${c.id}" title="${esc(c.name)}${fresh ? ' (new)' : ''}" style="${colorVars(c)}">
    <span class="face">${art ? `<img loading="lazy" src="${src(art)}" alt="${esc(c.name)}">` : `<span class="noart">${esc(c.name)}<br>(no picture yet)</span>`}</span>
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
    state.panel = !state.panel;
    t.setAttribute('aria-expanded', state.panel);
    $('filters').hidden = !state.panel;
    if (state.panel) updatePanel(lastCards);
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
  if (id === 'size') {
    document.documentElement.style.setProperty('--tile', `${value}px`);
    storage('tile', value);
  } else if (id === 'query') {
    state.filters.query = value;
    clearTimeout(typingTimer);
    if (TYPING_PAUSE) typingTimer = setTimeout(applyFilters, TYPING_PAUSE); else applyFilters();
  } else if (id === 'sort') {
    // The direction carries over, except that reveal dates start with the newest and prices with the highest.
    state.desc = HIGH_FIRST.includes(value) || (!HIGH_FIRST.includes(state.sort) && state.desc);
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
/** Keys for the search fields and the card details. Returns true if the page has nothing left to do. */
function sharedKey(e) {
  if (e.target.dataset?.combo) { comboKey(e, e.target.dataset.combo); return true; }
  if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.target.matches('input, select') || e.target.closest('#filters')) return true;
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
