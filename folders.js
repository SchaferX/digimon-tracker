// The folders of the collection page: how each type looks, the buttons to see only some of them, putting them in order, and the window to make or change one.
// The folders themselves are in mycards.js. Loaded after syncpanel.js and before collection.js, which has the state and the open folder.
// A folder is { name, made, at } and can have: "kind" (deck, binder or box), "color" (a color of the card game), "place" (its place in the order, without it "made" counts),
// "trade" (its cards are for trade) and "cover" (the card on the front, as "BT7-002|r"). People with the share link see all of these.

// ---------- how a folder looks ----------
const KIND_ICONS = {
  deck: '<path d="M4.5 6V2.5h7V6M3 6h10v7.5H3zM6.2 6a1.8 1.8 0 0 0 3.6 0"/>',
  binder: '<path d="M3 2.5h10v11H3zM5.5 2.5v11M8 5h2.7v2.6H8zM8 9.2h2.7"/>',
  box: '<path d="M1.5 6.5h13v6.5h-13zM3 6.5V4h10v2.5M6.3 9.5h3.4"/>',
  other: '<path d="M2 4h4.2l1.3 1.7H14v7.3H2z"/>',
  trade: '<path d="M2.5 5.5h10M10 3l2.5 2.5L10 8M13.5 10.5h-10M6 8l-2.5 2.5L6 13"/>',
};
const kindIcon = (kind) => `<svg class="kind-icon" viewBox="0 0 16 16" aria-hidden="true">${KIND_ICONS[kind] ?? KIND_ICONS.other}</svg>`;
const folderOf = (id) => mine?.folders[id] ?? {};
const kindWord = (id) => FOLDER_KINDS[folderOf(id).kind]?.[0] ?? '';

/** Three real cards, held like a hand of cards. */
const fan = (list) => `<span class="fan" aria-hidden="true">${list.length ? list.map((c) => `<img src="${src(c.art[versionArt(c).index])}" alt="" loading="lazy" draggable="false">`).join('') : '<i></i>'}</span>`;
/** The most valuable cards of a folder, so that it can be recognized. The cover that the visitor chose goes first. */
function bestCards(rows, most = 3, cover = '') {
  const best = new Map();
  for (const { n, version } of rows) best.set(`${n}|${version}`, `${n}|${version}` === cover ? Infinity : versionPrice(n, version) ?? 0);
  const found = [];
  for (const [key] of [...best].sort((a, b) => b[1] - a[1] || 0)) {
    const c = versionCard(...key.split('|'));
    if (c?.art?.length) found.push(c);
    if (found.length === most) break;
  }
  return found;
}
/** A drawing of the real thing, with the visitor's own cards in it. A folder without a type shows loose cards. */
function folderPicture({ kind, color, cover }, rows) {
  if (!Object.hasOwn(FOLDER_KINDS, kind ?? '')) return fan(bestCards(rows, 3, cover));
  const cards = bestCards(rows, kind === 'deck' ? 1 : 4, cover).map((c) => `<img src="${src(c.art[versionArt(c).index])}" alt="" loading="lazy" draggable="false">`);
  const inside = kind === 'binder' ? `<span class="sheet">${[0, 1, 2, 3].map((i) => cards[i] ?? '<i></i>').join('')}</span>` : `${cards.reverse().join('')}<span class="front"></span>`;
  return `<span class="pic ${kind}" ${Object.hasOwn(COLORS, color ?? '') ? `style="--c:${COLORS[color]}"` : ''} aria-hidden="true">${inside}</span>`;
}
const folderTile = (id, rows) => `<button class="folder ${Object.hasOwn(FIXED_FOLDERS, id) ? 'fixed' : ''}" data-folder="${id}" aria-pressed="${state.folder === id}">${folderPicture(folderOf(id), rows)}<span><b>${esc(folderName(id))}</b>${kindWord(id) ? `<span class="sr">${kindWord(id)}</span>` : ''}<small>${rows.length ? plural(countOf(rows), 'card') : 'Empty'}</small>${PRICES && rows.length ? `<small>${dollars(rowsWorth(rows))}</small>` : ''}${folderOf(id).trade ? `<small class="trade">${kindIcon('trade')}For trade</small>` : ''}</span></button>`;

// ---------- the folders on the page ----------
// "state.kind" is which folders are shown: all, one type, those without a type (other), or those for trade. Without an open folder, the cards below are the cards in these folders.
const KIND_TITLES = { all: 'All', ...Object.fromEntries(Object.entries(FOLDER_KINDS).map(([k, [, many]]) => [k, many])), other: 'Other', trade: 'For trade' };
const isKind = (id, kind) => kind === 'all' || (id !== UNSORTED && (kind === 'trade' ? folderOf(id).trade === true : (folderOf(id).kind ?? 'other') === kind));
const ownFolders = () => folderIds().filter((id) => !Object.hasOwn(FIXED_FOLDERS, id));
/** Which buttons there are, as [kind, number of folders]. None if they would not separate anything. */
function kindChoices() {
  const ids = ownFolders();
  const found = Object.keys(KIND_TITLES).slice(1).map((k) => [k, ids.filter((id) => isKind(id, k)).length]).filter(([, count]) => count);
  return found.length > 1 ? [['all', ids.length], ...found] : [];
}
/** The copies of every folder: folder -> [copies]. */
function rowsByFolder() {
  const found = new Map(folderIds().map((id) => [id, []]));
  for (const rows of rowsOf.values()) for (const row of rows) found.get(row.folder).push(row);
  return found;
}
function drawFolders() {
  if (drag?.float) return; // after letting go it is drawn again
  const copies = rowsByFolder();
  const kinds = kindChoices();
  const scrolled = [$('kinds').scrollLeft, $('folders').scrollLeft];
  $('kinds').innerHTML = kinds.length ? `<div class="segmented" role="group" aria-label="Which folders to show">${kinds.map(([k, count]) => `<button data-folders="${k}" aria-pressed="${state.kind === k}">${k === 'all' ? '' : kindIcon(k)}${KIND_TITLES[k]} <small>${count}</small></button>`).join('')}</div>` : '';
  if ($('arrange')) $('arrange').hidden = !ownFolders().length;
  $('folders').innerHTML = folderIds().filter((id) => id !== WISHLIST && isKind(id, state.kind)).map((id) => folderTile(id, copies.get(id))).join('');
  [$('kinds').scrollLeft, $('folders').scrollLeft] = scrolled;
}
/** On a phone the folders and the buttons are rows that scroll, so the chosen one is brought into view. */
function showOpenFolder() {
  for (const row of [$('kinds'), $('folders')]) {
    const open = row?.querySelector('[aria-pressed=true]');
    if (open) row.scrollLeft += open.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - open.offsetWidth) / 2;
  }
}

// ---------- an open folder ----------
const MAIN_DECK = 50;
const EGG_DECK = 5;
/** How full the deck is. A deck has exactly 50 cards, and up to 5 Digi-Eggs next to it. */
function deckCheck(rows) {
  const eggs = countOf(rows.filter((row) => byId.get(row.n)?.type === 'Digi-Egg'));
  const main = countOf(rows) - eggs;
  const extra = (count) => `${plural(count, 'extra card')} in the box`;
  const part = (label, have, most, text) => `<div><span>${label}</span><b>${number(have)} of ${most}</b>${bar(Math.min(have, most), most)}<small>${text}</small></div>`;
  return `<div class="deck-check">${part('Main deck', main, MAIN_DECK, main < MAIN_DECK ? `${plural(MAIN_DECK - main, 'card')} to go` : main > MAIN_DECK ? extra(main - MAIN_DECK) : 'Complete')}${part('Digi-Eggs', eggs, EGG_DECK, eggs > EGG_DECK ? extra(eggs - EGG_DECK) : 'Up to 5, if you want')}</div>`;
}
/** The name and totals of the open folder, or of all folders of the chosen kind. "note" is about cards without a price. */
function folderHead(rows, note) {
  const back = `<button class="back" data-tab="mine"><span aria-hidden="true">‹</span> ${TABS.mine}</button>`;
  const id = state.folder;
  if (!id) return `${back}<div class="head-row"><div><h2>${state.kind === 'other' ? 'Other folders' : KIND_TITLES[state.kind]}</h2><p>${total(rows)}</p>${note}</div></div>`;
  const f = folderOf(id);
  return `${back}<div class="head-row"><div class="folder-title">${folderPicture(f, rows)}<div><h2>${esc(folderName(id))}</h2><p>${kindWord(id) ? `${kindWord(id)}, ` : ''}${total(rows)}</p>
      ${f.trade ? `<p class="trade">${kindIcon('trade')}${guest ? 'These cards are for trade' : 'For trade. People with your share link can see this'}</p>` : ''}${note}${noteOf(id) ? `<p class="folder-note">${NOTE_ICON}<span>${esc(noteOf(id))}</span></p>` : ''}</div></div>
    ${f.kind === 'deck' && rows.length ? deckCheck(rows) : ''}
    ${guest || id === UNSORTED || state.mode === 'pick' ? '' : '<p class="buttons"><button class="plain" data-form="edit">Edit folder</button><button class="plain" data-remove>Delete folder</button></p>'}</div>`;
}

// ---------- the window to make or change a folder ----------
const EXAMPLES = { deck: 'Royal Knights', binder: 'Trade binder', box: 'Bulk commons', '': 'Lent to a friend' };
const folderWindow = (title, body) => { panel.innerHTML = `<div class="window"><div class="window-top"><h2 id="panel-title">${title}</h2><button class="shut" data-shut aria-label="Close">×</button></div>${body}</div>`; };
let filled = null; // what is filled in: { id: null for a new folder, name, kind, color, cover, trade, note }
function openFolderForm(id = null) {
  const kind = Object.hasOwn(FOLDER_KINDS, state.kind) ? state.kind : state.kind === 'other' ? '' : 'deck';
  filled = { id, name: '', kind: id ? '' : kind, color: '', cover: '', trade: !id && state.kind === 'trade', note: id ? noteOf(id) : '', ...(id && folderOf(id)) };
  drawFolderForm();
  panel.showModal();
  panel.scrollTop = 0;
  if (matchMedia('(hover: hover)').matches) $('folder-name').focus(); // on a phone the keyboard would cover the types
}
function drawFolderForm(problem = '') {
  const rows = filled.id ? allRows(filled.id) : [];
  const price = (row) => versionPrice(row.n, row.version) ?? 0;
  const covers = rows.filter((row) => byId.get(row.n)?.art?.length).sort((a, b) => price(b) - price(a));
  const radio = (name, value, more = '') => `<input type="radio" name="${name}" value="${value}" ${filled[name] === value ? 'checked' : ''} ${more}>`;
  folderWindow(filled.id ? 'Edit folder' : 'New folder', `<form id="folder-form" novalidate>
    <fieldset><legend>What is it?</legend><div class="kinds">${[...Object.entries(FOLDER_KINDS), ['', ['Something else']]].map(([k, [label]]) => `<label>${radio('kind', k)}${folderPicture({ ...filled, kind: k }, rows)}<span>${label}</span></label>`).join('')}</div></fieldset>
    <div><label for="folder-name">Name</label><input id="folder-name" name="name" maxlength="${LONGEST_NAME}" autocomplete="off" placeholder="${EXAMPLES[filled.kind]}" value="${esc(filled.name)}" ${problem ? 'aria-invalid="true" aria-describedby="folder-problem"' : ''}>${problem ? `<p id="folder-problem" class="problem" role="alert">${problem}</p>` : ''}</div>
    <fieldset id="folder-colors" ${filled.kind ? '' : 'hidden'}><legend>Color <span id="color-name" class="muted">${filled.color || 'Standard'}</span></legend><div class="swatches">${['', ...Object.keys(COLORS)].map((c) => `<label title="${c || 'Standard'}">${radio('color', c, `aria-label="${c || 'Standard'}"`)}<i ${c ? `style="--c:${COLORS[c]}"` : ''}></i></label>`).join('')}</div></fieldset>
    ${covers.length > 1 ? `<div><label for="folder-cover">Card on the front</label><select id="folder-cover" name="cover"><option value="">Most valuable card</option>${covers.map((row) => { const key = `${row.n}|${row.version}`; return `<option value="${key}" ${filled.cover === key ? 'selected' : ''}>${esc(byId.get(row.n).name)} (${row.n}${row.version === REGULAR ? '' : `, ${esc(versionLabel(row.n, row.version))}`})</option>`; }).join('')}</select></div>` : ''}
    <label class="check"><input type="checkbox" name="trade" ${filled.trade ? 'checked' : ''}><span>These cards are for trade<small>People with your share link can see this, and show only these cards.</small></span></label>
    ${filled.id ? `<div><label for="folder-note">Note <span class="muted">(optional, only you can see it)</span></label><textarea id="folder-note" name="note" rows="2" maxlength="${Math.max(LONGEST_NOTE, filled.note.length)}">${esc(filled.note)}</textarea></div>` : ''}
    <p class="buttons"><button class="primary">${filled.id ? 'Save changes' : 'Create folder'}</button><button type="button" class="plain" data-shut>Cancel</button></p></form>`);
}
function readFolderForm() {
  const form = new FormData($('folder-form'));
  Object.assign(filled, { name: form.get('name'), kind: form.get('kind'), color: form.get('color') ?? '', trade: form.has('trade'), cover: form.get('cover') ?? filled.cover, note: form.get('note') ?? filled.note });
}
function saveFolder() {
  readFolderForm();
  if (filled.id && !folderExists(filled.id)) { panel.close(); return say('This folder was deleted on another device.'); }
  const name = cleanName(filled.name);
  const same = [...Object.values(TABS), ...folderIds().filter((id) => id !== filled.id).map(folderName)].some((other) => other.toLowerCase() === name.toLowerCase());
  const problem = !name ? 'Type a name first.' : same ? 'This name is already used. Choose another one.' : !filled.id && folderIds().length >= MOST_FOLDERS ? `You can have up to ${MOST_FOLDERS} folders.` : '';
  if (problem) { drawFolderForm(problem); return $('folder-name').focus(); }
  const id = filled.id ?? newId();
  const now = Date.now();
  const last = Math.max(0, ...ownFolders().map(placeOf));
  const { made, place } = filled.id ? folderOf(id) : { made: now, place: last >= now ? last + PLACE_STEP : undefined }; // a new folder goes last
  if (!changeCollection({ folders: { [id]: cleanFolder({ ...filled, name, made, place }, now) }, notes: { [id]: cleanNote(filled.note) } })) return;
  panel.close();
  show('mine', id, isKind(id, state.kind) ? state.kind : 'all');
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
// The drawings follow the chosen color and cover right away.
panel.addEventListener('change', ({ target }) => {
  if (!target.closest('#folder-form') || !['kind', 'color', 'cover'].includes(target.name)) return;
  readFolderForm();
  const rows = filled.id ? allRows(filled.id) : [];
  for (const label of panel.querySelectorAll('.kinds label')) label.querySelector('.pic, .fan').outerHTML = folderPicture({ ...filled, kind: label.querySelector('input').value }, rows);
  $('folder-colors').hidden = !filled.kind;
  $('color-name').textContent = filled.color || 'Standard';
  $('folder-name').placeholder = EXAMPLES[filled.kind];
});

// ---------- putting folders in order ----------
const PLACE_STEP = 60000;
const placeOf = (id) => folderOf(id).place ?? folderOf(id).made ?? 0;
/** The new places for this order, as { folder: place }. Only for folders that have to move, so that two devices can each move another folder. */
function newPlaces(ids) {
  // The longest row of folders that are already in the right order stays where it is.
  const best = ids.map(() => ({ size: 1, from: -1 }));
  ids.forEach((id, i) => { for (let j = 0; j < i; j++) if (placeOf(ids[j]) < placeOf(id) && best[j].size >= best[i].size) best[i] = { size: best[j].size + 1, from: j }; });
  const stay = new Set();
  for (let i = best.reduce((top, b, k) => (b.size > best[top].size ? k : top), 0); ids.length && i >= 0; i = best[i].from) stay.add(ids[i]);
  const places = {};
  for (let i = 0; i < ids.length; i++) {
    if (stay.has(ids[i])) continue;
    let end = i;
    while (end < ids.length && !stay.has(ids[end])) end++;
    const low = i ? placeOf(ids[i - 1]) : placeOf(ids[end]) - PLACE_STEP * (end - i + 1);
    const high = end < ids.length ? placeOf(ids[end]) : low + PLACE_STEP * (end - i + 1);
    for (let k = i; k < end; k++) places[ids[k]] = low + ((high - low) * (k - i + 1)) / (end - i + 1);
    i = end;
  }
  const place = (id) => places[id] ?? placeOf(id);
  if (ids.every((id, i) => validPlace(place(id)) && (!i || place(ids[i - 1]) < place(id)))) return places;
  return Object.fromEntries(ids.map((id, i) => [id, Date.now() + (i - ids.length) * PLACE_STEP])); // no room left between two folders, so all get a new place
}
/** Moves everything else smoothly to its new place. */
function glide(list, change) {
  const before = list.map((el) => el.getBoundingClientRect());
  change();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  list.forEach((el, i) => {
    const now = el.getBoundingClientRect();
    const [x, y] = [before[i].left - now.left, before[i].top - now.top];
    if (x || y) el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 170, easing: 'ease-out' });
  });
}

// With a mouse, a folder can be dragged where it is. With a finger that would get in the way of scrolling, so there the "Arrange" window does it.
let drag = null; // { tile, x, y: where it started, dx, dy: where it is held, float: the copy that follows the mouse }
document.addEventListener('pointerdown', (e) => {
  const tile = e.target.closest('#folders .folder:not(.fixed)');
  if (!tile || guest || e.pointerType !== 'mouse' || e.button) return;
  const box = tile.getBoundingClientRect();
  drag = { tile, x: e.clientX, y: e.clientY, dx: e.clientX - box.left, dy: e.clientY - box.top, float: null };
});
/** Makes room at the folder under the mouse. */
function makeRoom(e, always = false) {
  const { tile } = drag;
  const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('#folders .folder:not(.fixed)');
  if (!over || over === tile || !tile.isConnected || (!always && over.getAnimations().length)) return; // not while it is still moving, or the two would keep changing places
  const list = [...tile.parentElement.children];
  glide(list, () => (list.indexOf(over) > list.indexOf(tile) ? over.after(tile) : over.before(tile)));
}
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!e.buttons) return endDrag(); // it was let go outside the window
  if (!drag.float) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    drag.float = drag.tile.cloneNode(true);
    drag.float.classList.add('floating');
    drag.float.style.width = `${drag.tile.offsetWidth}px`;
    document.body.append(drag.float);
    drag.tile.classList.add('gap');
    document.documentElement.classList.add('dragging');
  }
  drag.float.style.translate = `${e.clientX - drag.dx}px ${e.clientY - drag.dy}px`;
  makeRoom(e);
});
const noClick = (e) => { e.stopPropagation(); e.preventDefault(); };
function endDrag(save = false) {
  const { tile, float } = drag ?? {};
  drag = null;
  if (!float) return;
  float.remove();
  document.documentElement.classList.remove('dragging');
  addEventListener('click', noClick, true); // letting go is not a click
  setTimeout(() => removeEventListener('click', noClick, true), 0);
  if (save && tile.isConnected) {
    const id = tile.dataset.folder;
    const ids = ownFolders().filter((other) => other !== id);
    const beside = (el) => ids.indexOf(el?.dataset.folder); // with only some folders shown, it goes right next to one of those
    const [before, after] = [beside(tile.previousElementSibling), beside(tile.nextElementSibling)];
    if (before >= 0 || after >= 0) ids.splice(before >= 0 ? before + 1 : after, 0, id);
    if (ids.includes(id)) saveFolders(newPlaces(ids));
  }
  if ($('folders')) drawFolders();
}
/** Saves new places, and new types if there are any: { folder: kind }. Returns what puts it back. */
function saveFolders(places, kinds = {}) {
  const ids = Object.keys({ ...places, ...kinds });
  return ids.length ? changeCollection({ folders: Object.fromEntries(ids.map((id) => [id, cleanFolder({ ...folderOf(id), ...(id in places && { place: places[id] }), ...(id in kinds && { kind: kinds[id] }) }, 1)])) }) : null;
}
document.addEventListener('pointerup', (e) => { if (drag?.float) makeRoom(e, true); endDrag(true); });
document.addEventListener('pointercancel', () => endDrag());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag?.float) endDrag(); });

/** The window with all folders below each other, for a finger, a mouse or the keyboard. Nothing is saved before "Save". */
let draft = []; // [{ id, kind, rows }]
function openArrange() {
  const copies = rowsByFolder();
  draft = ownFolders().map((id) => ({ id, kind: folderOf(id).kind ?? '', rows: copies.get(id) }));
  folderWindow('Arrange folders', `<p>Drag a folder, or use its arrows. You can also choose its type.</p>
    <p class="sorts"><span>Sort by</span><button class="own-link" data-sortby="kind">Type</button><button class="own-link" data-sortby="name">Name</button>${PRICES ? '<button class="own-link" data-sortby="worth">Value</button>' : ''}</p>
    <ol id="order" class="order"></ol><p id="order-said" class="sr" role="status"></p>
    <p class="buttons order-save"><button class="primary" data-order-save>Save</button><button class="plain" data-shut>Cancel</button></p>`);
  drawOrder();
  panel.showModal();
  panel.scrollTop = 0;
}
const orderRow = ({ id, kind, rows }) => `<li data-id="${id}"><span class="grip" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3 5.5h10M3 10.5h10"/></svg></span><span class="mini">${folderPicture({ ...folderOf(id), kind }, rows)}</span>
  <div><b>${esc(folderName(id))}</b><select data-kind-of="${id}" aria-label="Type of ${esc(folderName(id))}">${[...Object.entries(FOLDER_KINDS), ['', ['No type']]].map(([k, [label]]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
  <button class="step" data-step="-1" aria-label="Move ${esc(folderName(id))} up">↑</button><button class="step" data-step="1" aria-label="Move ${esc(folderName(id))} down">↓</button></li>`;
function drawOrder() {
  $('order').innerHTML = draft.map(orderRow).join('');
  markEnds();
}
const markEnds = () => [...$('order').children].forEach((li, i) => { const [up, down] = li.querySelectorAll('.step'); up.disabled = !i; down.disabled = i === draft.length - 1; });
/** Puts the rows in the order of the draft. They stay the same rows, so pictures and focus stay too. */
function reorder(change) {
  const list = $('order');
  glide([...list.children], () => { change(); for (const { id } of draft) list.append(list.querySelector(`[data-id="${id}"]`)); });
  markEnds();
}
panel.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('.grip');
  if (!grip || e.button) return;
  e.preventDefault();
  const row = grip.closest('li');
  const list = $('order');
  const grab = e.clientY - row.getBoundingClientRect().top;
  let y = e.clientY;
  let frame;
  grip.setPointerCapture(e.pointerId);
  row.classList.add('held');
  const follow = () => {
    if (!row.isConnected) return; // the window was closed
    const edge = panel.getBoundingClientRect(); // a long list scrolls while a folder is held near the top or bottom
    if (y < edge.top + 60) panel.scrollTop -= 8; else if (y > edge.bottom - 110) panel.scrollTop += 8;
    row.style.translate = '';
    const middle = y - grab + row.offsetHeight / 2;
    const others = [...list.children].filter((el) => el !== row);
    const next = others.find((el) => middle < list.getBoundingClientRect().top + el.offsetTop - list.offsetTop + el.offsetHeight / 2 + (el.offsetTop > row.offsetTop ? -row.offsetHeight / 2 : row.offsetHeight / 2)) ?? null;
    if (next !== row.nextElementSibling) {
      glide(others, () => { // the others move around the held row, because the browser lets go of a row that is moved itself
        const down = !next || row.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING;
        while (row.nextElementSibling !== next) if (down) row.before(row.nextElementSibling); else row.after(row.previousElementSibling);
      });
    }
    row.style.translate = `0 ${y - grab - row.getBoundingClientRect().top}px`;
    frame = requestAnimationFrame(follow);
  };
  const move = (ev) => { y = ev.clientY; };
  const end = () => {
    cancelAnimationFrame(frame);
    grip.removeEventListener('pointermove', move);
    row.classList.remove('held');
    row.style.translate = '';
    const ids = [...list.children].map((el) => el.dataset.id);
    draft.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    markEnds();
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('lostpointercapture', end, { once: true }); // let go, or taken over by the browser
  follow();
});
panel.addEventListener('change', ({ target }) => {
  const entry = draft.find(({ id }) => id === target.dataset.kindOf);
  if (!entry) return;
  entry.kind = target.value;
  target.closest('li').querySelector('.mini').innerHTML = folderPicture({ ...folderOf(entry.id), kind: entry.kind }, entry.rows);
});
function saveOrder() {
  panel.close();
  const left = draft.filter(({ id }) => folderExists(id)); // one may have been deleted on another device in the meantime
  const ids = left.map(({ id }) => id);
  const fresh = ownFolders().filter((id) => !ids.includes(id)); // or made
  const back = saveFolders(newPlaces([...ids, ...fresh]), Object.fromEntries(left.filter(({ id, kind }) => (folderOf(id).kind ?? '') !== kind).map(({ id, kind }) => [id, kind])));
  if (!back) return;
  say('Saved your folders.', back);
  redraw(); // the chosen kind may have other folders now
}
const SORT_FOLDERS = {
  kind: (a, b) => { const kinds = [...Object.keys(FOLDER_KINDS), '']; return kinds.indexOf(a.kind) - kinds.indexOf(b.kind); },
  name: (a, b) => folderName(a.id).localeCompare(folderName(b.id), 'en', { numeric: true }),
  worth: (a, b) => rowsWorth(b.rows) - rowsWorth(a.rows),
};

/** Handles the buttons above. Returns false if it was something else. */
function folderClick(t) {
  const d = t.dataset;
  if (d.folders) { show('mine', null, d.folders); document.querySelector(`#kinds [data-folders="${d.folders}"]`)?.focus({ preventScroll: true }); }
  else if (d.form === 'arrange') openArrange();
  else if (d.form) openFolderForm(d.form === 'edit' ? state.folder : null);
  else if ('remove' in d) removeFolder();
  else if (d.step) {
    const from = draft.findIndex(({ id }) => id === t.closest('li').dataset.id);
    const to = from + Number(d.step);
    reorder(() => draft.splice(to, 0, ...draft.splice(from, 1)));
    (t.disabled ? t.parentElement.querySelector('.step:not(:disabled)') : t)?.focus();
    $('order-said').textContent = `${folderName(draft[to].id)} is now number ${to + 1} of ${draft.length}.`;
  } else if (d.sortby) { reorder(() => draft.sort(SORT_FOLDERS[d.sortby])); $('order-said').textContent = 'Sorted.'; }
  else if ('orderSave' in d) saveOrder();
  else return false;
  return true;
}
document.addEventListener('submit', (e) => { if (e.target.id === 'folder-form') { e.preventDefault(); saveFolder(); } });
