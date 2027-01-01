// The collection page: the visitor's own cards, in folders. The collection is in mycards.js, the list of cards in cardlist.js, and everything about syncing and sharing in sync.js and syncpanel.js.
// With a view-only link (guest), the page shows somebody else's collection, without anything that could change it.
// "tab" is what is being looked at: the cards that are owned (mine), not owned yet (missing), or wanted (wish). "folder" is the open folder in "mine", or null.
// "way" is how cards are added: by choosing them (cards), a whole starter deck (deck), or a pasted list (list).
// In "mine" and "wish" every version of a card is a tile of its own (versionCard() in allcards.js). In "missing" and while adding, a card is one tile.
// "mode" is what a tap on a card does: open it (look), choose it (pick), or show plus and minus buttons for the folder "target" (add).
// The versions have many names, so the filter has groups of them.
const VERSION_GROUPS = { regular: 'Regular', alt: 'Alternate art', special: 'SP, rare pull and gold', foil: 'Foil', pre: 'Pre-release', box: 'Box topper and promo', reprint: 'Reprint and LM pack', event: 'Event, prize and promo' };
function versionGroup({ version, versionName: name }) {
  if (version === REGULAR) return 'regular';
  if (/^(Limited )?Foil$|, foil$/.test(name)) return 'foil';
  if (/^(Pre-release|Release event)\b/.test(name)) return 'pre';
  if (/^(SP|Special Rare|Rare Pull|Gold|Textured)\b(?! Alternate)|Ghost Rare|Special Edition|, Textured$|^Alternate Art with/.test(name)) return 'special';
  if (/^LM-\d|Reprint|^Revision Pack/.test(name)) return 'reprint';
  if (/Box Topper|Box Promo|Legend Pack|^(Extended|Full) Art$/.test(name)) return 'box';
  return /^(Alternate Art|Parallel Rare|Textured Alternate|English Exclusive Alternate|\d Star Alternate)/.test(name) ? 'alt' : 'event';
}
FACETS.version = { label: 'Version', of: (c) => (c.version ? [versionGroup(c)] : []), order: Object.keys(VERSION_GROUPS), names: VERSION_GROUPS, values: Object.keys(VERSION_GROUPS) };
const hasAltArt = FACETS.alt.of;
FACETS.alt.of = (c) => (c.version ? [] : hasAltArt(c)); // the version says more

/** The notes on the copies of a tile, one below the other. */
const notesFor = (c) => rowsFor(c).map((row) => noteOf(row.key)).filter(Boolean).join('\n');
FACETS.note = { label: 'Note', of: (c) => (notesFor(c) ? ['yes'] : []), names: { yes: 'Has a note' }, values: ['yes'] };
moreText.of = (c) => { const note = notesFor(c); return note && words(note); };

const state = { ...listState(), tab: 'mine', folder: null, mode: 'look', target: UNSORTED, before: null, had: 0, way: 'cards', deck: null, times: 1, text: '', picked: new Set(), form: null };
const WAYS = { cards: 'Choose cards', deck: 'Starter deck', list: 'Paste a list' };
const TABS = { mine: guest ? 'All cards' : 'All my cards', wish: 'Wishlist', missing: 'Collection Progress' };
if (PRICES) {
  SORTS.worth = 'Value of your copies';
  SORT_VALUES.worth = (c) => rowsWorth(rowsFor(c)) || NaN;
  SORT_VALUES.price = (c) => (c.version ? versionPrice(c.n, c.version) : cardPrices(c).amount) ?? NaN;
}

const rowsHere = (n) => (state.mode === 'add' ? copiesOf(n, state.target) : state.tab === 'mine' ? copiesOf(n, state.folder) : state.tab === 'wish' ? copiesOf(n, WISHLIST) : []);
/** The same copies, but only of the version that a tile is about. */
const rowsFor = (c) => rowsHere(c.n).filter((row) => !c.version || row.version === c.version);
/** A tile for every version, the regular card first and then from cheap to expensive. */
function versionsHere({ n }) {
  const versions = [...new Set(rowsHere(n).map((row) => row.version))];
  const place = (v) => (v === REGULAR ? -1 : versionPrice(n, v) ?? Infinity);
  return versions.sort((a, b) => place(a) - place(b) || a.localeCompare(b)).map((version) => versionCard(n, version));
}
let cards = []; // the cards being searched
const pool = () => cards;
function choosePool() {
  cards = state.mode === 'add' ? CARDS : state.tab === 'missing' ? CARDS.filter((c) => !copiesOf(c.n).length) : CARDS.flatMap(versionsHere);
  return cards;
}
const isStart = () => (state.mode === 'add' || state.tab === 'missing') && nothingAsked();
const plural = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
const total = (rows) => `${plural(countOf(rows), 'card')}${PRICES && rows.length ? `, ${dollars(rowsWorth(rows))}` : ''}`;
const cardWord = (n) => (n === 1 ? 'card' : state.mode !== 'add' && state.tab !== 'missing' ? 'cards and versions' : 'cards');

// ---------- page ----------
function renderPage() {
  if (!mine) return renderWelcome();
  if (state.folder && !folderExists(state.folder)) state.folder = null;
  if (!folderExists(state.target)) state.target = UNSORTED;
  fixedFolder = state.mode === 'add' ? state.target : state.tab === 'wish' ? WISHLIST : state.tab === 'mine' ? state.folder : null; // where the card details open
  const adding = state.mode === 'add';
  $('title').textContent = adding ? 'Add cards' : guest ? 'Shared collection' : 'My collection';
  setHtml($('count'), adding ? ADD_HINT[state.way] : guest ? 'You are looking at somebody else’s cards. You cannot change them' : syncLine());
  $('backup').innerHTML = adding ? '' : guest ? '<a class="plain" href="collection.html">Go to my collection</a>' : '<button class="primary" data-add>Add cards</button><button class="plain" data-window="share">Share</button><button class="plain" data-window="sync">Sync and backup</button>';
  $('collection').innerHTML = `
    ${adding ? '' : `<div id="tabs" class="tabs" role="group" aria-label="What to show"></div>
    ${state.tab === 'mine' ? `<section class="folders" aria-label="Folders"><div class="folders-top"><h2>Folders</h2>${guest ? '' : '<button class="plain" data-form="new">New folder</button>'}</div><div id="folders"></div><div id="form"></div></section>` : ''}`}
    ${!adding && state.tab === 'missing' ? '<div id="dash" class="dash"></div>' : ''}
    <section id="cards" class="panel"><div id="head"></div><div id="mode-bar"></div>${adding ? `<div class="segmented ways" role="group" aria-label="How to add cards">${Object.entries(WAYS).map(([k, label]) => `<button data-way="${k}" aria-pressed="${state.way === k}">${label}</button>`).join('')}</div>` : ''}<div id="bulk"></div>${listHtml()}</section>`;
  choosePool();
  renderAround();
  const open = document.querySelector('#folders [aria-pressed=true]');
  if (open) $('folders').scrollLeft = open.offsetLeft - (innerWidth - open.offsetWidth) / 2; // on a phone the folders are one row that scrolls
  renderForm();
  renderGrid();
  showFilters(state.panel); // after the cards are known, because the choices come from them
  renderBulk();
}

/** Three real cards, held like a hand of cards. */
const fan = (list) => `<span class="fan" aria-hidden="true">${list.length ? list.map((c) => `<img src="${src(c.art[versionArt(c).index])}" alt="" loading="lazy">`).join('') : '<i></i>'}</span>`;
/** The most valuable cards of a folder, so that it can be recognized. */
function bestCards(rows) {
  const best = new Map();
  for (const { n, version } of rows) best.set(`${n}|${version}`, versionPrice(n, version) ?? 0);
  return [...best].sort((a, b) => b[1] - a[1]).map(([key]) => versionCard(...key.split('|'))).filter((c) => c?.art?.length).slice(0, 3);
}

function renderWelcome() {
  $('title').textContent = 'My collection';
  setHtml($('count'), '');
  $('backup').innerHTML = '';
  const newest = dated.filter((s) => s.date <= today).at(-1);
  const show = PRICES && newest ? sortCards(newest.cards.filter((c) => c.art?.length), 'price', true).slice(0, 3) : [];
  $('collection').innerHTML = `<section class="panel welcome">${fan(show)}
    <div><h2>Keep track of every card you own</h2>
      <ul><li>See what your cards are worth today</li><li>Sort them into folders, just like your real binders and decks</li><li>Find out which cards you still need from each set</li><li>Open it on all your devices, and share it with friends</li></ul>
      ${doorForm()}</div></section>`;
}

/** Everything around the cards that depends on the amounts. */
function renderAround() {
  if (state.mode === 'add') return renderBar();
  const all = allRows();
  const notes = { mine: total(all), missing: guest ? 'Totals and sets' : 'Check your collection totals', wish: total(allRows(WISHLIST)) };
  $('tabs').innerHTML = Object.entries(TABS).map(([k, label]) => `<button data-tab="${k}" aria-pressed="${state.tab === k}"><b>${label}</b><span>${notes[k]}</span></button>`).join('');
  if ($('folders')) {
    const inFolder = new Map(folderIds().map((id) => [id, []]));
    for (const row of all) inFolder.get(row.folder).push(row);
    const left = $('folders').scrollLeft;
    $('folders').innerHTML = `${folderIds().filter((id) => id !== WISHLIST).map((id) => { const rows = inFolder.get(id); return `<button class="folder" data-folder="${id}" aria-pressed="${state.folder === id}">${fan(bestCards(rows))}<span><b>${esc(folderName(id))}</b><small>${plural(countOf(rows), 'card')}</small>${PRICES && rows.length ? `<small>${dollars(rowsWorth(rows))}</small>` : ''}</span></button>`; }).join('')}`;
    $('folders').scrollLeft = left;
  }
  renderHead();
  renderBar();
}

/** The line above the list: which folder this is, or how complete a set is. */
function renderHead() {
  const rows = state.tab === 'missing' ? [] : allRows(state.tab === 'wish' ? WISHLIST : state.folder);
  const unpriced = PRICES ? countOf(rows.filter((row) => versionPrice(row.n, row.version) === null)) : 0;
  const note = unpriced ? `<p class="muted">${unpriced === 1 ? '1 card has no market price yet, so it is' : `${number(unpriced)} cards have no market price yet, so they are`} not in the value.</p>` : '';
  if (state.tab === 'mine' && state.folder) {
    $('head').innerHTML = `<button class="back" data-tab="mine"><span aria-hidden="true">‹</span> ${TABS.mine}</button>
      <div class="head-row"><div><h2>${esc(folderName(state.folder))}</h2><p>${total(rows)}</p>${note}${noteOf(state.folder) ? `<p class="folder-note">${NOTE_ICON}<span>${esc(noteOf(state.folder))}</span></p>` : ''}</div>
      ${guest || state.folder === UNSORTED || state.mode === 'pick' ? '' : '<p class="buttons"><button class="plain" data-form="edit">Edit</button><button class="plain" data-remove>Delete folder</button></p>'}</div>`;
  } else if (state.tab === 'missing' && state.filters.set.length === 1) {
    const s = SETS.get(state.filters.set[0]);
    const have = s.cards.filter((c) => copiesOf(c.n).length).length;
    $('head').innerHTML = `<button class="back" data-clear="all"><span aria-hidden="true">‹</span> All sets</button>
      <div class="head-row"><div><h2>${esc(setName(s))}</h2><p>${guest ? 'Has' : 'You own'} ${number(have)} of ${number(s.cards.length)} cards</p></div></div>${bar(have, s.cards.length)}`;
  } else $('head').innerHTML = state.tab === 'missing' && isStart() && rowsOf.size ? `<h2>Sets</h2><p class="muted">Choose a set to see which of its cards ${guest ? 'are missing' : 'you still need'}.</p>` : note;
}
const bar = (have, all) => `<span class="bar"><i style="width:${(have / all) * 100}%"></i></span>`;

const everything = () => countOf([...rowsOf.values()].flat());
const added = () => everything() - state.had; // since "Add cards" was pressed, also in the card details
/** The bar that stays in view while adding or choosing cards. */
function renderBar() {
  const box = $('mode-bar');
  box.className = state.mode === 'look' ? '' : 'mode-bar';
  if (state.mode === 'add') {
    if (!$('target')) box.innerHTML = `<label>Add to <select id="target">${folderOptions(state.target)}</select></label><p id="added" role="status"></p><button class="primary" data-finish>Done</button>`;
    $('added').innerHTML = added() > 0 ? `<b>${number(added())}</b> added` : state.way === 'cards' ? 'Tap + for every copy you own' : 'Nothing is added until you confirm';
  } else if (state.mode === 'pick') {
    const copies = countOf(pickedRows());
    const allPicked = state.cards.length > 0 && state.cards.every((c) => state.picked.has(c.id));
    box.innerHTML = `<p role="status">${copies ? `<b>${plural(copies, 'card')}</b> selected` : 'Tap the cards you want to move or remove'}</p>
      <button class="plain" data-everything>${allPicked ? 'Select none' : `Select all ${number(state.cards.length)}`}</button>
      <select id="move-to" aria-label="Move the selected cards to a folder" ${copies ? '' : 'disabled'}><option value="">Move to…</option>${folderIds().filter((id) => id !== (state.tab === 'wish' ? WISHLIST : state.folder)).map((id) => `<option value="${id}">${esc(folderName(id))}</option>`).join('')}</select>
      <button class="plain" data-discard ${copies ? '' : 'disabled'}>Remove</button><button class="plain" data-finish>Cancel</button>`;
  } else box.innerHTML = '';
}

/** Called after the list is drawn: leaves out the parts of the toolbar that have nothing to work on. */
function drawn() {
  $('cards').classList.toggle('bare', !cards.length);
  renderDash();
  if (!guest && state.mode === 'look' && state.tab !== 'missing' && state.cards.length) $('pages-top').insertAdjacentHTML('beforebegin', $('pick') ? '' : '<button id="pick" class="plain" data-pick-mode>Select cards</button>');
  else $('pick')?.remove();
  if (state.mode !== 'add') renderHead();
  if (state.mode === 'pick') renderBar();
}

// ---------- cards ----------
/** The price under a card, and what all copies of it are worth together. */
function costLine(c, amount) {
  if (!PRICES) return '';
  const price = c.version ? versionPrice(c.n, c.version) : cardPrices(c).amount;
  return `<span class="cost"><b>${price ? `${!c.version && !hasRegular(c.n) ? '<small>From</small> ' : ''}${dollars(price)}` : 'No price'}</b>${price && amount > 1 ? `<small>${dollars(price * amount)} total</small>` : ''}</span>`;
}
function tile(c) {
  const rows = rowsFor(c);
  const amount = countOf(rows);
  const face = cardTile(c, `<span class="extra">${esc(c.rarity)}</span>`);
  if (state.mode === 'add') {
    const owned = countOf(copiesOf(c.n));
    return `<div class="slot ${amount ? 'has' : ''}" data-slot="${c.id}">${face}${owned && owned !== amount ? `<b class="have">You own ${owned}</b>` : ''}${noteMark(c)}${stepper(amount, `data-n="${c.n}"`, c.name)}</div>`;
  }
  const on = state.mode === 'pick' && state.picked.has(c.id);
  const note = state.mode === 'pick' ? '' : noteMark(c);
  return `<div class="slot ${on ? 'on' : ''}" data-slot="${c.id}">${state.mode === 'pick' ? face.replace('<button ', `<button aria-pressed="${on}" `) : face}${amount > 1 ? `<b class="have">×${amount}</b>` : ''}${state.mode === 'pick' ? '<i class="tick" aria-hidden="true"></i>' : ''}${note}${costLine(c, amount)}${c.version ? `<span class="version" title="${esc(c.versionName)}">${esc(c.versionName)}</span>` : ''}${state.tab === 'wish' && notesFor(c) ? `<span class="why" title="${esc(notesFor(c))}">${esc(notesFor(c))}</span>` : ''}</div>`;
}
/** A small sign on cards with a note. Pointing at it shows the note, and pressing it opens the card. */
const noteMark = (c) => { const note = notesFor(c); return note ? `<button class="noted" data-card="${c.id}" tabindex="-1" title="${esc(note)}" aria-label="Note: ${esc(note)}">${NOTE_ICON}</button>` : ''; };
/** Redraws one card. The picture stays, so nothing flickers, and so does the keyboard focus. */
function updateSlot(slot) {
  const at = slot.contains(document.activeElement) ? document.activeElement.dataset : {};
  const holder = document.createElement('div');
  holder.innerHTML = tile(byId.get(slot.dataset.slot));
  const fresh = holder.firstElementChild;
  slot.className = fresh.className;
  const [face, newFace] = [slot.querySelector('.tile'), fresh.querySelector('.tile')];
  if (newFace.hasAttribute('aria-pressed')) face.setAttribute('aria-pressed', newFace.getAttribute('aria-pressed'));
  while (slot.lastElementChild !== face) slot.lastElementChild.remove();
  newFace.remove();
  slot.append(...fresh.children);
  if (at.own) (slot.querySelector(`[data-own="${at.own}"]:not(:disabled)`) ?? slot.querySelector('[data-own="1"]')).focus({ preventScroll: true });
}
/** Plus adds a regular card. Minus takes a regular card, or the only other version there is. If there is a choice, the card opens. */
function quick(n, by) {
  const rows = rowsHere(n);
  const row = rows.find((r) => r.version === REGULAR) ?? (rows.length === 1 ? rows[0] : null);
  if (by < 0 && !row) return openCard(n);
  if (by > 0) addCopies(n, REGULAR, state.target, 1); else changeCollection({ items: { [row.key]: row.amount - 1 } });
}

// ---------- empty lists ----------
const setButtons = (list) => `<p class="start">${list.map((s) => `<button data-pickset="${s.code}">${esc(setName(s))}</button>`).join('')}</p>`;
function startScreen() {
  if (state.mode === 'add') return `<strong>Which set are your cards from?</strong>The number on a card tells you its set: BT7-002 is from BT-07.${setButtons(dated.filter((s) => s.date <= today).slice(-6).reverse())}<p>For other sets, use the list above. You can also search for a card by name.</p>`;
  const started = [...SETS.values()].map((s) => ({ s, have: s.cards.filter((c) => copiesOf(c.n).length).length })).filter(({ have }) => have).sort((a, b) => b.have / b.s.cards.length - a.have / a.s.cards.length);
  if (!started.length) return guest ? '<strong>No cards yet</strong>There is nothing in this collection right now.' : '<strong>Add some cards first</strong>Then you can see here which cards you still need from each set.<p class="start"><button class="primary" data-add>Add cards</button></p>';
  return `<div class="set-progress">${started.map(({ s, have }) => `<button data-pickset="${s.code}"><b>${esc(setName(s))}</b><span>${number(have)} of ${number(s.cards.length)}</span>${bar(have, s.cards.length)}</button>`).join('')}</div>`;
}
function nothingFound() {
  if (cards.length) return state.tab === 'missing' && state.mode !== 'add' && state.filters.set.length === 1 && !state.filters.query.trim() && activeFilters(state.filters).length === 1 ? `<strong>Set complete</strong>${guest ? 'This collection has' : 'You own'} every card of this set.` : noMatch();
  if (guest) return `<strong>${state.tab === 'wish' ? 'The wishlist is empty' : state.folder ? 'This folder is empty' : 'No cards yet'}</strong>`;
  const [title, text] = state.tab === 'wish' ? ['Your wishlist is empty', 'Add the cards you are looking for. They do not count as owned.'] : state.folder ? ['This folder is empty', `Add new cards to it, or select cards in another folder and move them here.`] : ['Add your first cards', 'Choose a set, then tap + for every copy you own.'];
  return `<strong>${title}</strong>${text}<p class="start"><button class="primary" data-add>Add cards</button></p>`;
}

// ---------- adding and choosing ----------
/** Adding starts with an empty search. What was open before comes back after "Done". */
function startAdding() {
  const { filters, all, sort, desc, page } = state;
  state.before = { filters, all, sort, desc, page };
  Object.assign(state, { mode: 'add', way: 'cards', deck: null, times: 1, text: '', had: everything(), form: null, target: state.tab === 'wish' ? WISHLIST : state.folder ?? lastFolder, filters: noFilters(), all: false, sort: 'set', desc: false, page: 1 });
  redraw();
  scrollTo(0, 0);
}
function finish() {
  const { mode, before } = state;
  const count = mode === 'add' ? added() : 0;
  Object.assign(state, { mode: 'look', picked: new Set(), ...(mode === 'add' && (before ?? { filters: noFilters(), all: false, page: 1 })), before: null });
  if (count > 0) say(`Added ${plural(count, 'card')}.`);
  redraw();
}
const pickedRows = () => [...state.picked].flatMap((id) => rowsFor(byId.get(id)));
function movePicked(folder) {
  const rows = pickedRows().filter((row) => row.folder !== folder);
  const back = changeCollection(moveChanges(rows, folder));
  if (back) say(`Moved ${plural(countOf(rows), 'card')} to ${folderName(folder)}.`, back);
  finish();
}
function removePicked() {
  const rows = pickedRows();
  const back = changeCollection({ items: Object.fromEntries(rows.map((row) => [row.key, 0])) });
  if (back) say(`Removed ${plural(countOf(rows), 'card')}.`, back);
  finish();
}

// ---------- whole decks and lists ----------
const ADD_HINT = { cards: 'For special versions, such as Alternate Art, tap the card itself', deck: 'Add every card of a starter deck at once', list: 'Add many cards at once from a list' };
const DECKS = (window.DCG_ECONOMY?.decks ?? []).filter((d) => d.kind === 'ST');
/** What a deck holds, as [{ n, version, amount }], or null while the number of copies is not known. */
const deckCards = (deck) => (deck.cards.every(([, , copies]) => copies) ? deck.cards.filter(([n]) => byId.has(n)).map(([n, , copies, version]) => ({ n, version: version ?? REGULAR, amount: copies })) : null);
const plainNumber = (n) => n.toUpperCase().replace(/\s/g, '').replace(/(^[A-Z]+|-)0+(?=\d)/g, '$1'); // "BT07-002" is BT7-002, and "ST3-015" is ST3-15
let numbers = null; // every card by its plain number

/** Reads a pasted list: "4 BT7-002", "BT7-002 x4", "4 Agumon BT7-010", or only numbers. Gives the cards, and the lines without a card we know. */
function readList(text) {
  numbers ??= new Map(CARDS.map((c) => [plainNumber(c.n), c.n]));
  const found = new Map();
  const unknown = [];
  const NUMBER = /(?<![A-Z0-9])([A-Z]{1,4}\d{0,2}\s?-\s?\d{2,3})(?!\d)/gi;
  const read = (part, line) => {
    const [match] = part.matchAll(NUMBER);
    const n = match && numbers.get(plainNumber(match[1]));
    if (!n) return unknown.push(line);
    const [before, after] = [part.slice(0, match.index), part.slice(match.index + match[0].length)];
    const amount = Number(/^\D{0,2}(\d{1,3})(?=\s*[x×]?(?:\s|$|[,;:]))/i.exec(before)?.[1] ?? /(?:^|[\s,;:(x×])(\d{1,3})\W*$/i.exec(after)?.[1] ?? 1);
    if (amount) found.set(n, Math.min(MOST_COPIES, (found.get(n) ?? 0) + amount));
  };
  for (const line of text.split('\n').map((l) => l.replace(/["'[\]]/g, ' ').trim())) {
    if (!line || /^(\/\/|#)/.test(line)) continue; // comments in exported decks
    if ([...line.matchAll(NUMBER)].length < 2) read(line, line);
    else for (const part of line.split(/[,;\t]/).map((p) => p.trim()).filter(Boolean)) {
      // Two different cards without a comma between them: it is not certain which amount belongs to which card
      if (new Set(Array.from(part.matchAll(NUMBER), ([n]) => plainNumber(n))).size > 1) unknown.push(part);
      else read(part, part);
    }
  }
  return { list: [...found].map(([n, amount]) => ({ n, version: REGULAR, amount })), unknown };
}

const countIn = (list) => list.reduce((sum, { amount }) => sum + amount, 0);
const worthOf = (list) => list.reduce((sum, { n, version, amount }) => sum + amount * (versionPrice(n, version) ?? 0), 0);
const MOST_SHOWN = 120;
const previewCards = (list) => `<div class="grid">${list.slice(0, MOST_SHOWN).map(({ n, version, amount }) => `<div class="slot">${cardTile(versionCard(n, version))}<b class="have">×${amount}</b>${version === REGULAR ? '' : `<span class="version">${esc(versionLabel(n, version))}</span>`}</div>`).join('')}</div>
  ${list.length > MOST_SHOWN ? `<p class="muted">And ${number(list.length - MOST_SHOWN)} more.</p>` : ''}`;
const addButton = (list) => `<button class="primary" data-bulk-add ${list.length ? '' : 'disabled'}>Add ${plural(countIn(list), 'card')} to ${esc(folderName(state.target))}</button>`;
const chosenDeck = () => { const deck = DECKS.find((d) => d.code === state.deck); const list = deck && deckCards(deck); return list?.map((x) => ({ ...x, amount: x.amount * state.times })) ?? null; };

function renderBulk() {
  const box = $('bulk');
  if (!box) return;
  const on = state.mode === 'add' && state.way !== 'cards';
  $('cards').classList.toggle('bulk', on);
  if (!on) { box.innerHTML = ''; return; }
  if (state.way === 'list') {
    if (!$('list-text')) box.innerHTML = `<label class="list-label" for="list-text"><b>Paste or type your list</b><span>One card on each line: how many you own, and the card number.</span></label>
      <textarea id="list-text" rows="7" spellcheck="false" placeholder="4 BT7-002&#10;2 BT13-112&#10;1 P-035">${esc(state.text)}</textarea><div id="list-result"></div>`;
    return renderListResult();
  }
  const list = chosenDeck();
  if (!list) {
    const rows = DECKS.map((deck) => ({ deck, cards: deckCards(deck) })).sort((a, b) => !a.cards - !b.cards); // decks that cannot be added yet go last
    box.innerHTML = rows.length ? `<p class="lead">Choose the deck you bought to see its cards.</p>
      <div class="decks">${rows.map(({ deck, cards: held }) => `<button class="folder" data-deck="${deck.code}" ${held ? '' : 'disabled'}>${fan(bestCards((held ?? deck.cards.map(([n]) => ({ n, version: REGULAR })))))}<span><b>${esc(deckName(deck))}</b><small>${held ? `${plural(countIn(held), 'card')}${PRICES ? `, ${dollars(worthOf(held))}` : ''}` : 'Not possible yet: the number of copies is not known'}</small></span></button>`).join('')}</div>`
      : '<div class="empty"><strong>No deck lists right now</strong>Please try again tomorrow, or choose the cards one by one.</div>';
    return;
  }
  const deck = DECKS.find((d) => d.code === state.deck);
  box.innerHTML = `<button class="back" data-deck=""><span aria-hidden="true">‹</span> All starter decks</button>
    <div class="head-row"><div><h2>${esc(deckName(deck))}</h2><p>${plural(countIn(list), 'card')}${PRICES ? `, ${dollars(worthOf(list))} as single cards` : ''}</p></div>
    <div class="buttons"><span class="times">How many decks? <span class="stepper"><button data-times="-1" aria-label="One deck less" ${state.times > 1 ? '' : 'disabled'}>−</button><b>${state.times}</b><button data-times="1" aria-label="One deck more">+</button></span></span>${addButton(list)}</div></div>
    ${previewCards(list)}`;
}
const deckName = (deck) => (SETS.has(deck.code) ? setName(SETS.get(deck.code)) : deck.code);
function renderListResult() {
  const { list, unknown } = readList(state.text);
  $('list-result').innerHTML = !state.text.trim() ? '' : `<div class="head-row"><p role="status">${list.length ? `Found <b>${plural(countIn(list), 'card')}</b>, ${number(list.length)} different` : 'No card numbers found yet. They look like BT7-002.'}</p>${list.length ? addButton(list) : ''}</div>
    ${unknown.length ? `<div class="not-read"><p><b>${plural(unknown.length, 'line was', 'lines were')} not recognized and will be left out:</b></p><ul>${unknown.slice(0, 10).map((line) => `<li>${esc(line.slice(0, 80))}</li>`).join('')}</ul>${unknown.length > 10 ? `<p>And ${number(unknown.length - 10)} more.</p>` : ''}</div>` : ''}
    ${list.length ? `<p class="muted">All of these are added as regular cards. For special versions, open the card afterwards.</p>${previewCards(list)}` : ''}`;
}
function addBulk() {
  const list = state.way === 'deck' ? chosenDeck() : readList(state.text).list;
  const back = addMany(list, state.target);
  if (!back) return;
  say(`Added ${plural(countIn(list), 'card')} to ${folderName(state.target)}.`, back);
  Object.assign(state, { deck: null, times: 1, text: '' });
  $('bulk').innerHTML = '';
  renderBulk();
}
let listTimer;
document.addEventListener('input', ({ target: el }) => {
  if (el.id !== 'list-text') return;
  state.text = el.value.slice(0, 200000);
  clearTimeout(listTimer);
  listTimer = setTimeout(renderListResult, 250);
});

// ---------- totals ----------
const longDate = (day) => new Date(`${day}T12:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const shortDate = (day) => new Date(`${day}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** The totals above the sets: what the collection is worth, how that changed, and where the value is. */
function renderDash() {
  const box = $('dash');
  if (!box) return;
  const rows = allRows();
  box.hidden = !isStart() || !rows.length;
  if (box.hidden) { box.innerHTML = ''; return; }
  recordDay(); // so that the last point is what the page says
  const unpriced = countOf(rows.filter((row) => versionPrice(row.n, row.version) === null));
  const worth = (row) => versionPrice(row.n, row.version) ?? 0;
  const best = new Map(); // copies of one version in several folders are one card here
  for (const row of rows) if (worth(row)) { const key = `${row.n}|${row.version}`; best.set(key, { ...row, amount: (best.get(key)?.amount ?? 0) + row.amount }); }
  const top = [...best.values()].filter((row) => byId.has(row.n)).sort((a, b) => worth(b) - worth(a)).slice(0, 8);
  const folders = folderIds().filter((id) => id !== WISHLIST).map((id) => ({ id, value: rowsWorth(rows.filter((row) => row.folder === id)) })).filter(({ value }) => value).sort((a, b) => b.value - a.value);
  box.innerHTML = `<section class="panel ${guest ? '' : 'totals'}"><div class="sum"><h2>${PRICES ? 'Market value' : 'Your cards'}</h2>${PRICES ? `<p class="worth">${dollars(rowsWorth(rows))}</p>` : ''}
        <p>${plural(countOf(rows), 'card')}, ${number(new Set(rows.map((row) => row.n)).size)} different</p>${PRICES && unpriced ? `<p class="muted">${plural(unpriced, 'card has', 'cards have')} no market price yet and ${unpriced === 1 ? 'is' : 'are'} not counted.</p>` : ''}
        ${PRICES ? `<p class="muted">Prices of ${priceDate}. Selling usually brings in less.</p>` : ''}</div>
      ${PRICES && !guest ? '<div class="chart" id="chart"></div>' : ''}</section>
    ${top.length ? `<section class="panel"><h2>Most valuable cards</h2><div class="grid strip">${top.map((row) => `<div class="slot">${cardTile(versionCard(row.n, row.version))}${row.amount > 1 ? `<b class="have">×${row.amount}</b>` : ''}<span class="cost">${dollars(worth(row))}</span><span class="version">${esc(versionLabel(row.n, row.version))}</span></div>`).join('')}</div></section>` : ''}
    ${folders.length > 1 ? `<section class="panel"><h2>Value by folder</h2><div class="by-folder">${folders.map(({ id, value }) => `<button data-folder="${id}"><span>${esc(folderName(id))}</span><i style="width:${(value / folders[0].value) * 100}%"></i><b>${dollars(value)}</b></button>`).join('')}</div></section>` : ''}`;
  if (PRICES && !guest) drawChart();
}

/** A round step for the scale, so that there are 3 to 5 lines. */
function roundStep(size) {
  const rough = size / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((m) => m * power).find((step) => step >= rough);
}
let chartWidth = 0;
function drawChart() {
  const box = $('chart');
  const points = Object.entries(mine.history).sort(([a], [b]) => a.localeCompare(b)).map(([day, [value, count]]) => ({ day, value, count, at: Date.parse(day) }));
  const last = points.at(-1);
  if (points.length < 2) {
    box.innerHTML = '<h3>Value over time</h3><p class="first-point">Today is the first point. Every day you open this site adds one, and from the second day you will see a line here.</p>';
    return;
  }
  const [first] = points;
  const change = last.value - first.value;
  const cardsText = first.count === last.count ? `You had ${plural(first.count, 'card')}, the same as now.` : `You had ${plural(first.count, 'card')} then, and ${number(last.count)} now.`;
  const [W, H] = [Math.max(260, box.clientWidth), 210];
  chartWidth = box.clientWidth;
  const [low, high] = [Math.min(...points.map((p) => p.value)), Math.max(...points.map((p) => p.value))];
  const step = roundStep(Math.max(high - low, high * 0.04, 0.1));
  const from = Math.max(0, Math.floor(low / step) * step);
  const to = Math.max(from + step, Math.ceil(high / step) * step);
  const ticks = Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
  const tick = (v) => `$${v.toLocaleString('en-US', step < 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`;
  const left = 12 + 7.5 * Math.max(...ticks.map((v) => tick(v).length));
  const [right, top, bottom] = [W - 14, 26, H - 26];
  const x = (p) => left + ((p.at - first.at) / (last.at - first.at)) * (right - left);
  const y = (v) => bottom - ((v - from) / (to - from)) * (bottom - top);
  box.innerHTML = `<h3>Value over time</h3>
    <p>${Math.abs(change) < 0.005 ? 'The same as' : `${change > 0 ? 'Up' : 'Down'} <b>${dollars(Math.abs(change))}</b> since`} ${longDate(first.day)}. ${cardsText}</p>
    <div class="plot" tabindex="0" role="group" aria-label="Chart of the value of your collection. Use the left and right arrow keys to read each day."><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
      ${ticks.map((v) => `<line class="tick" x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}"/><text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${tick(v)}</text>`).join('')}
      <text x="${left}" y="${H - 6}">${shortDate(first.day)}</text><text x="${right}" y="${H - 6}" text-anchor="end">${last.day === today ? 'Today' : shortDate(last.day)}</text>
      <line class="cross" y1="${top}" y2="${bottom}" hidden/>
      <polyline points="${points.map((p) => `${x(p).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')}"/>
      <circle class="end" r="5" cx="${x(last)}" cy="${y(last.value)}"/><circle class="here" r="5" hidden/>
    </svg><div class="tip" role="status" hidden></div></div>
    <details class="how"><summary>Show as a table</summary><table><thead><tr><th>Day</th><th>Value</th><th>Cards</th></tr></thead><tbody>${[...points].reverse().map((p) => `<tr><td>${longDate(p.day)}</td><td>${dollars(p.value)}</td><td>${number(p.count)}</td></tr>`).join('')}</tbody></table></details>`;

  const plot = box.querySelector('.plot');
  const [cross, here, tip] = ['.cross', '.here', '.tip'].map((s) => plot.querySelector(s));
  let at = points.length - 1;
  const mark = (i) => {
    at = i;
    const p = points[i];
    const px = x(p);
    for (const el of [cross, here]) el.removeAttribute('hidden');
    cross.setAttribute('x1', px); cross.setAttribute('x2', px);
    here.setAttribute('cx', px); here.setAttribute('cy', y(p.value));
    tip.hidden = false;
    tip.innerHTML = `<b>${dollars(p.value)}</b><span>${plural(p.count, 'card')}</span><span>${longDate(p.day)}</span>`;
    tip.style.left = `${Math.max(0, Math.min(W - tip.offsetWidth, px - tip.offsetWidth / 2))}px`;
    tip.style.top = `${Math.max(0, y(p.value) - tip.offsetHeight - 14)}px`;
  };
  const leave = () => { for (const el of [cross, here]) el.setAttribute('hidden', ''); tip.hidden = true; };
  const near = (e) => { const px = e.clientX - plot.getBoundingClientRect().left; mark(points.reduce((best, p, i) => (Math.abs(x(p) - px) < Math.abs(x(points[best]) - px) ? i : best), 0)); };
  plot.addEventListener('pointermove', near);
  plot.addEventListener('pointerdown', near);
  plot.addEventListener('pointerleave', leave);
  plot.addEventListener('focus', () => { if (plot.matches(':focus-visible')) mark(at); });
  plot.addEventListener('blur', leave);
  plot.addEventListener('keydown', (e) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: points.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    mark(Math.max(0, Math.min(points.length - 1, to)));
  });
}
window.addEventListener('resize', () => { if ($('chart') && $('chart').clientWidth !== chartWidth) drawChart(); });

// ---------- folders ----------
/** "typed" is what the visitor already filled in, if something was wrong with it. */
function renderForm(problem = '', typed = { name: folderName(state.folder), note: noteOf(state.folder) }) {
  const { form } = state;
  if (!$('form')) return;
  $('form').innerHTML = !form ? '' : `<form id="folder-form"><label for="folder-name">${form === 'new' ? 'Name of the new folder' : 'Name'}</label>
    <input id="folder-name" maxlength="${LONGEST_NAME}" autocomplete="off" placeholder="Trade binder" value="${form === 'edit' || problem ? esc(typed.name) : ''}">${form === 'edit' ? `<label for="folder-note">Note <span class="muted">(optional, only you can see it)</span></label>
    <textarea id="folder-note" rows="3" maxlength="${Math.max(LONGEST_NOTE, typed.note.length)}">${esc(typed.note)}</textarea>` : ''}<button class="primary">${form === 'new' ? 'Create folder' : 'Save'}</button><button type="button" class="plain" data-form="">Cancel</button>
    ${problem ? `<p class="problem" role="alert">${problem}</p>` : ''}</form>`;
  if (form) { $('folder-name').focus(); $('folder-name').select(); }
}
function saveFolder(text, note = '') {
  const name = cleanName(text);
  const same = [...Object.values(TABS), ...folderIds().filter((id) => state.form === 'new' || id !== state.folder).map(folderName)].some((other) => other.toLowerCase() === name.toLowerCase());
  const problem = !name ? 'Type a name first.' : same ? 'This name is already used. Choose another one.' : state.form === 'new' && folderIds().length >= MOST_FOLDERS ? `You can have up to ${MOST_FOLDERS} folders.` : '';
  if (problem) return renderForm(problem, { name: text, note });
  const id = state.form === 'new' ? newId() : state.folder;
  if (changeCollection({ folders: { [id]: { name, made: mine.folders[id]?.made ?? Date.now() } }, notes: { [id]: cleanNote(note) } })) show('mine', id);
}
const newId = () => { const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (x) => (x % 36).toString(36)).join(''); return id in mine.folders || id in FIXED_FOLDERS ? newId() : id; };
function removeFolder() {
  const id = state.folder;
  const rows = allRows(id);
  const name = folderName(id);
  const { items, notes } = moveChanges(rows, UNSORTED);
  const back = changeCollection({ items, notes: { ...notes, [id]: '' }, folders: { [id]: { ...mine.folders[id], gone: true } } });
  if (back) say(`Deleted the folder ${name}.${rows.length ? ` Its ${plural(countOf(rows), 'card is', 'cards are')} in Unsorted now.` : ''}`, back);
  show('mine');
}
/** Opens a tab or folder, with a clean search. */
function show(tab, folder = null) {
  Object.assign(state, { tab, folder, mode: 'look', form: null, picked: new Set(), filters: noFilters(), all: false, page: 1 });
  redraw();
}
function redraw() {
  renderPage();
  updateAddress();
}

// ---------- messages ----------
let undo = null;
let noteTimer;
/** A message at the bottom of the screen, with an Undo button if there is something to put back. Those stay until they are closed. */
function say(text, back = null) {
  undo = back;
  clearTimeout(noteTimer);
  $('note').innerHTML = `<p>${esc(text)}</p>${back ? '<button class="primary" data-undo>Undo</button>' : ''}<button class="plain" data-hush>Close</button>`;
  if (!back) noteTimer = setTimeout(hush, 6000);
}
const hush = () => { undo = null; clearTimeout(noteTimer); $('note').innerHTML = ''; };

// ---------- backup ----------
function saveBackup() {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(mine)], { type: 'application/json' }));
  link.download = `digimon-collection-${today}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  say('Saved a backup file to your downloads. Keep it somewhere safe.');
}
function chooseBackup() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    const found = file.size < 5e6 ? readCollection(await file.text()) : null;
    if (!found) return say('This is not a backup of a collection, so nothing was changed.');
    if (!mine || !rowsOf.size) return restore(found);
    waiting = found;
    const count = Object.entries(found.items).reduce((sum, [key, [amount]]) => sum + (key.endsWith(`|${WISHLIST}`) ? 0 : amount), 0);
    clearTimeout(noteTimer);
    $('note').innerHTML = `<p>Replace the ${plural(countOf(allRows()), 'card')} here with the ${plural(count, 'card')} from the backup?</p><button class="primary" data-replace>Replace</button><button class="plain" data-hush>Cancel</button>`;
  });
  input.click();
}
let waiting = null; // a backup that was read, until the visitor agrees
/** Everything that is not in the backup becomes 0, and its folders are removed. */
function restore(found) {
  const items = Object.fromEntries([...Object.keys(mine?.items ?? {}).map((key) => [key, 0]), ...Object.entries(found.items).map(([key, [amount]]) => [key, amount])]);
  const folders = Object.fromEntries([...Object.entries(mine?.folders ?? {}).map(([id, f]) => [id, { ...f, gone: true }]), ...Object.entries(found.folders)]);
  const notes = Object.fromEntries([...Object.keys(mine?.notes ?? {}).map((key) => [key, '']), ...Object.entries(found.notes).map(([key, [text]]) => [key, text])]);
  waiting = null;
  const back = changeCollection({ items, folders, notes, history: found.history });
  if (back) say(`Restored ${plural(countOf(allRows()), 'card')} from the backup.`, back);
  show('mine');
}

// ---------- events and address ----------
function pageClick(t) {
  const d = t.dataset;
  if (d.own && d.n) quick(d.n, Number(d.own));
  else if (d.card && state.mode === 'pick') {
    if (!state.picked.delete(d.card)) state.picked.add(d.card);
    updateSlot(t.closest('.slot'));
    renderBar();
  } else if (d.tab) { show(d.tab); document.querySelector(`#tabs [data-tab="${d.tab}"]`).focus({ preventScroll: true }); }
  else if (d.folder) { show('mine', state.folder === d.folder ? null : d.folder); document.querySelector(`#folders [data-folder="${d.folder}"]`).focus({ preventScroll: true }); }
  else if ('add' in d) startAdding();
  else if ('finish' in d) finish();
  else if (d.way) {
    Object.assign(state, { way: d.way, deck: null, times: 1 });
    redraw();
    document.querySelector(`[data-way="${d.way}"]`).focus({ preventScroll: true });
  } else if (d.deck !== undefined) { state.deck = d.deck || null; state.times = 1; renderBulk(); $('cards').scrollIntoView({ block: 'start' }); }
  else if (d.times) { state.times = Math.max(1, Math.min(20, state.times + Number(d.times))); renderBulk(); document.querySelector(`[data-times="${d.times}"]:not(:disabled)`)?.focus({ preventScroll: true }); }
  else if ('bulkAdd' in d) addBulk();
  else if ('pickMode' in d) { state.mode = 'pick'; renderAround(); renderGrid(); document.querySelector('[data-everything]').focus({ preventScroll: true }); }
  else if ('everything' in d) {
    state.picked = new Set(state.cards.every((c) => state.picked.has(c.id)) ? [] : state.cards.map((c) => c.id));
    drawPage();
    renderBar();
    document.querySelector('[data-everything]').focus({ preventScroll: true });
  } else if ('discard' in d) removePicked();
  else if ('form' in d) { state.form = d.form || null; renderForm(); }
  else if ('remove' in d) removeFolder();
  else if ('undo' in d) { const back = undo; hush(); changeCollection(back); redraw(); }
  else if ('hush' in d) { waiting = null; hush(); }
  else if ('save' in d) { panel.close(); saveBackup(); }
  else if ('restore' in d) { panel.close(); chooseBackup(); }
  else if ('replace' in d) restore(waiting);
  else if ('reload' in d) location.reload();
  else return syncClick(t);
  return true;
}
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'folder-form') return;
  e.preventDefault();
  saveFolder($('folder-name').value, $('folder-note')?.value);
});
document.addEventListener('change', ({ target: el }) => {
  if (el.id === 'move-to' && el.value) movePicked(el.value);
  else if (el.id === 'target') { state.target = fixedFolder = el.value; if (el.value !== WISHLIST) lastFolder = el.value; document.querySelectorAll('[data-slot]').forEach(updateSlot); renderBulk(); updateAddress(); }
});
document.addEventListener('collection', ({ detail }) => {
  if (!detail.saved) say('Your browser did not save this. It may be out of space, or in a private window.');
  if (!mine || !$('cards')) { if (Boolean(mine) !== Boolean($('cards'))) renderPage(); return; } // it was started or removed just now, maybe in another tab
  if (detail.remote) { // changed on another device or in another tab, so cards and folders can be new or gone
    if (state.folder && !folderExists(state.folder)) return redraw();
    if (state.mode === 'add') $('mode-bar').innerHTML = ''; else renderGrid();
  }
  document.querySelectorAll('[data-slot]').forEach((slot) => { if (!detail.numbers || detail.numbers.has(byId.get(slot.dataset.slot).n)) updateSlot(slot); });
  renderAround();
});
// Amounts changed in the card details can mean that a card no longer belongs in the list behind it.
$('card').addEventListener('close', () => { if (!$('grid') || state.mode !== 'look') return; renderGrid(); if (state.panel) showFilters(true); });

const pageLink = () => [...(guest ? [`shared=${guest}`] : []), ...viewLink()];
const viewLink = () => (state.mode === 'add' ? ['view=add', `folder=${state.target}`, ...(state.way === 'cards' ? [] : [`way=${state.way}`])] : [...(state.tab === 'mine' ? [] : [`view=${state.tab}`]), ...(state.folder ? [`folder=${state.folder}`] : [])]);
function readPageLink(params) {
  if ((params.get('shared') ?? null) !== guest) return location.reload(); // from one collection to another
  const view = params.get('view');
  const folder = params.get('folder');
  state.mode = view === 'add' && !guest ? 'add' : 'look';
  state.tab = Object.hasOwn(TABS, view) ? view : 'mine';
  state.folder = state.tab === 'mine' && state.mode === 'look' && folder && folder !== WISHLIST ? folder : null;
  state.target = (state.mode === 'add' && folder) || UNSORTED;
  state.had = everything();
  state.way = Object.hasOwn(WAYS, params.get('way')) ? params.get('way') : 'cards';
  state.deck = null;
  if (state.mode !== 'add' && state.tab !== 'missing' && params.delete('alt')) params.set('version', 'alt'); // links from before every version had its own tile
}

/** Shows somebody else's collection, or why that is not possible. */
async function startGuest() {
  document.title = 'Shared Digimon Card Collection';
  $('title').textContent = 'Shared collection';
  $('collection').innerHTML = '<p class="muted">Loading the cards…</p>';
  try { await openShared(); } catch (error) {
    const gone = error.message === 'not found';
    $('collection').innerHTML = `<div class="panel empty"><strong>${gone ? 'This link does not work any more' : 'This collection could not be loaded'}</strong>${gone ? 'Its owner stopped sharing it, or the link is not complete. Ask them for a new one.' : esc(problemText(error.message))}<p class="start">${gone ? '' : '<button class="primary" data-reload>Try again</button>'}<a class="plain" href="collection.html">Go to my collection</a></p></div>`;
    return;
  }
  fromHash();
}

if (CARDS.length && guest) startGuest(); else if (CARDS.length) fromHash(); else $('collection').innerHTML = '<div class="panel empty"><strong>No card data yet</strong>Run “node database.mjs” in the tracker folder, then reload this page.</div>';
