// The visitor's own collection: how many copies of each version of a card they own, and in which folder. Shared by all pages. Loaded after common.js.
// It is saved in the browser as single amounts, each with the time it was last changed: "BT7-002|r|main": [2, 1767190000000].
// "history" has one point for every day the site was opened: "2026-12-31": [market value, number of cards].
// An amount of 0 stays in the list, so that another device can be told about it.
// "notes" has the visitor's own notes, for copies ("BT7-002|r|main": ["Lent to Alex", 1767190000000]) and for folders ("abc123": [...]). An empty note stays too.
// Notes are private: the server never gives them to somebody with a view-only link.
// What a folder can have is written down in folders.js.
// The parts are the card number, the version and the folder. The version is "r" for the regular card, or an ID from data/prices.js.
const MY_KEY = 'collection';
const REGULAR = 'r';
const UNSORTED = 'main'; // every copy without a folder
const WISHLIST = 'wish'; // cards the visitor wants. They do not count as owned
const FIXED_FOLDERS = { [UNSORTED]: 'Unsorted', [WISHLIST]: 'Wishlist' };
const FOLDER_KINDS = { deck: ['Deck box', 'Deck boxes'], binder: ['Binder', 'Binders'], box: ['Storage box', 'Storage boxes'] };
const MOST_COPIES = 999;
const MOST_FOLDERS = 60;
const LONGEST_NAME = 40;
const LONGEST_NOTE = 300; // while typing
const MOST_NOTE = 1000; // what is kept, because moving copies can join notes. The same on the server
const SYNC_KEY = 'collection-sync'; // see sync.js
const VALID_KEY = /^([A-Z]{1,4}\d{0,2}-\d{2,3})\|(r|\d{1,9}f?)\|([a-z0-9]{1,12})$/;

// ---------- reading ----------
const COLLECTION_VERSION = 2; // 2 since folders have a type, an order and more
const emptyCollection = () => ({ kind: 'digimon-collection', version: COLLECTION_VERSION, folders: {}, items: {}, notes: {}, history: {} });
/** Turns saved text into a collection. Null if it is not one. Anything unexpected is left out, because a backup file could hold anything. */
function readCollection(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (data?.kind !== 'digimon-collection' || typeof data.items !== 'object' || !data.items) return null;
  const out = emptyCollection();
  for (const [id, f] of Object.entries(data.folders ?? {}).slice(0, 1000)) {
    if (validFolder(id, f)) out.folders[id] = cleanFolder(f, f.at);
  }
  for (const [key, item] of Object.entries(data.items)) {
    const [amount, at] = Array.isArray(item) ? item : [];
    if (VALID_KEY.test(key) && validAmount(amount)) out.items[key] = [amount, validTime(at)];
  }
  for (const [key, note] of Object.entries(data.notes ?? {})) {
    const [text, at] = Array.isArray(note) ? note : [];
    if (validNote(key, text)) out.notes[key] = [cleanNote(text), validTime(at)];
  }
  for (const [day, point] of Object.entries(data.history ?? {})) {
    if (validDay(day, point)) out.history[day] = [point[0], point[1]];
  }
  return out;
}
const validTime = (t) => (Number.isSafeInteger(t) && t > 0 ? t : 1);
const validAmount = (amount) => Number.isInteger(amount) && amount >= 0 && amount <= MOST_COPIES;
const validFolderId = (id) => /^[a-z0-9]{1,12}$/.test(id) && !Object.hasOwn(FIXED_FOLDERS, id);
const validFolder = (id, f) => validFolderId(id) && typeof f?.name === 'string';
const validNote = (key, text) => (VALID_KEY.test(key) || validFolderId(key)) && typeof text === 'string';
const cleanNote = (text) => text.replace(/\r\n?/g, '\n').replace(/[\0-\x09\x0b-\x1f\x7f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MOST_NOTE);
const validPlace = (place) => Number.isFinite(place) && place > 0 && place <= 1e14;
const cleanFolder = (f, at) => ({
  name: cleanName(f.name) || 'Folder', made: validTime(f.made), at: validTime(at),
  ...(Object.hasOwn(FOLDER_KINDS, f.kind ?? '') && { kind: f.kind }), ...(Object.hasOwn(COLORS, f.color ?? '') && { color: f.color }), ...(validPlace(f.place) && { place: f.place }),
  ...(f.trade === true && { trade: true }), ...(typeof f.cover === 'string' && VALID_KEY.test(`${f.cover}|x`) && { cover: f.cover }), ...(f.gone === true && { gone: true }),
});
const validDay = (day, point) => /^\d{4}-\d\d-\d\d$/.test(day) && Boolean(Date.parse(day)) && Array.isArray(point) && Number.isFinite(point[0]) && point[0] >= 0 && Number.isInteger(point[1]) && point[1] >= 0;
const cleanName = (name) => name.replace(/\s+/g, ' ').trim().slice(0, LONGEST_NAME);

let mine = null; // the collection, or null if none was started on this device
let guest = null; // the ID of somebody else's collection, while looking at it through their link. Then "mine" is theirs, and nothing can be changed
let rowsOf = new Map(); // card number -> its copies: [{ key, version, folder, amount }]
let savedText; // what "mine" was read from, so that it is only read again if it changed
function loadCollection() {
  if (guest) return;
  const text = storage(MY_KEY);
  if (text === savedText) return;
  savedText = text;
  mine = readCollection(text);
  sortRows();
  // Saved by an older version of the site. It can have skipped something from another device that it did not know, such as the type of a folder, so the next sync gets everything once more.
  if (mine && !text.includes(`"version":${COLLECTION_VERSION},`)) { const sync = syncState(); if (sync?.since) storage(SYNC_KEY, JSON.stringify({ ...sync, since: 0 })); }
}
function sortRows() {
  rowsOf = new Map();
  for (const [key, [amount]] of Object.entries(mine?.items ?? {})) {
    if (!amount) continue;
    const [n, version, folder] = key.split('|');
    const row = { key, n, version, folder: folderExists(folder) ? folder : UNSORTED, amount };
    if (rowsOf.has(n)) rowsOf.get(n).push(row); else rowsOf.set(n, [row]);
  }
}
const folderExists = (id) => id in FIXED_FOLDERS || Boolean(mine?.folders[id] && !mine.folders[id].gone);
const folderName = (id) => FIXED_FOLDERS[id] ?? mine?.folders[id]?.name ?? '';
/** Unsorted first, then the visitor's own folders in their order, and the wishlist last. */
const folderIds = () => [UNSORTED, ...Object.entries(mine?.folders ?? {}).filter(([, f]) => !f.gone).sort(([, a], [, b]) => (a.place ?? a.made) - (b.place ?? b.made)).map(([id]) => id), WISHLIST];

/** The copies of a card in one folder, or without a folder all copies that are owned. */
const copiesOf = (n, folder = null) => (rowsOf.get(n) ?? []).filter((row) => (folder ? row.folder === folder : row.folder !== WISHLIST));
const countOf = (rows) => rows.reduce((sum, row) => sum + row.amount, 0);
const allRows = (folder = null) => [...rowsOf.keys()].flatMap((n) => copiesOf(n, folder));

/** The other versions of a card, as [ID, label, price]. Empty while the price file has no IDs. */
const versionsOf = (n) => (PRICES && Object.hasOwn(PRICES.cards, n) ? PRICES.cards[n].v ?? [] : []).filter(([, , id]) => id).map(([label, price, id]) => [id, label, price]);
/** False for the few cards of which no version is the regular one, such as some promos. */
const hasRegular = (n) => !versionsOf(n).length || 'p' in PRICES.cards[n];
const versionLabel = (n, version) => (version === REGULAR ? (hasRegular(n) ? 'Regular card' : 'Version not chosen') : versionsOf(n).find(([id]) => id === version)?.[1] ?? 'Special version');
/** The market price of one copy, or null. The regular card counts for the price at the top of the card details. */
const versionPrice = (n, version) => (!PRICES ? null : version === REGULAR ? cardPrices({ n }).amount : versionsOf(n).find(([id]) => id === version)?.[2] ?? null);
/** The note of copies (by their key) or of a folder (by its ID), or nothing. */
const noteOf = (key) => mine?.notes[key]?.[0] ?? '';
const rowsWorth = (rows) => rows.reduce((sum, row) => sum + row.amount * (versionPrice(row.n, row.version) ?? 0), 0);

// ---------- changing ----------
/**
 * Saves new amounts, folders and notes: { items: { key: amount }, folders: { id: { name, made, gone, and more } }, notes: { key: text } }. "history" replaces all points, for a backup.
 * A note goes away with the last copy. If that copy comes back right after, for example because the minus was a mistake, so does the note.
 * Returns what puts everything back, for an Undo button, or null if the browser refused to save.
 */
let lostNotes = {}; // the notes that the last change took away
function changeCollection({ items = {}, folders = {}, notes = {}, history }) {
  if (guest) return null;
  loadCollection(); // another tab may have changed it
  const data = mine ?? emptyCollection();
  if (!mine && storage(MY_KEY)) storage(`${MY_KEY}-damaged`, storage(MY_KEY)); // never throw away something that could not be read
  const undo = { items: {}, folders: {}, notes: {} };
  const now = Date.now();
  const texts = { ...notes };
  const lost = {};
  for (const [key, amount] of Object.entries(items)) {
    undo.items[key] = data.items[key]?.[0] ?? 0;
    const note = data.notes[key]?.[0];
    if (!(key in texts) && amount <= 0 && note) { texts[key] = ''; lost[key] = note; }
    else if (!(key in texts) && amount > 0 && !undo.items[key] && lostNotes[key]) texts[key] = lostNotes[key];
    data.items[key] = [Math.max(0, Math.min(MOST_COPIES, amount)), now];
  }
  for (const [id, folder] of Object.entries(folders)) {
    undo.folders[id] = data.folders[id] ? { ...data.folders[id] } : { ...folder, gone: true };
    const { gone, ...rest } = { ...folder, at: now };
    data.folders[id] = gone ? { ...rest, gone } : rest;
  }
  for (const [key, text] of Object.entries(texts)) {
    undo.notes[key] = data.notes[key]?.[0] ?? '';
    if (text === undo.notes[key]) delete texts[key]; else data.notes[key] = [cleanNote(text), now];
  }
  const changed = [...Object.keys(items).map((key) => `i|${key}`), ...Object.keys(folders).map((id) => `f|${id}`), ...Object.keys(texts).map((key) => `n|${key}`)];
  if (history) {
    changed.push(...Object.keys({ ...data.history, ...history }).filter((day) => String(data.history[day]) !== String(history[day])).map((day) => `h|${day}`));
    undo.history = data.history;
    data.history = history;
  }
  const saved = keep(data, changed);
  if (saved) {
    mine = data;
    lostNotes = lost;
    sortRows();
  } else { // back to what is really saved
    savedText = undefined;
    loadCollection();
  }
  const numbers = Object.keys(folders).length ? null : new Set([...Object.keys(items), ...Object.keys(texts)].map((key) => key.split('|')[0]));
  document.dispatchEvent(new CustomEvent('collection', { detail: { saved, numbers } })); // "numbers" are the changed cards, or null for all of them
  return saved ? undo : null;
}
/** Writes the collection to the browser. "changed" are the entries that still have to go online, as "i|..." for cards, "f|..." for folders, "n|..." for notes and "h|..." for days. */
function keep(data, changed) {
  try {
    const sync = syncState();
    if (sync && changed.length) localStorage.setItem(SYNC_KEY, JSON.stringify({ ...sync, pending: [...new Set([...sync.pending, ...changed])] })); // first, so that no change is ever forgotten
    const text = JSON.stringify(data);
    localStorage.setItem(MY_KEY, text);
    savedText = text;
    return true;
  } catch { return false; }
}
/** What this device knows about the online copy, or null without one: { code, since, pending, shared, at, seen, gone }. */
function syncState() {
  try {
    const s = JSON.parse(storage(SYNC_KEY));
    return typeof s?.code === 'string' && Array.isArray(s.pending) ? s : null;
  } catch { return null; }
}
const startCollection = () => { navigator.storage?.persist?.().catch(() => {}); return changeCollection({}); }; // asks the browser not to clear it by itself
const amountOf = (key) => mine?.items[key]?.[0] ?? 0;
const addCopies = (n, version, folder, by) => { const key = `${n}|${version}|${folder}`; return changeCollection({ items: { [key]: amountOf(key) + by } }); };

/** Adds a whole list at once: [{ n, version, amount }]. */
function addMany(list, folder) {
  const items = {};
  for (const { n, version, amount } of list) {
    const key = `${n}|${version}|${folder}`;
    items[key] = (items[key] ?? amountOf(key)) + amount;
  }
  return changeCollection({ items });
}

/** Keeps what the collection is worth today. Says nothing to the page, because no card changes. */
function recordDay() {
  loadCollection();
  if (guest || !mine || !PRICES) return;
  const all = allRows();
  if (!all.length && !Object.keys(mine.history).length) return; // the line starts with the first card
  const day = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
  const point = [Math.round(rowsWorth(all) * 100) / 100, countOf(all)];
  if (String(mine.history[day]) === String(point)) return;
  mine.history[day] = point;
  if (keep(mine, [`h|${day}`])) window.syncSoon?.(); // if it was not saved, the next change says so
}
let recordTimer;

/** The changes that move copies to another folder, for changeCollection(). Copies of the same version are added together, and so are their notes. */
function moveChanges(rows, folder) {
  const items = {};
  const notes = {};
  for (const row of rows) {
    const to = `${row.n}|${row.version}|${folder}`;
    if (to === row.key) continue;
    items[to] = (items[to] ?? amountOf(to)) + row.amount;
    items[row.key] = 0;
    const note = noteOf(row.key);
    if (!note) continue;
    notes[to] = [...new Set([notes[to] ?? noteOf(to), note].filter(Boolean))].join('\n');
    notes[row.key] = '';
  }
  return { items, notes };
}

// ---------- card details ----------
// One list with every version of the card, its price, and how many copies are in the folder that is chosen above it.
const FEW_VERSIONS = 6; // some cards have more than 20, so the rest waits behind a button
let fixedFolder = null; // set by the collection page while a folder is open or being filled
let lastFolder = UNSORTED; // the folder chosen last
let own = { n: null }; // the open card: { n, folder, all: show every version, seen: versions that stay in the list, editing: the note being written, as { key, text } }
/** The folders for a select field, each type below its name. */
function folderOptions(chosen, ids = folderIds()) {
  const options = (list) => list.map((id) => `<option value="${id}" ${id === chosen ? 'selected' : ''}>${esc(folderName(id))}</option>`).join('');
  const kind = (id) => mine?.folders[id]?.kind;
  const own = ids.filter((id) => !Object.hasOwn(FIXED_FOLDERS, id));
  if (!own.some(kind)) return options(ids);
  const groups = [...Object.entries(FOLDER_KINDS).map(([k, [, many]]) => [many, own.filter((id) => kind(id) === k)]), ['Other folders', own.filter((id) => !kind(id))]];
  return options(ids.filter((id) => id === UNSORTED)) + groups.map(([name, list]) => (list.length ? `<optgroup label="${name}">${options(list)}</optgroup>` : '')).join('') + options(ids.filter((id) => id === WISHLIST));
}
const stepper = (amount, data, name) => `<span class="stepper"><button data-own="-1" ${data} aria-label="One less: ${esc(name)}" ${amount ? '' : 'disabled'}>−</button><b>${amount}</b><button data-own="1" ${data} aria-label="One more: ${esc(name)}" ${amount < MOST_COPIES ? '' : 'disabled'}>+</button></span>`;

/** The part of the card details about the visitor's copies. Hidden until they start a collection. */
function ownBlock(c) {
  if (!mine) return '';
  if (guest) return guestBlock(c);
  // Another picture of the same card keeps the folder. A new card opens where its copies are.
  if (own.n !== c.n) saveNote();
  if (own.n !== c.n) own = { n: c.n, folder: fixedFolder ?? ownedIn(c.n)[0]?.[0] ?? lastFolder, all: false, seen: new Set() };
  return `<section id="own" class="own" aria-label="Your copies">${ownContents()}</section>`;
}
/** Somebody else's copies, only to look at. */
function guestBlock({ n }) {
  const rows = rowsOf.get(n) ?? [];
  const owned = countOf(copiesOf(n));
  return `<section class="own" aria-label="Copies in this collection"><div class="own-top"><h3>${owned ? `In this collection: <b>${owned}</b>` : 'Not in this collection'}</h3>${rows.some((row) => row.folder === WISHLIST) ? '<p>On the wishlist</p>' : ''}</div>
    ${owned ? `<ul>${copiesOf(n).map((row) => `<li><span>${esc(versionLabel(n, row.version))}</span><span class="cost">${esc(folderName(row.folder))}${mine.folders[row.folder]?.trade ? ', <span class="trade">for trade</span>' : ''}</span><b>×${row.amount}</b></li>`).join('')}</ul>` : ''}</section>`;
}
/** The folders with copies of a card, as [folder, amount], the most copies first. */
function ownedIn(n) {
  const amounts = new Map();
  for (const row of copiesOf(n)) amounts.set(row.folder, (amounts.get(row.folder) ?? 0) + row.amount);
  return [...amounts].sort((a, b) => b[1] - a[1]);
}
/** Every version as [ID, label, price], the regular card first and then from cheap to expensive. The ID is missing while the price file has none. */
function ownVersions(n) {
  const others = (PRICES && Object.hasOwn(PRICES.cards, n) ? PRICES.cards[n].v ?? [] : []).map(([label, price, id]) => [id, label, price]).sort((a, b) => (a[2] ?? Infinity) - (b[2] ?? Infinity) || 0);
  const gone = [...new Set((rowsOf.get(n) ?? []).map((row) => row.version))].filter((v) => v !== REGULAR && !others.some(([id]) => id === v)).map((v) => [v, versionLabel(n, v), null]);
  // If no version is the regular one, that row only shows up when copies were added without choosing a version.
  const regular = hasRegular(n) || (rowsOf.get(n) ?? []).some((row) => row.version === REGULAR) || own.seen.has(REGULAR);
  return [...(regular ? [[REGULAR, versionLabel(n, REGULAR), versionPrice(n, REGULAR)]] : []), ...others, ...gone];
}
const NOTE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5h11v7l-4 4h-7zM13.5 9.5h-4v4M5 5.7h6M5 8.3h3"/></svg>';
/** The note of these copies: its text, a small button to add one, or the field to write it in. "name" says which copies. */
function noteLine(key, name, prefix = '') {
  const note = noteOf(key);
  if (own.editing?.key === key) {
    return `<form id="own-note" class="note-form"><label for="own-note-text">${esc(name)}</label>
      <textarea id="own-note-text" rows="2" maxlength="${Math.max(LONGEST_NOTE, note.length)}" placeholder="Lent to a friend, waiting for delivery…">${esc(own.editing.text)}</textarea>
      <p class="muted">Only you can see your notes, not people with your share link.</p>
      <p class="buttons"><button class="primary">Save note</button><button type="button" class="plain" data-note-cancel>Cancel</button>${note ? '<button type="button" class="own-link" data-note-drop>Delete note</button>' : ''}</p></form>`;
  }
  return note ? `<button class="own-note" data-note-open="${key}" title="Change this note">${NOTE_ICON}<span>${prefix}${esc(note)}</span></button>` : `<button class="own-note add" data-note-open="${key}" aria-label="Add a note: ${esc(name)}">+ Add ${prefix ? 'wishlist note' : 'note'}</button>`;
}
function openNote(key) {
  saveNote(); // another note may still be open
  own.editing = { key, text: noteOf(key) };
  updateOwn();
  const field = $('own-note-text');
  field?.focus();
  field?.setSelectionRange(field.value.length, field.value.length);
}
/** Saves the note being written. Also when the visitor goes on without pressing "Save note", so that nothing they typed is lost. */
function saveNote() {
  const { key, text } = own.editing ?? {};
  if (!key) return;
  const note = cleanNote(text);
  if (amountOf(key) && note !== noteOf(key) && !changeCollection({ notes: { [key]: note } })) return; // not saved, so the field stays open
  closeNote();
}
function closeNote() {
  const key = own.editing?.key;
  const inside = $('own-note')?.contains(document.activeElement);
  own.editing = null;
  updateOwn();
  if (inside) document.querySelector(`[data-note-open="${key}"]`)?.focus({ preventScroll: true });
}
function ownContents() {
  const { n } = own;
  if (!folderExists(own.folder)) own.folder = UNSORTED;
  const here = copiesOf(n, own.folder);
  const places = ownedIn(n);
  const owned = countOf(copiesOf(n));
  const wishes = copiesOf(n, WISHLIST);
  const wanted = wishes.length > 0;
  const amount = (id) => countOf(here.filter((row) => row.version === id));
  const versions = ownVersions(n);
  for (const row of rowsOf.get(n) ?? []) own.seen.add(row.version);
  const short = !own.all && versions.length > FEW_VERSIONS + 1;
  const list = short ? versions.filter(([id], i) => i < FEW_VERSIONS || own.seen.has(id)) : versions;
  const also = places.filter(([id]) => id !== own.folder);
  const add = (id) => { const row = here.find((r) => r.version === id); return row?.key ?? `${n}|${id}|${own.folder}`; };
  const noteKey = (rows) => (rows.find((row) => noteOf(row.key)) ?? rows[0]).key;
  const wishNote = wanted && own.folder !== WISHLIST ? noteLine(noteKey(wishes), 'Wishlist note', 'Wishlist: ') : ''; // without choosing the wishlist below first
  return `<div class="own-top"><h3 role="status">${owned ? `You own <b>${owned}</b>` : 'You do not own this card yet'}</h3>
      <button class="wish" data-wish aria-pressed="${wanted}"><span aria-hidden="true">${wanted ? '♥' : '♡'}</span> ${wanted ? 'On your wishlist' : 'Add to wishlist'}</button></div>
    ${wishNote}
    <label class="own-folder">${own.folder === WISHLIST ? 'Copies you want' : 'Copies in'} <select id="own-folder">${folderOptions(own.folder)}</select></label>
    <ul>${list.map(([id, label, price]) => `<li class="${id && amount(id) ? 'has' : ''}"><span>${esc(label)}</span><span class="cost">${price ? dollars(price) : 'No price'}</span>${id ? stepper(amount(id), `data-key="${add(id)}"`, label) : '<span class="stepper later">Soon</span>'}${id && amount(id) ? noteLine(noteKey(here.filter((row) => row.version === id)), `Note for ${label} in ${folderName(own.folder)}`) : ''}</li>`).join('')}</ul>
    ${list.length < versions.length ? `<button class="own-link" data-own-all>Show all ${versions.length} versions</button>` : ''}
    ${versions.some(([id]) => !id) ? '<p class="muted">Special versions can be added soon.</p>' : ''}
    ${also.length || here.length ? `<div class="own-foot">${also.length ? `<p>Also in ${also.map(([id, count]) => `<button class="own-link" data-own-folder="${id}">${esc(folderName(id))} (${count})</button>`).join(', ')}</p>` : ''}
      ${here.length ? `<select id="own-move" aria-label="Move these copies to another folder"><option value="">Move ${countOf(here) === 1 ? 'this copy' : `these ${countOf(here)}`} to…</option>${folderOptions(null, folderIds().filter((id) => id !== own.folder && id !== WISHLIST))}</select>` : ''}</div>` : ''}`;
}
function updateOwn() {
  const box = $('own');
  if (!box || !mine || guest) return;
  const at = document.activeElement;
  const [inside, id, key, by] = [box.contains(at), at?.id, at?.dataset?.key, at?.dataset?.own];
  const marked = id === 'own-note-text' && [at.selectionStart, at.selectionEnd];
  box.innerHTML = ownContents();
  if (!inside) return; // the old button is gone, so the focus goes to the new one
  const same = key && [...box.querySelectorAll('[data-own]')].filter((b) => b.dataset.key === key && !b.disabled);
  ((same && (same.find((b) => b.dataset.own === by) ?? same[0])) || (id && $(id)) || (at.matches('[data-wish]') && box.querySelector('[data-wish]')) || $('own-folder')).focus({ preventScroll: true });
  if (marked && $('own-note-text')) $('own-note-text').setSelectionRange(...marked); // typing goes on where it was
}

/** Handles the buttons of the card details. Returns false if it was something else. */
function ownClick(t) {
  const d = t.dataset;
  if (d.own && d.key) {
    const [n, version, folder] = d.key.split('|');
    addCopies(n, version, folder, Number(d.own));
  } else if (d.ownFolder) { own.folder = d.ownFolder; updateOwn(); }
  else if (d.noteOpen) openNote(d.noteOpen);
  else if ('noteCancel' in d) closeNote();
  else if ('noteDrop' in d) { own.editing.text = ''; saveNote(); }
  else if ('ownAll' in d) { own.all = true; updateOwn(); }
  else if ('wish' in d) {
    const wanted = copiesOf(own.n, WISHLIST);
    changeCollection({ items: wanted.length ? Object.fromEntries(wanted.map((row) => [row.key, 0])) : { [`${own.n}|${REGULAR}|${WISHLIST}`]: 1 } });
  } else return false;
  return true;
}
document.addEventListener('change', ({ target }) => {
  if (target.id === 'own-folder') {
    saveNote();
    own.folder = target.value;
    if (own.folder !== WISHLIST) lastFolder = own.folder;
    updateOwn();
  } else if (target.id === 'own-move' && target.value) {
    const to = target.value; // saving the note draws the list again
    saveNote();
    const rows = copiesOf(own.n, own.folder);
    own.folder = to; // the copies stay in view
    changeCollection(moveChanges(rows, to));
  }
});
document.addEventListener('input', ({ target }) => { if (target.id === 'own-note-text') own.editing.text = target.value; });
document.addEventListener('submit', (e) => { if (e.target.id === 'own-note') { e.preventDefault(); saveNote(); } });
document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'own-note-text' || e.isComposing) return;
  if (e.key === 'Escape') { e.preventDefault(); closeNote(); } // only the note, not the whole card
  else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveNote(); }
});
window.addEventListener('pagehide', saveNote);
$('card').addEventListener('close', () => { if ($('card').open) return; saveNote(); own = { n: null }; });
document.addEventListener('collection', ({ detail }) => {
  clearTimeout(recordTimer);
  recordTimer = setTimeout(recordDay, 800); // once, after a series of changes
  updateOwn();
  if (!detail.remote) window.syncSoon?.();
  if (!detail.saved && $('own')) $('own').insertAdjacentHTML('beforeend', '<p class="problem">Your browser did not save this. It may be out of space, or in a private window.</p>');
});
window.addEventListener('storage', (e) => { // changed in another tab
  if (e.key !== MY_KEY || guest) return;
  loadCollection();
  document.dispatchEvent(new CustomEvent('collection', { detail: { saved: true, numbers: null, remote: true } }));
});
loadCollection();
recordDay();
