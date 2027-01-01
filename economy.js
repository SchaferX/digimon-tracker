// The economy page: what a booster box, starter deck, LM box or promo set is worth, the cards that decide it, and the biggest price changes. See economy.mjs for the numbers.
const TYPING_PAUSE = 0;
const DATA = window.DCG_ECONOMY;
const FIRST_CARDS = 14; // cards of the chosen set before "Show all"
const NEW_FOR_DAYS = 42; // prices move a lot in the first weeks
const EVEN = [45, 55]; // a chance around half is too close to call, because the pull rates are estimates
const CLOSE = 0.1; // the same for sets with known cards: within 10% of the price
const GROUPS = { ALL: 'All sets', BT: 'Boosters', EX: 'Extra boosters', ST: 'Starter decks', LM: 'LM packs', PROMO: 'Promo sets', TOUR: 'Tournament packs' };
const SORTS = { newest: 'Newest first', value: 'Best value first', cheap: 'Lowest price first' };
const THINGS = { ST: 'deck', PROMO: 'set', TOUR: 'pack' }; // anything else is a box
const PERIODS = { 1: '1 day', 7: '7 days', 30: '30 days' };
const KINDS = { SR: 'Super rare', UR: 'Ultimate rare', SEC: 'Secret rare', alt: 'Alternate art', special: 'SP or rare pull', promo: 'Box promo', R: 'Rare', U: 'Uncommon', C: 'Common' };

// Boxes have a forecast. Everything else has a list of its cards instead, as [number, price, copies]. LM boxes also have "art": the new art cards, of which a box has only some.
// Newest first. Promo sets and then tournament packs go last, because most of them have no date.
const LAST = ['PROMO', 'TOUR'];
const ITEMS = DATA ? [...DATA.boxes.map((b) => ({ ...b, kind: b.code.slice(0, 2) })), ...(DATA.decks ?? [])]
  .sort((a, b) => LAST.indexOf(a.kind) - LAST.indexOf(b.kind) || (LAST.includes(a.kind) ? 0 : b.date.localeCompare(a.date) || b.code.localeCompare(a.code, 'en', { numeric: true }))) : [];
const byCode = new Map(ITEMS.map((item) => [item.code, item]));

const state = { filters: noFilters(), code: ITEMS[0]?.code, group: 'ALL', sort: 'newest', allCards: false, days: 7, shown: [], paid: {} }; // paid: prices typed in, by set
const pool = () => CARDS;
const applyFilters = () => {};

const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
const dayText = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }); };
const nameOf = (item) => item.name ?? SETS.get(item.code)?.name ?? '';
const badgeOf = (item) => ({ PROMO: 'Promo', TOUR: 'Prize' })[item.kind] ?? item.code;
const titleOf = (item) => (LAST.includes(item.kind) ? item.name : `${item.code} ${nameOf(item)}`);
const thing = (item) => THINGS[item.kind] ?? 'box';
const isNew = (box) => box.date !== '' && Date.now() - Date.parse(SETS.get(box.code)?.date ?? box.date) < NEW_FOR_DAYS * 864e5;
const whole = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
/** "$61 to $71", or only "$61" if both estimates agree. */
const range = (values, text) => { const [low, high] = [Math.min(...values), Math.max(...values)]; return low === high ? text(low) : `${text(low)} to ${text(high)}`; };

/** What the box costs: the price typed in for this set, or else the listed price. */
const costOf = (box) => state.paid[box.code] ?? box.price;
/** The chance, per estimate, that a box is worth more than it costs. For a typed price it comes from the saved spread, to the nearest percent. */
const chancesOf = (box) => box.forecasts.map((f) => (costOf(box) === box.price ? f.beats : f.spread.filter((v) => v > costOf(box)).length));
const chanceText = (chances) => (Math.max(...chances) < 1 ? 'under 1%' : `${range(chances, String).replace(' to ', '–')}%`);

const add = (cards) => cards.reduce((sum, [, price, copies]) => sum + price * copies, 0);
/** What all cards of a starter deck, LM box or promo set add up to, as [lowest, highest]. They only differ for an LM box, by which new art cards are in it. Null if the copies are not known. */
function sumOf(item) {
  if (item.forecasts || !item.cards.every(([, , copies]) => copies)) return null;
  const sum = add(item.cards);
  if (!item.art) return [sum, sum];
  const art = item.art.map(([, price]) => price ?? 0).sort((a, b) => a - b);
  const total = (prices) => prices.reduce((all, price) => all + price, sum);
  return [total(art.slice(0, item.artCopies)), total(art.slice(-item.artCopies))];
}
/** One number for sorting: the middle of the range. Null if it is not known. */
function valueOf(item) {
  const values = item.forecasts?.map((f) => f.typical) ?? sumOf(item);
  return values && values.reduce((sum, v) => sum + v, 0) / values.length;
}

function verdict(item) {
  const buy = ['box', `Buy the ${thing(item)}`];
  const singles = ['singles', 'Buy singles'];
  const even = ['even', 'Too close to call'];
  if (item.kind === 'TOUR') return ['unknown', 'Prize only'];
  if (!item.forecasts) {
    const sum = sumOf(item);
    if (!sum) return ['unknown', 'Not known yet'];
    return sum[0] > costOf(item) * (1 + CLOSE) ? buy : sum[1] < costOf(item) * (1 - CLOSE) ? singles : even;
  }
  const chances = chancesOf(item);
  return Math.max(...chances) < EVEN[0] ? singles : Math.min(...chances) > EVEN[1] ? buy : even;
}

// ---------- page ----------
function renderPage() {
  $('updated').textContent = `US market prices from ${priceDate}`;
  $('economy').innerHTML = `
    <section class="panel" aria-labelledby="forecast-title">
      <h2 id="forecast-title" tabindex="-1">Buy the box, or buy singles?</h2>
      <p class="lead">What the cards inside are worth, next to what the sealed product costs. Type what you pay to see the result for your price. Choose a set to see its cards.</p>
      <div class="list-tools">
        <div class="segmented" role="group" aria-label="Kind of set">${Object.entries(GROUPS).filter(([k]) => k === 'ALL' || ITEMS.some((item) => item.kind === k)).map(([k, label]) => `<button data-group="${k}">${label}</button>`).join('')}</div>
        <label>Sort by <select id="set-order">${Object.entries(SORTS).map(([k, label]) => `<option value="${k}">${label}</option>`).join('')}</select></label>
        <p id="count" class="muted" aria-live="polite"></p>
      </div>
      <div id="forecast" class="scroll" role="region" aria-label="Sets and their value" tabindex="0"></div>
      ${explanation()}
    </section>
    <section class="panel" id="hits" aria-live="polite"></section>
    ${DATA.changes ? `<section class="panel" aria-labelledby="changes-title">
      <div class="changes-head"><h2 id="changes-title" tabindex="-1">Biggest price changes</h2>
        <div class="segmented" role="group" aria-label="Time">${Object.entries(PERIODS).map(([days, label]) => `<button data-days="${days}">${label}</button>`).join('')}</div></div>
      <div id="changes"></div>
    </section>` : ''}`;
  $('to-changes').hidden = !DATA.changes;
  $('set-order').value = state.sort;
  renderForecast();
  renderHits();
  if (DATA.changes) renderChanges();
}

function shownItems() {
  const items = ITEMS.filter((item) => state.group === 'ALL' || item.kind === state.group);
  if (state.sort === 'cheap') items.sort((a, b) => (costOf(a) ?? Infinity) - (costOf(b) ?? Infinity) || 0); // prize packs have no price and go last
  if (state.sort === 'value') { const share = (item) => (costOf(item) ? (valueOf(item) ?? -1) / costOf(item) : -2); items.sort((a, b) => share(b) - share(a)); }
  return items;
}

function renderForecast() {
  const min = dollars(DATA.rates.minimum).replace('.00', '');
  const rows = shownItems().map((item) => {
    const { code } = item;
    return `<tr data-set="${code}" class="kind-${item.kind}">
      <th scope="row"><button data-set="${code}"><b>${badgeOf(item)}</b> <span>${esc(nameOf(item))}</span></button>${isNew(item) ? '<small class="settling" title="Prices move a lot in the first weeks after a release">New, prices still settling</small>' : ''}</th>
      <td data-label="Price">${item.kind === 'TOUR' ? '<span class="same">Not sold</span>' : `<label class="money"><span class="hidden-label">What you pay for ${esc(titleOf(item))}</span>$<input data-pay="${code}" type="number" inputmode="decimal" min="1" step="0.01" value="${costOf(item).toFixed(2)}"></label>
        <button class="market" data-reset="${code}" ${code in state.paid ? '' : 'hidden'}>Listed price ${dollars(item.price)}</button>${item.packPrice ? `<small>${item.packs} packs at ${dollars(item.packPrice)}</small>` : ''}`}</td>
      <td data-label="Card value">${valueCell(item)}</td>
      <td data-label="Pays off" class="beats">${beatsCell(item)}</td>
      <td class="result">${resultCell(item)}</td></tr>`;
  }).join('');
  $('forecast').innerHTML = `<table class="forecast"><thead><tr><th scope="col">Set</th><th scope="col">Price</th><th scope="col" title="For booster boxes, only cards worth ${min} or more count">Card value</th><th scope="col">Chance it pays off</th><th scope="col"><span class="hidden-label">Result</span></th></tr></thead><tbody>${rows}</tbody></table>`;
  $('forecast').scrollTop = 0;
  document.querySelectorAll('[data-group]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.group === state.group));
  markChosen();
  countResults();
}

/** Marks the chosen set without drawing the list again, so the list stays where it was scrolled to. */
function markChosen() {
  document.querySelectorAll('tr[data-set]').forEach((row) => {
    const on = row.dataset.set === state.code;
    row.classList.toggle('on', on);
    row.querySelector('button[data-set]').setAttribute('aria-pressed', on);
  });
}
/** Scrolls the list, and not the page, to the chosen set. */
function showChosen() {
  const row = document.querySelector('tr.on');
  if (row) $('forecast').scrollTop = row.offsetTop - row.offsetHeight;
}

function countResults() {
  const items = shownItems();
  if (state.group === 'TOUR') { $('count').textContent = `${items.length} packs, only given out as prizes`; return; }
  const good = items.filter((item) => verdict(item)[0] === 'box').length;
  $('count').textContent = `${items.length} sets, ${good || 'none'} worth buying sealed`;
}

function valueCell(item) {
  if (item.forecasts) return range(item.forecasts.map((f) => f.typical), whole);
  if (item.kind === 'TOUR') { const prices = pricesOf(item); return prices.length ? `${range([prices[0], prices.at(-1)], dollars)}<small>a card</small>` : '<span class="muted">–</span>'; }
  const sum = sumOf(item);
  return sum ? range(sum.map(Math.round), whole) : '<span class="muted">–</span>';
}
const pricesOf = (item) => item.cards.map(([, price]) => price).filter(Boolean).sort((a, b) => a - b);
function beatsCell(item) {
  if (!item.forecasts) return `<span class="same">${item.kind === 'TOUR' ? 'No published odds' : item.art ? `With ${item.artCopies} of the ${item.art.length} new arts` : sumOf(item) ? 'Always the same cards' : 'Copies not published'}</span>`;
  const chances = chancesOf(item);
  return `<span class="chance" aria-hidden="true"><i style="left:${Math.min(...chances)}%;right:${100 - Math.max(...chances)}%"></i></span>${chanceText(chances)}`;
}
const resultCell = (item) => { const [kind, text] = verdict(item); return `<span class="verdict ${kind}">${text}</span>`; };

/** A price was typed in a row: update that row, but leave the field alone so typing is not interrupted. */
function pricePaid(code, value) {
  const item = byCode.get(code);
  const price = Math.round(Number(value) * 100) / 100;
  if (value === '' || !(price > 0) || price === item.price) delete state.paid[code]; else state.paid[code] = price;
  const row = document.querySelector(`tr[data-set="${code}"]`);
  row.querySelector('.beats').innerHTML = beatsCell(item);
  row.querySelector('.result').innerHTML = resultCell(item);
  row.querySelector('[data-reset]').hidden = !(code in state.paid);
  countResults();
}

function explanation() {
  const min = DATA.rates.minimum;
  return `<details class="how"><summary>How this is worked out</summary>
    <p><b>Booster boxes are an estimate.</b> Bandai does not publish pull rates. The ranges come from two sources: English cases counted by the <a href="https://digimoncardgame.fandom.com/wiki/BT-13:_Booster_Versus_Royal_Knights" target="_blank" rel="noopener">Digimon Card Game wiki</a> for older sets, and <a href="https://inksighttcg.com/digimon/guides/digimon-pull-rates.html" target="_blank" rel="noopener">InkSight</a>. Ultimate rares (BT-25, EX-12 and later) are 2 a box.</p>
    <p><b>Card value</b> of a box is what you would typically pull. It is the middle: half of all boxes are worth more than this, and half are worth less. <b>Chance it pays off</b> is how many boxes are worth more than they cost. Only cards worth ${dollars(min).replace('.00', '')} or more count in booster boxes, because you cannot choose what you pull and cheaper cards are hard to sell. The box's promo card is included.</p>
    <p><b>Starter decks and promo sets</b> always hold the same cards, so every card counts, also the cheap ones. The value is what the same cards cost as singles. The number of copies comes from the Digimon Card Game wiki and the product descriptions. Playmats, sleeves, storage boxes and booster packs are not counted, and neither are the rare alternate arts in a few decks.</p>
    <p><b>LM packs</b> are counted as a full box. A box has 2 copies of every card, except the new art cards: only some of those are in each box. The lower value is for a box with the cheapest ones, and the higher value for the most expensive ones. Some boxes are only listed as loose packs, so their price is that of all the packs together.</p>
    <p>For decks, LM boxes and promo sets, a value within 10% of the price is too close to call.</p>
    <p><b>Tournament packs</b> are prizes from official tournaments. They are not sold, and nobody has published the odds, so there is no price or result. They are listed to show what the cards in them are worth.</p>
    <p><b>Limited Foils are not counted.</b> EX-07 and later EX sets have foil versions of their common and uncommon cards, but nobody has published how many are in a box. Boxes of those sets are worth somewhat more than shown.</p>
    <p>Card prices are market prices, from recent sales. Prices of sealed products are the middle of the current listings, because recent sales were often well below what a box costs to buy. Shipping is not included. Selling cards costs fees and shipping, so you would keep less.</p></details>`;
}

// ---------- cards of one set ----------
const tag = (now, before) => { const change = Math.round((now / before - 1) * 100); return `<span class="change ${change < 0 ? 'down' : 'up'}">${change < 0 ? '−' : '+'}${Math.abs(change)}%</span>`; };
/** A card with the picture of this version, and its price below it instead of its number. "note" is the version, or what kind of pull it is. */
function priceTile(n, version, price, note, before = 0) {
  const c = versionCard(n, version ?? '?'); // data from before the versions were saved has no ID
  if (!c) return '';
  return `<button class="tile priced" data-card="${c.id}" title="${esc(`${c.name}, ${n}${note ? `, ${note}` : ''}`)}" style="${colorVars(c)}">
    ${faceHtml(c)}
    <span class="cost"><b>${price ? dollars(price) : 'No price'}</b>${before ? tag(price, before) : ''}</span>
    ${before ? `<span class="version">was ${dollars(before)}</span>` : ''}
    <span class="version">${esc(note)}</span></button>`;
}

/** The top of the card list, and the cards themselves. All of them are drawn, so the arrows in the card details reach every one, but only the first rows show. */
function drawHits(item, lead, tiles) {
  const more = tiles.length > FIRST_CARDS;
  $('hits').innerHTML = `<div class="changes-head"><h2 id="hits-title" tabindex="-1">${esc(titleOf(item))}</h2><button class="jump" data-jump="forecast-title">Back to the list</button></div>
    ${lead}
    <div id="hits-grid" class="grid ${more && !state.allCards ? 'short' : ''}">${tiles.join('')}</div>
    ${more ? `<button class="more" data-more aria-expanded="${state.allCards}" aria-controls="hits-grid">${state.allCards ? 'Show fewer cards' : `Show all ${tiles.length} cards`}</button>` : ''}`;
}

function renderHits() {
  const box = byCode.get(state.code);
  if (!box.forecasts) return renderContents(box);
  const min = DATA.rates.minimum;
  const cards = Object.entries(box.pulls).filter(([kind]) => KINDS[kind] || kind === 'foil')
    .flatMap(([kind, p]) => p.cards.filter(([, , price]) => price >= min).map(([n, name, price, id]) => [n, name || KINDS[kind], price, id])).sort((a, b) => b[2] - a[2]);
  const often = ['SR', 'UR', 'SEC', 'alt', 'special'].filter((k) => box.pulls[k]).map((k) => {
    const each = DATA.rates.estimates.map((e) => e[box.kind][k]);
    const [low, high] = [Math.min(...each), Math.max(...each)];
    const boxes = (n) => (n > 1 / 3 ? Number((1 / n).toFixed(1)) : Math.round(1 / n));
    return `<li><span>${KINDS[k]}</span><b>${high < 1 ? (boxes(low) === boxes(high) ? `1 in ${boxes(high)} boxes` : `1 in ${boxes(high)} to ${boxes(low)} boxes`) : `${range(each, (n) => String(Number(n.toFixed(1))))} a box`}</b></li>`;
  }).join('');
  drawHits(box, `<p class="lead">${cards.length} cards and versions worth ${dollars(min).replace('.00', '')} or more${box.pulls.foil ? ', including Limited Foils, which the forecast leaves out' : ''}. ${pictureNote(cards.map(([n, , , id]) => [n, id]))}</p>
    <ul class="often" aria-label="How many are in a box, estimated">${often}</ul>`, cards.map(([n, name, price, id]) => priceTile(n, id, price, name)).filter(Boolean));
}
/** Says so if a version is shown with the picture of the regular card. */
const pictureNote = (list) => (list.some(([n, id]) => byId.has(n) && !versionArt(versionCard(n, id ?? '?')).sure) ? 'If it is not certain what a version looks like, its picture says “Regular art shown”.' : '');

/** Every card in a starter deck, LM box, promo set or tournament pack, the most expensive first. */
function renderContents(item) {
  const it = thing(item);
  const some = item.art && `New art, ${item.artCopies} of ${item.art.length} in a box`;
  const cards = [...(item.art ?? []).map(([n, price, , id]) => [n, price, some, id]), ...item.cards.map(([n, price, copies, id]) => [n, price, copies ? `${copies} ${copies === 1 ? 'copy' : 'copies'}` : item.kind === 'TOUR' ? 'Prize card' : 'Copies not published', id])]
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  const elsewhere = cards.filter(([n]) => !byId.has(n)); // such as the cards of the Alysion app
  const sum = sumOf(item);
  const lead = item.kind === 'TOUR' ? `Every card this pack can hold${item.perPack ? `. Each pack has ${item.perPack === 1 ? '1 card' : `${item.perPack} cards`}` : ''}. It was only given out at official tournaments, and nobody has published the odds.${pricesOf(item).length ? ` One of each is worth ${dollars(pricesOf(item).reduce((all, price) => all + price, 0))}.` : ''}`
    : item.art ? `A box has ${item.packs} packs of ${item.perPack} cards: 2 copies of ${item.cards.length} cards, and ${item.artCopies} of the ${item.art.length} new art cards. As singles, that is ${range(sum, dollars)}.`
    : sum ? `Every card in this ${it}. Bought as singles, they cost ${dollars(sum[0])}.`
    : `Every card in this ${it}. How many copies of each it holds has not been published, so its value is not known yet.`;
  const lines = [
    lead,
    `Prices are for one copy of the version in this ${it}.`,
    pictureNote(cards.map(([n, , , id]) => [n, id])),
    cards.some(([, price]) => !price) ? 'Cards without a price are not counted.' : '',
    item.types > cards.length ? `${item.types - cards.length} of its ${item.types} different cards could not be found.` : '',
    item.extras?.length ? `Also inside, and not counted: ${esc(item.extras.join(', '))}.` : '',
    elsewhere.length ? `Not shown, because they are not on this site: ${elsewhere.map(([n, price]) => `${n}${price ? ` (${dollars(price)})` : ''}`).join(', ')}.` : '',
  ];
  drawHits(item, `<p class="lead">${lines.filter(Boolean).join(' ')}</p>`, cards.map(([n, price, note, id]) => priceTile(n, id, price, note)).filter(Boolean));
}

// ---------- price changes ----------
function renderChanges() {
  const { to, periods } = DATA.changes;
  const { from, up, down } = periods[state.days];
  document.querySelectorAll('[data-days]').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.days) === state.days));
  const list = (title, rows, none) => `<h3>${title}</h3>${rows.length ? `<div class="grid strip">${rows.map(([n, name, now, before, id]) => priceTile(n, id, now, name || 'Regular card', before)).join('')}</div>` : `<p class="muted">${none}</p>`}`;
  $('changes').innerHTML = `<p class="lead">From ${dayText(from)} to ${dayText(to)}. Only cards that are or were worth ${dollars(DATA.rates.minimum).replace('.00', '')} or more.</p>
    ${list('Went up', up, 'No card went up.')}${list('Went down', down, 'No card went down.')}`;
}

// ---------- card details and address ----------
function openCard(id, artIndex) {
  const c = byId.get(id);
  if (!c) return;
  const tiles = [...document.querySelectorAll('[data-card]')];
  const near = document.activeElement?.closest?.('.grid'); // the arrows go through the list that the card was opened from
  if (!$('card').open) state.shown = [...new Set(tiles.filter((t) => !near || t.closest('.grid') === near).map((t) => t.dataset.card))];
  const s = SETS.get(c.set);
  showCard(c, state.shown.includes(id) ? state.shown : [id], { artIndex: artIndex ?? versionArt(c).index, notes: [`From <b>${esc(c.source?.name ?? setName(s))}</b>`] });
}
const updateAddress = () => setAddress(() => ($('card').open ? cardAddress() : `#${state.code}`));

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Scrolls to a heading and moves the keyboard focus there too. */
function jumpTo(id) {
  $(id).focus({ preventScroll: true });
  $(id).closest('section').scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
}

function chooseSet(code) {
  state.code = code;
  state.allCards = false;
  markChosen();
  renderHits();
  updateAddress();
  // If the cards can already be seen below the list, the page stays where it is, so several sets can be compared.
  if ($('hits').getBoundingClientRect().top > innerHeight * 0.7) $('hits').scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
}

document.addEventListener('click', (e) => {
  if (e.target === $('card')) return $('card').close(); // clicked the backdrop
  if (e.target.closest('label.money')) return; // typing a price does not choose the set
  const t = e.target.closest('button, tr[data-set]');
  if (!t) return;
  const d = t.dataset;
  if (d.reset) { const input = document.querySelector(`[data-pay="${d.reset}"]`); input.value = byCode.get(d.reset).price.toFixed(2); pricePaid(d.reset, ''); input.focus(); }
  else if (d.set) chooseSet(d.set);
  else if (d.group) { state.group = d.group; renderForecast(); }
  else if (d.jump) jumpTo(d.jump);
  else if (d.days) { state.days = Number(d.days); renderChanges(); }
  else if ('more' in d) { state.allCards = !state.allCards; renderHits(); $('hits').querySelector('[data-more]').focus({ preventScroll: true }); }
  else sharedClick(t);
});
document.addEventListener('keydown', sharedKey);
document.addEventListener('input', (e) => {
  if (e.target.dataset.pay) pricePaid(e.target.dataset.pay, e.target.value);
  if (e.target.id === 'set-order') { state.sort = e.target.value; renderForecast(); }
});

// Links like economy.html#EX-13 or #BT5-086 open that set or card.
function fromHash() {
  const hash = decode(location.hash.slice(1));
  if (byCode.has(hash) && hash !== state.code) Object.assign(state, { code: hash, group: 'ALL', allCards: false });
  renderPage();
  showChosen();
  if (byId.has(hash)) openCard(hash); else if ($('card').open) $('card').close();
}
if (PRICES && DATA?.boxes?.length && CARDS.length) {
  window.addEventListener('hashchange', fromHash);
  fromHash();
} else $('economy').innerHTML = '<div class="panel empty"><strong>No prices right now</strong>Please try again tomorrow.</div>';
