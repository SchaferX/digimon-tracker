// Keeps the visitors' collections in step between their devices. Runs on Cloudflare with a D1 database, both on the free plan. Never uses R2.
// It needs two settings in Cloudflare: the database, connected as DB, and the secret INVITE_CODE. The tables are created by themselves.
//
// A collection is a list of small entries, each with the time it was changed:
//   i|BT7-002|r|main  an amount        f|abc123  a folder (what it can have is in folders.js)        h|2026-12-31  [market value, number of cards] on that day
//   n|BT7-002|r|main  a note about these copies        n|abc123  a note about a folder. Notes are private, so view() never sends them
// A device sends only the entries it changed, and gets back only what changed since its last visit ("since", counted by "rev").
// If two devices changed the same entry, the last change wins.
// Private codes are not saved, only a fingerprint (SHA-256) of each. So nobody can look them up here, and a lost code cannot be found again.
const VERSION = 2; // shown by status(), to see if Cloudflare has the newest copy. 2 = folders with a type, color, place and more
const MOST_ENTRIES = 20000; // in one collection
const PER_REQUEST = 500; // entries a device may send at once
const PER_ANSWER = 2000; // more than PER_REQUEST, because entries that were saved together are never split
const MOST_COLLECTIONS = 200;
const MOST_WRONG = 40; // wrong invite codes per hour, from everybody together
const LONGEST_BODY = 200000;
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'; // without the ones that look alike

const TABLES = [
  'CREATE TABLE IF NOT EXISTS collections (id INTEGER PRIMARY KEY AUTOINCREMENT, secret TEXT NOT NULL UNIQUE, shared TEXT UNIQUE, rev INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, made INTEGER NOT NULL, used INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS entries (owner INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (owner, key)) WITHOUT ROWID',
  'CREATE INDEX IF NOT EXISTS entries_rev ON entries (owner, rev)',
  'CREATE TABLE IF NOT EXISTS tries (hour INTEGER PRIMARY KEY, wrong INTEGER NOT NULL)',
];

export default {
  async fetch(request, env) {
    try {
      return await answer(request.clone(), env);
    } catch (error) {
      if (!/no such table/i.test(String(error?.message))) return failed(error);
      try { // the very first visit
        await env.DB.batch(TABLES.map((sql) => env.DB.prepare(sql)));
        return await answer(request, env);
      } catch (again) { return failed(again); }
    }
  },
};

const HEADERS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' };
const reply = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { ...HEADERS, 'Content-Type': 'application/json', ...headers } });
const no = (error, status) => reply({ error }, status);
function failed(error) {
  console.error(error); // only the owner can see this, in Cloudflare
  return no('busy', 503); // also when a daily limit of the free plan is reached
}

async function answer(request, env) {
  const { pathname } = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...HEADERS, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
  if (request.method === 'GET') {
    if (pathname === '/') return status(env);
    const [, shared] = /^\/shared\/([a-z0-9]{16})$/.exec(pathname) ?? [];
    return shared ? view(env, shared) : no('not found', 404);
  }
  if (request.method !== 'POST') return no('not allowed', 405);
  const action = { '/create': create, '/sync': sync, '/share': share, '/delete': remove }[pathname];
  if (!action) return no('not found', 404);
  const text = Number(request.headers.get('Content-Length') ?? 0) > LONGEST_BODY ? null : await request.text();
  if (text === null || text.length > LONGEST_BODY) return no('too large', 413);
  let body;
  try { body = JSON.parse(text); } catch { /* handled below */ }
  if (typeof body !== 'object' || !body || Array.isArray(body)) return no('bad request', 400);
  if (action === create) return create(env, body);

  const code = String(body.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const found = code.length === 20 && await env.DB.prepare('SELECT id, rev, size, shared FROM collections WHERE secret = ?').bind(await fingerprint(code)).first();
  return found ? action(env, body, found) : no('unknown code', 401);
}

async function status(env) {
  const { amount } = env.DB ? await env.DB.prepare('SELECT COUNT(*) AS amount FROM collections').first() : {};
  return new Response(`Collection server is running, version ${VERSION}. Database connected: ${env.DB ? 'yes' : 'no'}. Invite code set: ${inviteOf(env) ? 'yes' : 'no, or shorter than 8 characters'}.${env.DB ? ` Collections: ${amount}.` : ''}`, { headers: HEADERS });
}

const fingerprint = async (text) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, '0')).join('');
function randomCode(length) {
  let code = '';
  while (code.length < length) for (const byte of crypto.getRandomValues(new Uint8Array(length))) if (byte < 240 && code.length < length) code += LETTERS[byte % 30]; // 240 is a multiple of 30, so every letter is equally likely
  return code;
}

// ---------- starting ----------
const plainInvite = (text) => String(text ?? '').trim().toLowerCase();
const inviteOf = (env) => { const code = plainInvite(env.INVITE_CODE); return code.length >= 8 ? code : null; };
async function create(env, { invite }) {
  const right = inviteOf(env);
  if (!right) return no('closed', 503);
  const hour = Math.floor(Date.now() / 36e5);
  const tries = await env.DB.prepare('SELECT wrong FROM tries WHERE hour = ?').bind(hour).first();
  if (tries?.wrong >= MOST_WRONG) return no('too many tries', 429);
  if (await fingerprint(plainInvite(invite)) !== await fingerprint(right)) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM tries WHERE hour < ?').bind(hour),
      env.DB.prepare('INSERT INTO tries (hour, wrong) VALUES (?, 1) ON CONFLICT (hour) DO UPDATE SET wrong = wrong + 1').bind(hour),
    ]);
    return no('wrong invite code', 403);
  }
  const code = randomCode(20);
  const now = Date.now();
  const { meta } = await env.DB.prepare('INSERT INTO collections (secret, made, used) SELECT ?1, ?2, ?2 WHERE (SELECT COUNT(*) FROM collections) < ?3').bind(await fingerprint(code), now, MOST_COLLECTIONS).run();
  return meta.changes ? reply({ code: code.match(/.{4}/g).join('-') }) : no('no room', 507);
}

// ---------- syncing ----------
const whole = (n, most) => Number.isSafeInteger(n) && n >= 0 && n <= most;
/** A folder, without anything that is not known. What is not valid is left out, and the rest is kept. */
function cleanFolder(v) {
  if (typeof v?.name !== 'string' || !v.name.trim() || v.name.length > 40 || !whole(v.made, 1e14)) return undefined;
  return {
    name: v.name, made: v.made,
    ...(['deck', 'binder', 'box'].includes(v.kind) && { kind: v.kind }), ...(['Red', 'Blue', 'Yellow', 'Green', 'Black', 'Purple', 'White'].includes(v.color) && { color: v.color }),
    ...(Number.isFinite(v.place) && v.place > 0 && v.place <= 1e14 && { place: v.place }), ...(v.trade === true && { trade: true }),
    ...(typeof v.cover === 'string' && /^[A-Z]{1,4}\d{0,2}-\d{2,3}\|(r|\d{1,9}f?)$/.test(v.cover) && { cover: v.cover }), ...(v.gone === true && { gone: true }),
  };
}
const CHECKS = { // the same rules as in mycards.js
  i: [/^i\|[A-Z]{1,4}\d{0,2}-\d{2,3}\|(r|\d{1,9}f?)\|[a-z0-9]{1,12}$/, (v) => (whole(v, 999) ? v : undefined)],
  f: [/^f\|(?!main$|wish$)[a-z0-9]{1,12}$/, cleanFolder],
  n: [/^n\|(?:[A-Z]{1,4}\d{0,2}-\d{2,3}\|(?:r|\d{1,9}f?)\|[a-z0-9]{1,12}|(?!main$|wish$)[a-z0-9]{1,12})$/, (v) => (typeof v === 'string' && v.length <= 1000 ? v : undefined)],
  h: [/^h\|\d{4}-\d\d-\d\d$/, (v) => (v === null ? null : Array.isArray(v) && Number.isFinite(v[0]) && v[0] >= 0 && v[0] < 1e9 && whole(v[1], 1e8) ? [v[0], v[1]] : undefined)],
};
async function sync(env, body, { id, rev, size, shared }) {
  const now = Date.now();
  const since = whole(body.since, 1e15) ? body.since : 0;
  if (since > rev) return reply({ behind: true, now }); // an older copy of the database was put back, so the device sends everything again
  if (body.entries !== undefined && (!Array.isArray(body.entries) || body.entries.length > PER_REQUEST)) return no('bad request', 400);

  // The clock of a device can be wrong, so its times are corrected by how much its clock differs from this one.
  const shift = whole(body.now, 1e14) ? now - body.now : 0;
  const entries = new Map();
  let refused = 0;
  for (const entry of body.entries ?? []) {
    const [key, value, at] = Array.isArray(entry) ? entry : [];
    const [valid, clean] = (typeof key === 'string' && CHECKS[key[0]]) || [];
    const kept = valid?.test(key) ? clean(value) : undefined;
    if (kept === undefined) refused++;
    else entries.set(key, [key, JSON.stringify(kept), Math.max(1, Math.min(now, whole(at, 1e14) ? at + shift : 1))]);
  }

  const changed = env.DB.prepare('SELECT key, value, at, rev FROM entries WHERE owner = ? AND rev > ? ORDER BY rev LIMIT ?').bind(id, since, PER_ANSWER + 1);
  let rows = [];
  if (entries.size) {
    if (size + entries.size > MOST_ENTRIES) return no('full', 507);
    const list = JSON.stringify([...entries.values()]);
    const results = await env.DB.batch([ // all or nothing
      env.DB.prepare("UPDATE collections SET rev = rev + 1, used = ?3, size = size + (SELECT COUNT(*) FROM json_each(?1) AS sent WHERE NOT EXISTS (SELECT 1 FROM entries WHERE owner = ?2 AND key = json_extract(sent.value, '$[0]'))) WHERE id = ?2").bind(list, id, now),
      // A device that has already seen the saved entry changed it afterwards, whatever the clocks say. Otherwise the last change wins.
      env.DB.prepare(`INSERT INTO entries (owner, key, value, at, rev)
        SELECT ?2, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), (SELECT rev FROM collections WHERE id = ?2) FROM json_each(?1) WHERE true
        ON CONFLICT (owner, key) DO UPDATE SET value = excluded.value, at = excluded.at, rev = excluded.rev WHERE entries.rev <= ?3 OR excluded.at >= entries.at`).bind(list, id, since),
      env.DB.prepare('SELECT rev FROM collections WHERE id = ?').bind(id),
      changed,
    ]);
    rev = results[2].results[0].rev;
    rows = results[3].results;
  } else if (since < rev) rows = (await changed.all()).results;

  const more = rows.length > PER_ANSWER;
  if (more) { const cut = rows.at(-1).rev; rows = rows.filter((row) => row.rev < cut); }
  return reply({ rev: more ? rows.at(-1).rev : Math.max(rev, rows.at(-1)?.rev ?? 0), more, entries: rows.map(({ key, value, at }) => [key, JSON.parse(value), at]), now, shared, ...(refused && { refused }) });
}

// ---------- links to look at a collection ----------
async function share(env, { on }, { id, shared }) {
  if (on && shared) return reply({ shared });
  const link = on ? randomCode(16).toLowerCase() : null;
  await env.DB.prepare('UPDATE collections SET shared = ? WHERE id = ?').bind(link, id).run();
  return reply({ shared: link });
}
/** The cards and folders, without the notes and the value of earlier days. Nothing in here can be used to change the collection. */
async function view(env, shared) {
  const found = await env.DB.prepare('SELECT id FROM collections WHERE shared = ?').bind(shared).first();
  if (!found) return no('not found', 404);
  const { results } = await env.DB.prepare("SELECT key, value, at FROM entries WHERE owner = ?1 AND ((key >= 'f|' AND key < 'f}') OR (key >= 'i|' AND key < 'i}' AND value <> '0'))").bind(found.id).all();
  return reply({ entries: results.map(({ key, value, at }) => [key, JSON.parse(value), at]) }, 200, { 'Cache-Control': 'private, max-age=60' });
}

// ---------- deleting ----------
async function remove(env, body, { id }) {
  await env.DB.batch([env.DB.prepare('DELETE FROM entries WHERE owner = ?').bind(id), env.DB.prepare('DELETE FROM collections WHERE id = ?').bind(id)]);
  return reply({ deleted: true });
}
