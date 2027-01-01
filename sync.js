// Keeps the visitor's collection the same on all their devices, through the server in worker/collections.js. Loaded after mycards.js.
// The page always works with the copy in this browser. This only sends what changed, and takes over what changed on another device.
// It asks the server when a page opens, when the visitor comes back to it, and shortly after a change. Never on a timer, because the free plan has a daily limit.
// What it remembers (SYNC_KEY): "code" = the private code, "since" = the last state of the server this device has seen, "pending" = entries that still have to be sent,
// "shared" = the ID of the view-only link, "at" = when it last worked, "seen" = the visitor saved their code, "gone" = the server does not know this code any more.
const SYNC_SERVER = 'https://digimon-collections.dcardstracker.workers.dev';
const SEND_MOST = 500; // entries at once, the same as on the server
const SEND_SIZE = 180000; // and no more than this many bytes, because notes can be long. The server takes 200,000
const SYNC_AFTER = 2500; // a pause after the last change, so that adding ten cards is one message
const SYNC_AGAIN = 30000; // opening another page or coming back sooner than this asks nothing

const sync = { busy: false, again: false, problem: null, timer: 0, wait: SYNC_AGAIN };
const tellPage = () => document.dispatchEvent(new CustomEvent('sync'));
const saveSync = (state) => localStorage.setItem(SYNC_KEY, JSON.stringify(state));

/** Asks the server. Throws an error with the reason: "offline", or what the server says. */
async function askServer(path, body) {
  let response;
  const text = body && JSON.stringify(body); // sent as plain text, because browsers ask for permission first with every other kind, which would double the requests
  try { response = await fetch(SYNC_SERVER + path, body ? { method: 'POST', body: text, keepalive: new Blob([text]).size < 60000 } : {}); } catch { throw new Error('offline'); }
  let data;
  try { data = await response.json(); } catch { throw new Error('busy'); }
  if (!response.ok) throw new Error(data?.error ?? 'busy');
  return data;
}

// ---------- entries ----------
const everyEntry = (data) => [...Object.keys(data.items).map((k) => `i|${k}`), ...Object.keys(data.folders).map((k) => `f|${k}`), ...Object.keys(data.notes).map((k) => `n|${k}`), ...Object.keys(data.history).map((k) => `h|${k}`)];
/** An entry as the server knows it: [key, value, time]. Days have no time of their own. */
function localEntry(entry) {
  const [kind, key] = [entry[0], entry.slice(2)];
  if (kind === 'i') { const [amount, at] = mine.items[key] ?? [0, 1]; return [entry, amount, at]; }
  if (kind === 'h') return [entry, mine.history[key] ?? null, 0];
  if (kind === 'n') return mine.notes[key] ? [entry, ...mine.notes[key]] : null;
  const f = mine.folders[key];
  return f ? [entry, { name: f.name, made: f.made, ...(f.gone && { gone: true }) }, f.at] : null;
}
/** As many of these entries as fit in one message. */
function firstPart(entries) {
  let size = 0;
  const fits = entries.slice(0, SEND_MOST).findIndex((entry) => (size += JSON.stringify(entry).length * 3) > SEND_SIZE); // a letter is 3 bytes at most
  return entries.slice(0, fits < 0 ? SEND_MOST : Math.max(1, fits));
}
/** Puts an entry of the server into a collection. Returns true if that changed something. Checked like a backup file, because it could hold anything. */
function takeEntry(data, [entry, value, at]) {
  if (typeof entry !== 'string') return false;
  const [kind, key] = [entry[0], entry.slice(2)];
  if (kind === 'i' && VALID_KEY.test(key) && validAmount(value)) {
    const old = data.items[key]?.[0] ?? 0;
    data.items[key] = [value, validTime(at)];
    return old !== value;
  }
  if (kind === 'f' && validFolder(key, value)) {
    const old = data.folders[key];
    data.folders[key] = cleanFolder(value, at);
    return !old || old.name !== data.folders[key].name || Boolean(old.gone) !== Boolean(data.folders[key].gone);
  }
  if (kind === 'n' && validNote(key, value)) {
    const old = data.notes[key]?.[0] ?? '';
    data.notes[key] = [cleanNote(value), validTime(at)];
    return old !== data.notes[key][0];
  }
  if (kind === 'h' && value === null) return delete data.history[key];
  if (kind === 'h' && validDay(key, value)) data.history[key] = [value[0], value[1]];
  return false;
}

// ---------- syncing ----------
/** Call this after a change. */
function syncSoon() {
  if (!syncState()?.pending.length) return;
  clearTimeout(sync.timer);
  sync.timer = setTimeout(syncNow, SYNC_AFTER);
  tellPage();
}
/** Sends and receives until both sides are the same. Returns true if that worked. */
async function syncNow() {
  if (guest || !syncState()) return false;
  if (sync.busy) { sync.again = true; return false; }
  clearTimeout(sync.timer);
  Object.assign(sync, { busy: true, again: false, problem: null });
  tellPage();
  try {
    for (let round = 0; round < 100; round++) if (await syncOnce()) break;
    sync.wait = SYNC_AGAIN;
  } catch (error) {
    sync.problem = error.message;
    if (error.message === 'unknown code' && syncState()) saveSync({ ...syncState(), gone: true });
    else if (!document.hidden) { // tries again, less and less often
      sync.timer = setTimeout(syncNow, sync.wait);
      sync.wait = Math.min(sync.wait * 2, 15 * 60000);
    }
  }
  sync.busy = false;
  tellPage();
  if (sync.again && !sync.problem) return syncNow();
  return !sync.problem;
}
/** One question to the server. Returns true if nothing is left to do. */
async function syncOnce() {
  loadCollection();
  const before = syncState();
  if (!before) return true;
  if (!mine) { // the cards were lost, but the code was not: everything comes back
    mine = emptyCollection();
    sortRows();
    Object.assign(before, { since: 0, pending: [] });
    saveSync(before);
  }
  const send = firstPart(before.pending.map(localEntry).filter(Boolean));
  const now = Date.now();
  const answer = await askServer('/sync', { code: before.code, since: before.since, now, entries: send.map(([entry, value, at]) => [entry, value, at || now]) });

  // The visitor may have changed something in the meantime, here or in another tab.
  loadCollection();
  const state = syncState();
  if (!state || state.code !== before.code || !mine) return true;
  if (state.since !== before.since) return false; // another tab was faster, so this answer could be out of date
  const { gone, ...rest } = state;
  if (answer.behind) { // the server went back to an older copy, so it gets everything again
    saveSync({ ...rest, since: 0, pending: everyEntry(mine) });
    return false;
  }
  if (!Number.isSafeInteger(answer.rev) || !Array.isArray(answer.entries)) throw new Error('busy');

  const pending = new Set(state.pending);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const entry of send) if (same(entry, localEntry(entry[0]))) pending.delete(entry[0]);
  for (const entry of [...pending]) if (!localEntry(entry)) pending.delete(entry);
  const shift = answer.now - now; // how much the clocks differ
  const numbers = new Set();
  let folders = false;
  for (const entry of answer.entries) {
    const [key, , at] = entry;
    if (pending.has(key)) { // changed here too, and not sent yet: the last change wins
      if (key[0] === 'h' || localEntry(key)[2] + shift >= at) continue;
      pending.delete(key);
    }
    if (takeEntry(mine, entry)) { if (key[0] === 'f') folders = true; else numbers.add(key.slice(2).split('|')[0]); }
  }
  try {
    if (answer.entries.length) {
      savedText = JSON.stringify(mine);
      localStorage.setItem(MY_KEY, savedText); // before "since", so that nothing is skipped if the page closes here
    }
    saveSync({ ...rest, since: answer.rev, pending: [...pending], shared: answer.shared ?? null, at: Date.now() });
  } catch {
    savedText = undefined;
    loadCollection();
    throw new Error('space');
  }
  if (numbers.size || folders) {
    sortRows();
    document.dispatchEvent(new CustomEvent('collection', { detail: { saved: true, numbers: folders ? null : numbers, remote: true } }));
  }
  return !answer.more && !pending.size;
}

// ---------- starting and stopping ----------
const freshSync = (code, pending) => ({ code, since: 0, pending, shared: null, at: 0, seen: false });
/** Puts the collection online with an invite code. Cards that are already on this device go along. */
async function createOnline(invite) {
  const { code } = await askServer('/create', { invite });
  loadCollection();
  if (!mine && !startCollection()) throw new Error('space');
  saveSync(freshSync(code, everyEntry(mine)));
  recordDay();
  syncNow();
}
/** Opens a collection that is online already. It replaces the one on this device. */
async function joinOnline(code) {
  await askServer('/sync', { code, since: 1e15 }); // only to see if the code is right. Such a high number gets no cards back
  mine = emptyCollection();
  savedText = JSON.stringify(mine);
  try {
    localStorage.setItem(MY_KEY, savedText);
    saveSync({ ...freshSync(code, []), seen: true });
  } catch { throw new Error('space'); }
  sortRows();
  navigator.storage?.persist?.().catch(() => {});
  await syncNow(); // if this fails it tries again by itself, and the page says so
}
async function shareOnline(on) {
  const { shared } = await askServer('/share', { code: syncState().code, on });
  if (syncState()) saveSync({ ...syncState(), shared });
}
async function deleteOnline() {
  await askServer('/delete', { code: syncState().code });
  localStorage.removeItem(SYNC_KEY);
}
/** Takes the collection off this device. It stays online. */
function leaveDevice() {
  for (const key of [SYNC_KEY, MY_KEY]) localStorage.removeItem(key);
  savedText = undefined;
  loadCollection();
}

// ---------- somebody else's collection ----------
guest = ($('collection') && /^#\?(?:.*&)?shared=([a-z0-9]+)(?:&|$)/.exec(location.hash)?.[1]) || null;
if (guest) { mine = emptyCollection(); sortRows(); }
async function openShared() {
  const { entries } = await askServer(`/shared/${guest}`);
  for (const entry of entries) takeEntry(mine, entry);
  sortRows();
}

// ---------- when to sync ----------
const syncIfOld = () => { const s = syncState(); if (s && (s.pending.length || !s.since || Date.now() - s.at > SYNC_AGAIN)) syncNow(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncIfOld(); else if (syncState()?.pending.length) syncNow(); });
window.addEventListener('online', syncIfOld);
syncIfOld();
