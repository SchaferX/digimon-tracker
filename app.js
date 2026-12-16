const SETS = window.DCG_DATA?.sets ?? [];
const COLORS = { Red: '#e6002e', Blue: '#2a93d1', Yellow: '#f6d41b', Green: '#00a878', Black: '#5b6472', Purple: '#8b4fd8', White: '#f1f5f9' };
const KINDS = { ALL: 'All sets', BT: 'Boosters', EX: 'Extra boosters', ST: 'Starter decks' };
const KIND_NAMES = { BT: 'Booster', EX: 'Extra booster', ST: 'Starter deck', AD: 'Advanced booster', RB: 'Reboot booster' };
const DATE_SOURCES = { official: 'Confirmed by Bandai', retailer: 'From retailer listings', wiki: 'From the wiki, not confirmed', manual: 'Entered by hand' };
const NEW_FOR_DAYS = 3;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const src = (img) => esc(`${img.file}?v=${img.v}`);
const revealed = (set) => set.cards.filter((c) => c.name);
const isNew = (c) => Date.now() - new Date(c.revealed) < NEW_FOR_DAYS * 864e5;
const colorVars = (c) => { const a = COLORS[c.colors[0]] ?? '#94a3b8'; return `--c1:${a};--c2:${COLORS[c.colors[1]] ?? a}`; };

const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
const isReleased = (s) => Boolean(s.date) && s.date < today.slice(0, s.date.length);
const nextSet = SETS.find((s) => s.date && !isReleased(s)) ?? SETS[0];

const state = { kind: 'ALL', code: nextSet?.code, show: 'all', color: '', rarity: '', sort: 'number', query: '', shown: [] };
const current = () => SETS.find((s) => s.code === state.code);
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
  let html = '';
  for (let i = from; i <= to; i++) {
    const sets = visibleSets().filter((s) => s.date && index(s.date) === i);
    const label = new Date(Math.floor(i / 12), i % 12).toLocaleDateString('en-US', { month: 'short', ...((i === from || i % 12 === 0) && { year: 'numeric' }) });
    html += `<div class="month ${sets.length ? 'busy' : ''}"><h3>${label}</h3><div class="sets">${sets.map(chip).join('')}</div></div>`;
  }
  const undated = visibleSets().filter((s) => !s.date);
  if (undated.length) html += `<div class="month busy"><h3>Date TBA</h3><div class="sets">${undated.map(chip).join('')}</div></div>`;
  $('timeline').innerHTML = html;
}

function chip(s) {
  const n = revealed(s).length;
  return `<button class="set-chip kind-${s.kind}" data-set="${s.code}" aria-current="${s.code === state.code}">
    <span class="row"><b>${s.code}</b><span>${s.date?.length > 7 ? dateText(s.date, { year: undefined, month: 'short' }) : 'Day TBA'}</span></span>
    <span class="title">${esc(s.name)}</span>
    <span class="bar" title="${n} of ${s.total || '?'} revealed"><i style="width:${s.total ? (n / s.total) * 100 : 0}%"></i></span>
  </button>`;
}

function renderLatest() {
  const cards = SETS.flatMap(revealed).sort((a, b) => b.revealed.localeCompare(a.revealed) || a.n.localeCompare(b.n)).slice(0, 20);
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
  const missing = s.cards.length - n;
  const rarities = Object.entries(s.rarities ?? {}).map(([r, count]) => {
    const have = s.cards.filter((c) => c.rarity === r).length;
    return `<div><span><b>${r}</b>${have}/${count}</span><span class="bar"><i style="width:${Math.min(100, (have / count) * 100)}%"></i></span></div>`;
  }).join('');
  const option = (value, label, selected) => `<option value="${value}" ${selected ? 'selected' : ''}>${label}</option>`;

  $('set').className = `panel kind-${s.kind}`;
  $('set').innerHTML = `
    <div class="set-head ${s.pack ? '' : 'bare'}">
      ${s.pack ? `<img class="pack" src="${src(s.pack)}" alt="${s.code} packaging">` : ''}
      <div>
        <p class="code">${s.code}</p>
        <h2>${esc(s.name)}</h2>
        <dl class="facts">
          <div><dt>English release</dt><dd>${dateText(s.date)}${countdown(s.date) ? `, ${countdown(s.date)}` : ''}<small>${s.dateFrom === 'wiki' && isReleased(s) ? 'From the wiki' : DATE_SOURCES[s.dateFrom] ?? ''}</small></dd></div>
          ${s.preRelease && s.preRelease !== s.date ? `<div><dt>Store pre-release</dt><dd>${dateText(s.preRelease)}</dd></div>` : ''}
          <div><dt>Product</dt><dd>${KIND_NAMES[s.kind] ?? s.kind}${s.block ? `, block ${esc(s.block)}` : ''}</dd></div>
          ${s.msrp ? `<div><dt>MSRP</dt><dd>${esc(s.msrp)}</dd></div>` : ''}
        </dl>
        <p class="links">${s.official ? `<a href="${esc(s.official)}" target="_blank" rel="noopener">Official page</a>` : ''}${s.wiki ? `<a href="${esc(s.wiki)}" target="_blank" rel="noopener">Wiki page</a>` : ''}</p>
      </div>
      ${s.total ? `<div class="progress">
        <p class="big"><b>${n}</b> of ${s.total} cards revealed</p>
        <span class="bar"><i style="width:${(n / s.total) * 100}%"></i></span>
        <p class="muted">${missing ? `${missing} still missing.` : 'Every card is out.'} ${!s.totalSure && !(isReleased(s) && !missing) ? 'Set size is an estimate until Bandai announces it.' : s.kind === 'ST' ? 'Reprints and alternate arts not counted.' : 'Alternate arts not counted.'}</p>
        ${rarities && `<div class="rarities">${rarities}</div>`}
      </div>` : ''}
    </div>
    ${s.cards.length ? `
    <div class="map" aria-hidden="true">${s.cards.map((c) => `<a data-jump="${c.n}" title="${c.n}${c.name ? ` ${esc(c.name)}` : ' not revealed'}" ${c.name ? `class="on" style="${colorVars(c)}"` : ''}></a>`).join('')}</div>
    <div class="tools">
      <div class="segmented" role="group" aria-label="Show cards">
        ${[['all', `All ${s.cards.length}`], ['revealed', `Revealed ${n}`], ['missing', `Missing ${missing}`]].map(([k, l]) => `<button data-show="${k}" aria-pressed="${state.show === k}">${l}</button>`).join('')}
      </div>
      <input type="search" id="query" placeholder="Search name, trait or effect" aria-label="Search cards" value="${esc(state.query)}">
      <select id="color" aria-label="Color">${option('', 'Any color')}${Object.keys(COLORS).map((c) => option(c, c, state.color === c)).join('')}</select>
      <select id="rarity" aria-label="Rarity">${option('', 'Any rarity')}${['C', 'U', 'R', 'SR', 'UR', 'SEC'].map((r) => option(r, r, state.rarity === r)).join('')}</select>
      <select id="sort" aria-label="Order">${option('number', 'By number')}${option('new', 'Newest first', state.sort === 'new')}</select>
      <label class="size">Size <input type="range" id="size" min="50" max="260" step="10" value="${tileSize()}"></label>
    </div>
    ${s.cards.some((c) => c.name && isNew(c)) ? `<p class="legend">Revealed in the last ${NEW_FOR_DAYS} days</p>` : ''}
    <div id="grid" class="grid"></div>` : `
    <div class="empty" style="margin-top:22px"><strong>No card list yet</strong>This set has been announced, but there are no card numbers to track. They will show up here after an update.</div>`}`;
  if (s.cards.length) renderGrid();
}

function renderGrid() {
  const q = state.query.trim().toLowerCase();
  const cards = current().cards.filter((c) => {
    if (state.show === 'revealed' && !c.name) return false;
    if (state.show === 'missing' && c.name) return false;
    if (state.color && !c.colors?.includes(state.color)) return false;
    if (state.rarity && c.rarity !== state.rarity) return false;
    if (q && ![c.n, c.name, c.jp, c.type, c.artist, ...(c.traits ?? []), ...(c.text ?? []).flat()].some((v) => v?.toLowerCase().includes(q))) return false;
    return true;
  });
  if (state.sort === 'new') cards.sort((a, b) => (b.revealed ?? '').localeCompare(a.revealed ?? ''));
  state.shown = cards.filter((c) => c.name).map((c) => c.n);
  $('grid').className = cards.length ? 'grid' : 'empty';
  $('grid').innerHTML = cards.map((c) => tile(c)).join('') || '<strong>No cards match</strong>Try a different search or clear the filters.';
}

function tile(c, compact) {
  if (!c.name) {
    return `<div class="tile missing" data-n="${c.n}"><span class="face">${c.n.split('-')[1]}${c.egg ? '<small>Digi-Egg</small>' : ''}</span><span class="cap">${c.n}</span></div>`;
  }
  const art = c.art?.[0];
  const alts = (c.art?.length ?? 0) - 1;
  const fresh = !compact && isNew(c);
  return `<button class="tile ${fresh ? 'fresh' : ''}" data-card="${c.n}" data-n="${c.n}" title="${esc(c.name)}${fresh ? ' (new)' : ''}" style="${colorVars(c)}">
    <span class="face">${art ? `<img loading="lazy" src="${src(art.thumb)}" alt="${esc(c.name)}">` : `<span class="noart">${esc(c.name)}<br>(no picture yet)</span>`}</span>
    <span class="cap"><span>${c.n}</span>${compact ? '' : `<span class="extra">${alts > 0 ? `<span class="alts">+${alts} art </span>` : ''}${esc(c.rarity)}</span>`}</span></button>`;
}

// ---------- card details ----------
const markup = (text) => esc(text)
  .replace(/^(?:\[[^\]]+\] ?|\{[^}]+\} ?)+/gm, (m) => m.replace(/[[{]([^\]}]+)[\]}]/g, '<mark>$1</mark>'))
  .replace(/&#60;(.+?)&#62;/g, '<mark class="kw">$1</mark>')
  .replace(/\((Once Per Turn|Twice Per Turn)\)/g, '<mark class="once">$1</mark>');

function openCard(n, artIndex = 0) {
  const set = SETS.find((s) => s.cards.some((c) => c.n === n && c.name));
  if (!set) return;
  const c = set.cards.find((x) => x.n === n);
  const list = set.code === state.code && state.shown.includes(n) ? state.shown : revealed(set).map((x) => x.n);
  const at = list.indexOf(n);
  const art = c.art?.[artIndex];
  const stats = [['Level', c.level], [c.type === 'Option' ? 'Use cost' : 'Play cost', c.cost], ['Digivolve cost', c.evo], ['DP', c.dp], ['Rarity', c.rarity]].filter(([, v]) => v);
  $('card').innerHTML = `<div class="detail">
    <div class="art">
      ${art ? `<img src="${src(art.full)}" alt="${esc(c.name)} card">` : '<div class="empty">No picture yet</div>'}
      ${c.art?.length > 1 ? `<div class="arts">${c.art.map((a, i) => `<button data-art="${i}" aria-pressed="${i === artIndex}" aria-label="Art ${i + 1}"><img src="${src(a.thumb)}" alt=""></button>`).join('')}</div>` : ''}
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
      </div>
      ${stats.length ? `<dl class="stats">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      ${(c.text ?? []).map(([label, text]) => `<div class="text-block"><h3>${esc(label)}</h3><p>${markup(text)}</p></div>`).join('')}
      ${c.manual ? '<p class="muted">Added by hand. Full details appear once the wiki has this card.</p>' : ''}
      <p class="foot"><span>Revealed ${new Date(c.revealed).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</span>${c.artist ? `<span>Art by ${esc(c.artist)}</span>` : ''}<a href="https://digimoncardgame.fandom.com/wiki/${c.n}" target="_blank" rel="noopener">Wiki page</a></p>
    </div></div>`;
  $('card').dataset.n = n;
  if (!$('card').open) $('card').showModal();
  history.replaceState(null, '', `#${n}`);
}

function selectSet(code) {
  Object.assign(state, { code, show: 'all', color: '', rarity: '', query: '' });
  history.replaceState(null, '', `#${code}`);
  renderTop();
  renderSet();
}

// ---------- events ----------
document.addEventListener('click', (e) => {
  if (e.target === $('card')) return $('card').close(); // clicked the backdrop
  const t = e.target.closest('button, [data-jump]');
  if (!t) return;
  const d = t.dataset;
  if (d.kind) {
    state.kind = d.kind;
    const sets = visibleSets();
    if (sets.length && !sets.some((s) => s.code === state.code)) selectSet((sets.find((s) => s.date && !isReleased(s)) ?? sets[0]).code); else renderTop();
  } else if (d.set) selectSet(d.set);
  else if (d.card) openCard(d.card);
  else if (d.go) openCard(d.go);
  else if (d.art) openCard($('card').dataset.n, Number(d.art));
  else if ('close' in d) $('card').close();
  else if (d.show) {
    state.show = d.show;
    document.querySelectorAll('[data-show]').forEach((b) => b.setAttribute('aria-pressed', b === t));
    renderGrid();
  } else if (d.jump) {
    const el = document.querySelector(`#grid [data-n="${d.jump}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1500);
  }
});
document.addEventListener('input', (e) => {
  const { id, value } = e.target;
  if (id === 'size') {
    document.documentElement.style.setProperty('--tile', `${value}px`);
    storage('tile', value);
  } else if (['query', 'color', 'rarity', 'sort'].includes(id)) {
    state[id] = value;
    renderGrid();
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.target.matches('input, select')) return;
  const step = e.key === 'ArrowRight' ? 1 : -1;
  if ($('card').open) return document.querySelectorAll('[data-go]')[step > 0 ? 1 : 0].click();
  const sets = visibleSets();
  const next = sets[sets.findIndex((s) => s.code === state.code) + step];
  if (next) selectSet(next.code);
});
$('card').addEventListener('close', () => history.replaceState(null, '', `#${state.code}`));

// Links like index.html#BT-28 or index.html#EX14-077 open that set or card.
function fromHash() {
  const hash = decodeURIComponent(location.hash.slice(1));
  const set = SETS.find((s) => s.code === hash || s.cards.some((c) => c.n === hash));
  if (set) state.code = set.code;
  renderTop();
  renderSet();
  if (set && set.code !== hash) openCard(hash);
}
window.addEventListener('hashchange', fromHash);
document.documentElement.style.setProperty('--tile', `${tileSize()}px`);
renderLatest();
fromHash();
document.querySelector('.set-chip[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
