// The economy page: what a booster box is worth, the cards that decide it, and the biggest price changes. See economy.mjs for the numbers.
const TYPING_PAUSE = 0;
const DATA = window.DCG_ECONOMY;
const FIRST_SETS = 10; // sets in the table before "Show all"
const NEW_FOR_DAYS = 42; // prices move a lot in the first weeks
const EVEN = [45, 55]; // a chance around half is too close to call, because the pull rates are estimates
const PERIODS = { 1: '1 day', 7: '7 days', 30: '30 days' };
const KINDS = { SR: 'Super rare', UR: 'Ultimate rare', SEC: 'Secret rare', alt: 'Alternate art', special: 'SP or rare pull', promo: 'Box promo', R: 'Rare', U: 'Uncommon', C: 'Common' };

const state = { filters: noFilters(), code: DATA?.boxes[0]?.code, all: false, days: 7, shown: [], paid: {} }; // paid: prices typed in, by set
const pool = () => CARDS;
const applyFilters = () => {};

const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
const dayText = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }); };
const nameOf = (code) => SETS.get(code)?.name ?? '';
const isNew = (box) => Date.now() - Date.parse(SETS.get(box.code)?.date ?? box.date) < NEW_FOR_DAYS * 864e5;
const whole = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
/** "$61 to $71", or only "$61" if both estimates agree. */
const range = (values, text) => { const [low, high] = [Math.min(...values), Math.max(...values)]; return low === high ? text(low) : `${text(low)} to ${text(high)}`; };

/** What the box costs: the price typed in for this set, or else the market price. */
const costOf = (box) => state.paid[box.code] ?? box.price;
/** The chance, per estimate, that a box is worth more than it costs. For a typed price it comes from the saved spread, to the nearest percent. */
const chancesOf = (box) => box.forecasts.map((f) => (costOf(box) === box.price ? f.beats : f.spread.filter((v) => v > costOf(box)).length));
const chanceText = (chances) => (Math.max(...chances) < 1 ? 'under 1%' : `${range(chances, String).replace(' to ', '–')}%`);

function verdict(box) {
  const chances = chancesOf(box);
  if (Math.max(...chances) < EVEN[0]) return ['singles', 'Buy singles'];
  if (Math.min(...chances) > EVEN[1]) return ['box', 'Buy the box'];
  return ['even', 'Too close to call'];
}

// ---------- page ----------
function renderPage() {
  $('updated').textContent = `US market prices from ${priceDate}`;
  $('economy').innerHTML = `
    <section class="panel" aria-labelledby="forecast-title">
      <h2 id="forecast-title">Buy the box, or buy singles?</h2>
      <p class="lead">What you would typically pull from one sealed box, next to what the box costs. The box price is the middle of the prices boxes are listed for: type what you pay to see the result for your price. Choose a set to see its most valuable cards.</p>
      <div id="forecast"></div>
      ${explanation()}
    </section>
    <section class="panel" id="hits" aria-live="polite"></section>
    ${DATA.changes ? `<section class="panel" aria-labelledby="changes-title">
      <div class="changes-head"><h2 id="changes-title">Biggest price changes</h2>
        <div class="segmented" role="group" aria-label="Time">${Object.entries(PERIODS).map(([days, label]) => `<button data-days="${days}">${label}</button>`).join('')}</div></div>
      <div id="changes"></div>
    </section>` : ''}`;
  renderForecast();
  renderHits();
  if (DATA.changes) renderChanges();
}

function renderForecast() {
  const at = DATA.boxes.findIndex((b) => b.code === state.code);
  const all = state.all || at >= FIRST_SETS;
  const rows = (all ? DATA.boxes : DATA.boxes.slice(0, FIRST_SETS)).map((box) => {
    return `<tr data-set="${box.code}" ${box.code === state.code ? 'class="on"' : ''}>
      <th scope="row"><button data-set="${box.code}" aria-pressed="${box.code === state.code}"><b>${box.code}</b> <span>${esc(nameOf(box.code))}</span></button>${isNew(box) ? '<small class="settling" title="Prices move a lot in the first weeks after a release">New, prices still settling</small>' : ''}</th>
      <td data-label="Box price"><label class="money"><span class="hidden-label">What you pay for a ${box.code} box</span>$<input data-pay="${box.code}" type="number" inputmode="decimal" min="1" step="0.01" value="${costOf(box)}"></label>
        <button class="market" data-reset="${box.code}" ${box.code in state.paid ? '' : 'hidden'}>Listed price ${dollars(box.price)}</button></td>
      <td data-label="Typical pulls">${range(box.forecasts.map((f) => f.typical), whole)}</td>
      <td data-label="Boxes worth more than they cost" class="beats">${beatsCell(box)}</td>
      <td class="result">${resultCell(box)}</td></tr>`;
  }).join('');
  $('forecast').innerHTML = `<table class="forecast"><thead><tr><th scope="col">Set</th><th scope="col">Box price</th><th scope="col">Typical pulls</th><th scope="col">Boxes worth more than they cost</th><th scope="col"><span class="hidden-label">Result</span></th></tr></thead><tbody>${rows}</tbody></table>
    ${DATA.boxes.length > FIRST_SETS && at < FIRST_SETS ? `<button class="more" data-more>${all ? 'Show only the newest sets' : `Show all ${DATA.boxes.length} sets`}</button>` : ''}`;
}

function beatsCell(box) {
  const chances = chancesOf(box);
  return `<span class="chance" aria-hidden="true"><i style="left:${Math.min(...chances)}%;right:${100 - Math.max(...chances)}%"></i></span>${chanceText(chances)}`;
}
const resultCell = (box) => { const [kind, text] = verdict(box); return `<span class="verdict ${kind}">${text}</span>`; };

/** A price was typed in a row: update that row, but leave the field alone so typing is not interrupted. */
function pricePaid(code, value) {
  const box = DATA.boxes.find((b) => b.code === code);
  const price = Math.round(Number(value) * 100) / 100;
  if (value === '' || !(price > 0) || price === box.price) delete state.paid[code]; else state.paid[code] = price;
  const row = document.querySelector(`tr[data-set="${code}"]`);
  row.querySelector('.beats').innerHTML = beatsCell(box);
  row.querySelector('.result').innerHTML = resultCell(box);
  row.querySelector('[data-reset]').hidden = !(code in state.paid);
}

function explanation() {
  const min = DATA.rates.minimum;
  return `<details class="how"><summary>How this is worked out</summary>
    <p><b>This is an estimate.</b> Bandai does not publish pull rates. The ranges come from two sources: English cases counted by the <a href="https://digimoncardgame.fandom.com/wiki/BT-13:_Booster_Versus_Royal_Knights" target="_blank" rel="noopener">Digimon Card Game wiki</a> for older sets, and <a href="https://inksighttcg.com/digimon/guides/digimon-pull-rates.html" target="_blank" rel="noopener">InkSight</a>. Ultimate rares (BT-25, EX-12 and later) are 2 a box.</p>
    <p><b>Typical pulls</b> is the middle: half of all boxes are worth more than this, and half are worth less. Only cards worth ${dollars(min).replace('.00', '')} or more count, because cheaper ones are hard to sell. The box's promo card is included.</p>
    <p><b>Limited Foils are not counted.</b> EX-07 and later EX sets have foil versions of their common and uncommon cards, but nobody has published how many are in a box. Boxes of those sets are worth somewhat more than shown.</p>
    <p>Card prices are market prices, from recent sales. Box prices are the middle of the current listings, because recent sales were often well below what a box costs to buy. Shipping is not included. Selling cards costs fees and shipping, so you would keep less.</p></details>`;
}

// ---------- cards of one set ----------
const tag = (now, before) => { const change = Math.round((now / before - 1) * 100); return `<span class="change ${change < 0 ? 'down' : 'up'}">${change < 0 ? '−' : '+'}${Math.abs(change)}%</span>`; };
/** A card with its price below it instead of its number. "note" is the version, or what kind of pull it is. */
function priceTile(n, price, note, before = 0) {
  const c = byId.get(n);
  if (!c) return '';
  const art = c.art?.[0];
  return `<button class="tile priced" data-card="${c.id}" title="${esc(`${c.name}, ${n}${note ? `, ${note}` : ''}`)}" style="${colorVars(c)}">
    <span class="face">${art ? `<img loading="lazy" src="${src(art)}" alt="${esc(c.name)}">` : `<span class="noart">${esc(c.name)}<br>(no picture yet)</span>`}</span>
    <span class="cost"><b>${dollars(price)}</b>${before ? tag(price, before) : ''}</span>
    ${before ? `<span class="version">was ${dollars(before)}</span>` : ''}
    <span class="version">${esc(note)}</span></button>`;
}

function renderHits() {
  const box = DATA.boxes.find((b) => b.code === state.code);
  const min = DATA.rates.minimum;
  const cards = Object.entries(box.pulls).filter(([kind]) => KINDS[kind] || kind === 'foil')
    .flatMap(([kind, p]) => p.cards.filter(([, , price]) => price >= min).map(([n, name, price]) => [n, name || KINDS[kind], price])).sort((a, b) => b[2] - a[2]);
  const type = box.code.slice(0, 2);
  const often = ['SR', 'UR', 'SEC', 'alt', 'special'].filter((k) => box.pulls[k]).map((k) => {
    const each = DATA.rates.estimates.map((e) => e[type][k]);
    const [low, high] = [Math.min(...each), Math.max(...each)];
    const boxes = (n) => (n > 1 / 3 ? Number((1 / n).toFixed(1)) : Math.round(1 / n));
    return `<li><span>${KINDS[k]}</span><b>${high < 1 ? (boxes(low) === boxes(high) ? `1 in ${boxes(high)} boxes` : `1 in ${boxes(high)} to ${boxes(low)} boxes`) : `${range(each, (n) => String(Number(n.toFixed(1))))} a box`}</b></li>`;
  }).join('');
  $('hits').innerHTML = `<h2>${box.code} ${esc(nameOf(box.code))}</h2>
    <p class="lead">${cards.length} cards and versions worth ${dollars(min).replace('.00', '')} or more${box.pulls.foil ? ', including Limited Foils, which the forecast leaves out' : ''}. Pictures show the regular card.</p>
    <ul class="often" aria-label="How many are in a box, estimated">${often}</ul>
    <div class="grid">${cards.map(([n, name, price]) => priceTile(n, price, name)).join('')}</div>`;
}

// ---------- price changes ----------
function renderChanges() {
  const { to, periods } = DATA.changes;
  const { from, up, down } = periods[state.days];
  document.querySelectorAll('[data-days]').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.days) === state.days));
  const list = (title, rows, none) => `<h3>${title}</h3>${rows.length ? `<div class="grid strip">${rows.map(([n, name, now, before]) => priceTile(n, now, name || 'Regular card', before)).join('')}</div>` : `<p class="muted">${none}</p>`}`;
  $('changes').innerHTML = `<p class="lead">From ${dayText(from)} to ${dayText(to)}. Only cards that are or were worth ${dollars(DATA.rates.minimum).replace('.00', '')} or more.</p>
    ${list('Went up', up, 'No card went up.')}${list('Went down', down, 'No card went down.')}`;
}

// ---------- card details and address ----------
function openCard(id, artIndex = 0) {
  const c = byId.get(id);
  if (!c) return;
  const tiles = [...document.querySelectorAll('[data-card]')];
  const near = document.activeElement?.closest?.('.grid'); // the arrows go through the list that the card was opened from
  if (!$('card').open) state.shown = [...new Set(tiles.filter((t) => !near || t.closest('.grid') === near).map((t) => t.dataset.card))];
  const s = SETS.get(c.set);
  showCard(c, state.shown.includes(id) ? state.shown : [id], { artIndex, notes: [`From <b>${esc(c.source?.name ?? setName(s))}</b>`] });
}
const updateAddress = () => setAddress(() => ($('card').open ? `#${$('card').dataset.id}` : `#${state.code}`));

function chooseSet(code, scroll) {
  state.code = code;
  renderForecast();
  renderHits();
  updateAddress();
  if (scroll) $('hits').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

document.addEventListener('click', (e) => {
  if (e.target === $('card')) return $('card').close(); // clicked the backdrop
  if (e.target.closest('label.money')) return; // typing a price does not choose the set
  const t = e.target.closest('button, tr[data-set]');
  if (!t) return;
  const d = t.dataset;
  if (d.reset) { const input = document.querySelector(`[data-pay="${d.reset}"]`); input.value = DATA.boxes.find((b) => b.code === d.reset).price; pricePaid(d.reset, ''); input.focus(); }
  else if (d.set) chooseSet(d.set, true);
  else if (d.days) { state.days = Number(d.days); renderChanges(); }
  else if ('more' in d) { state.all = !state.all; renderForecast(); }
  else sharedClick(t);
});
document.addEventListener('keydown', sharedKey);
document.addEventListener('input', (e) => { if (e.target.dataset.pay) pricePaid(e.target.dataset.pay, e.target.value); });

// Links like economy.html#EX-13 or #BT5-086 open that set or card.
function fromHash() {
  const hash = decode(location.hash.slice(1));
  if (DATA.boxes.some((b) => b.code === hash)) state.code = hash;
  renderPage();
  if (byId.has(hash)) openCard(hash); else if ($('card').open) $('card').close();
}
if (PRICES && DATA?.boxes?.length && CARDS.length) {
  window.addEventListener('hashchange', fromHash);
  fromHash();
} else $('economy').innerHTML = '<div class="panel empty"><strong>No prices right now</strong>Please try again tomorrow.</div>';
