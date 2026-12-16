// Refreshes data/cards.js and images/ from the Digimon Card Game wiki and Bandai's product pages.
// Run "Update Cards.bat", or: node update.mjs      No packages to install (Node 20+).
import { readFile, writeFile, mkdir, readdir, stat, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { hasStorage, storedPictures } from './storage.mjs';

const ROOT = import.meta.dirname;
const WIKI = 'https://digimoncardgame.fandom.com';
const UA = { 'User-Agent': 'dcg-set-tracker/1.0' };
const DATA_FILE = path.join(ROOT, 'data', 'cards.js');
const PARSER_VERSION = 2; // bump to re-read every card's text
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const RARITY_NAMES = { common: 'C', uncommon: 'U', rare: 'R', 'super rare': 'SR', 'ultimate rare': 'UR', 'ultra rare': 'UR', 'secret rare': 'SEC' };
const RARITY_ORDER = ['C', 'U', 'R', 'SR', 'UR', 'SEC'];

const warnings = [];
const warn = (msg) => { warnings.push(msg); console.warn('  ! ' + msg); };

// ---------- network ----------
async function get(url, options = {}) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
    try {
      const res = await fetch(url, { ...options, headers: UA, signal: AbortSignal.timeout(45000) });
      if (res.ok) return res;
      lastError = new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) { lastError = e; }
  }
  throw lastError;
}

async function wiki(params, post = false) {
  const body = new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  const res = post ? await get(`${WIKI}/api.php`, { method: 'POST', body }) : await get(`${WIKI}/api.php?${body}`);
  const json = await res.json();
  if (json.error) throw new Error(`wiki: ${json.error.info}`);
  return json;
}

/** Map of requested title -> {rev, text}; missing pages are left out. */
async function wikiPages(titles) {
  const out = new Map();
  for (const group of chunk(titles, 50)) {
    const { query } = await wiki({ action: 'query', prop: 'revisions', rvprop: 'ids|content', rvslots: 'main', titles: group.join('|') });
    for (const p of query.pages) {
      if (p.revisions) out.set(p.title, { rev: p.revisions[0].revid, text: p.revisions[0].slots.main.content });
    }
  }
  return out;
}

async function wikiImages(prefix) {
  const out = [];
  let cont = {};
  do {
    const r = await wiki({ action: 'query', list: 'allimages', aiprefix: prefix, ailimit: '500', aiprop: 'url|timestamp', ...cont });
    out.push(...r.query.allimages);
    cont = r.continue;
  } while (cont);
  return out;
}

// ---------- small helpers ----------
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
async function inParallel(items, work, limit = 6) {
  const queue = [...items];
  await Promise.all(Array.from({ length: limit }, async () => { while (queue.length) await work(queue.shift()); }));
}
const prefixOf = (code) => { const [l, n] = code.split('-'); return l + Number(n); }; // EX-14 -> EX14, AD-02 -> AD2
const earliest = (...dates) => dates.filter(Boolean).sort()[0] ?? null;

/** "January 22, 2027" -> 2027-01-22,  "July, 2027" -> 2027-07 */
function parseDate(text) {
  const m = /([A-Za-z]+)\s*(\d{1,2})?\s*,?\s*(\d{4})/.exec(text ?? '');
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 0;
  if (!month) return null;
  return [m[3], String(month).padStart(2, '0'), m[2]?.padStart(2, '0')].filter(Boolean).join('-');
}

/** Reads "|key = value" template fields. */
function fields(wikitext) {
  const out = {};
  for (const m of wikitext.matchAll(/^\|([^\s=|]+)[ \t]*=[ \t]*([\s\S]*?)(?=^\|[^\s=|]+[ \t]*=|^\}\})/gm)) out[m[1]] = m[2].trim();
  return out;
}

function parseRarities(text) {
  const out = {};
  for (const m of text.matchAll(/(super rare|ultimate rare|ultra rare|secret rare|uncommon|common|rare)\s*:\s*:?\s*(\d+)\s*types?/gi)) {
    out[RARITY_NAMES[m[1].toLowerCase()]] ??= Number(m[2]);
  }
  return Object.keys(out).length ? out : null;
}

function plainText(s, keepSmall) {
  if (!keepSmall) s = s.replace(/<small>[\s\S]*?<\/small>/g, '');
  return s
    .replace(/<nowiki>\[<\/nowiki>/g, '\x01').replace(/<nowiki>\]<\/nowiki>/g, '\x02').replace(/<\/?nowiki\s*\/?>/g, '')
    .replace(/\[\[Category:[^\]]*\]\]/g, '')
    .replace(/\s*\n\s*/g, ' ').replace(/<br\s*\/?>/gi, '\n')
    .replace(/\[\[(?:(?!\]\]|\|)[\s\S])*\|((?:(?!\]\])[\s\S])*)\]\]/g, '$1').replace(/\[\[((?:(?!\]\])[\s\S])*)\]\]/g, '$1')
    .replace(/<[^>]*>/g, '').replace(/'{2,}/g, '')
    .replace(/\x01/g, '[').replace(/\x02/g, ']')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/＜/g, '<').replace(/＞/g, '>')
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

// ---------- sets ----------
async function discoverSets(config) {
  const pages = await wikiPages(['Booster Sets', 'Starter Decks', 'Template:CardTable/setLinks']);
  const links = pages.get('Template:CardTable/setLinks')?.text ?? '';
  const titleOf = (code) => new RegExp(`^\\|${code}=\\[\\[([^\\]|]+)`, 'm').exec(links)?.[1] ?? null;
  const found = new Map();
  const lastOld = {}; // highest set number of each kind released before trackFrom
  for (const name of ['Booster Sets', 'Starter Decks']) {
    const text = pages.get(name)?.text;
    if (!text) { warn(`wiki page "${name}" not found`); continue; }
    for (const part of text.split(/^===(?!=)/m).slice(1)) {
      const date = parseDate(part.split('===')[0]);
      if (!date) continue;
      for (const [, code, kind, n] of part.matchAll(/setLinks\|((BT|EX|ST|AD|RB)-(\d+))\}\}/g)) {
        if (date >= config.trackFrom) found.set(code, earliest(found.get(code), date));
        else lastOld[kind] = Math.max(lastOld[kind] ?? 0, Number(n));
      }
    }
  }
  // The release lists sometimes leave out a set that the wiki's link table already knows about.
  for (const [, code, kind, n] of links.matchAll(/^\|((BT|EX|ST|AD|RB)-(\d{1,2}))=\[\[/gm)) {
    if (kind in lastOld && Number(n) > lastOld[kind] && !found.has(code)) found.set(code, null);
  }
  for (const [code, o] of Object.entries(config.sets)) {
    if (o.hide) found.delete(code); else if (!found.has(code)) found.set(code, null);
  }
  return [...found].map(([code, date]) => ({ code, date, title: titleOf(code) }));
}

async function officialInfo(url) {
  let html;
  try { html = await (await get(url)).text(); } catch { return null; } // page not published yet
  const spec = {};
  for (const m of html.matchAll(/<dt[^>]*>([^<]*)<\/dt>([\s\S]*?)<\/dl>/g)) spec[m[1].trim().toLowerCase()] ??= m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const date = parseDate(spec['release date']);
  const preRelease = parseDate(spec['pre-release date']);
  if (!date && !preRelease && !spec.msrp) return null; // an empty placeholder page
  return { date, preRelease, msrp: spec.msrp || null, rarities: parseRarities(spec.rarity ?? ''), types: Number(/\d+/.exec(spec['card types'] ?? '')?.[0]) || null };
}

function parseCardRows(text) {
  const rows = new Map();
  for (const m of text.matchAll(/^\|([A-Z]{1,3}\d{0,2}-\d{2,3}),(.*)$/gm)) {
    const f = m[2].split(',').map((s) => s.trim());
    if (f.length < 6 || rows.has(m[1])) continue;
    const [level, colour, type, rarity, image] = f.slice(-5);
    const name = f.slice(0, -5).join(', ');
    rows.set(m[1], { name, level, colors: colour ? colour.split('/') : [], type, rarity, egg: /Digi-Egg/i.test(image + type) });
  }
  return rows;
}

async function buildSet({ code, date, title }, config, old) {
  const override = config.sets[code] ?? {};
  const prefix = prefixOf(code);
  const page = title ? (await wikiPages([title])).get(title) : null;
  if (title && !page && old?.cards.length) throw new Error('its wiki page disappeared');
  const info = page ? fields(page.text) : {};
  const officialUrl = /https:\/\/world\.digimoncard\.com\/[^\s\]]+/.exec(info.official_link ?? '')?.[0] ?? null;
  const official = officialUrl ? await officialInfo(officialUrl) : null;
  const wikiDate = parseDate(info.release_date) ?? date;

  // The wiki lists placeholder rows for every expected card, but sometimes skips one, so fill 1..total ourselves.
  const rows = page ? parseCardRows(page.text) : new Map();
  const isBooster = !code.startsWith('ST');
  // Bandai's page wins, and the wiki fills any rarity it leaves out or misspells (EX-13 says "Ultimate Rate").
  const counts = { ...(page && parseRarities(page.text)), ...official?.rarities };
  const rarities = Object.keys(counts).length ? Object.fromEntries(RARITY_ORDER.filter((r) => counts[r]).map((r) => [r, counts[r]])) : null;
  const raritySum = isBooster && rarities ? Object.values(rarities).reduce((a, b) => a + b, 0) : 0;
  const numbers = [...rows.keys()].filter((n) => n.startsWith(prefix + '-'));
  const highest = Math.max(0, ...numbers.map((n) => Number(n.split('-')[1])));
  const total = override.total ?? (raritySum || highest);
  const width = numbers[0]?.split('-')[1].length ?? (isBooster ? 3 : 2);
  const slots = Array.from({ length: total }, (_, i) => `${prefix}-${String(i + 1).padStart(width, '0')}`);

  const files = groupImages(await wikiImages(prefix + '-'));
  const pages = slots.length ? await wikiPages(slots) : new Map();
  const oldCards = new Map((old?.cards ?? []).map((c) => [c.n, c]));
  const cards = [];
  const needText = [];
  for (const n of new Set([...slots, ...files.keys()])) {
    const row = rows.get(n);
    const p = pages.get(n);
    const f = p ? fields(p.text) : {};
    const art = files.get(n);
    const name = [f.name || row?.name?.split('/')[0], f.name2].filter(Boolean).join(' / ');
    const before = oldCards.get(n);
    const card = { n, ...(row?.egg && { egg: true }) };
    if (name || art?.main) {
      Object.assign(card, {
        name: name || n,
        jp: f.jpname || null,
        type: f.cardtype || row?.type || null,
        colors: [f.colour, f.colour2, f.colour3].filter(Boolean),
        rarity: (row?.rarity || f.rarity)?.toUpperCase() || null,
        level: (/^\d+$/.test(row?.level) ? row.level : f.level) || null, // the set list is right more often
        cost: f.playcost || null,
        dp: f.dp || null,
        attribute: f.attribute || null,
        traits: Object.keys(f).filter((k) => /^type\d*$/.test(k)).map((k) => f[k]).filter(Boolean),
        artist: /^([^,]+),/.exec(f.sets ?? '')?.[1].replace(/^(to be completed|-)$/i, '').trim() || null,
        revealed: earliest(before?.revealed, art?.first) ?? new Date().toISOString(),
        rev: p?.rev ?? null, pv: PARSER_VERSION,
      });
      if (!card.colors.length && row) card.colors = row.colors;
      if (f.evocost) card.evo = f.evocost;
      card.text = []; // set here so the saved field order never changes between runs
      if (before?.text && before.rev === card.rev && before.pv === PARSER_VERSION) card.text = before.text;
      else if (p) needText.push([card, f]);
      card.art = art ? [art.main, ...art.alts].filter(Boolean) : [];
    }
    cards.push(card);
  }
  await addCardText(needText);
  await inParallel(cards.filter((c) => c.art), async (card) => { card.art = await saveImages(card, oldCards.get(card.n)); });

  const packFile = (await wikiImages(code + '-')).find((i) => /^[A-Z]+-\d+-(Booster_Pack-)?EN\.(png|jpg)$/i.test(i.name));
  const pack = packFile ? (await download(packFile, `pack-${code}`, 320, old?.pack)) : old?.pack ?? null;

  return {
    code, kind: code.split('-')[0],
    name: override.name ?? cleanSetName(info.set_name ?? title?.split(':')[1]),
    date: official?.date ?? override.date ?? wikiDate,
    dateFrom: official?.date ? 'official' : override.date ? (override.dateFrom ?? 'manual') : 'wiki',
    preRelease: official?.preRelease ?? override.preRelease ?? null,
    msrp: official?.msrp ?? null,
    types: official?.types ?? null,
    block: info.block || null,
    rarities: isBooster ? rarities : null,
    total: total && Math.max(total, cards.length), totalSure: Boolean(override.total || raritySum),
    wiki: page ? `${WIKI}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` : null,
    official: official ? officialUrl : null,
    pack, cards: cards.sort((a, b) => a.n.localeCompare(b.n, 'en', { numeric: true })),
  };
}

function cleanSetName(raw) {
  const name = (raw ?? '').replace(/\[.*?\]/g, '').replace(/^\s*(extra booster|advanced booster|advanced deck set|starter deck|booster)\b/i, '').replace(/\s+/g, ' ').trim();
  if (!name) return 'Title to be announced';
  if (name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|\s)(\S)/g, (_, s, c) => s + c.toUpperCase()).replace(/\b(Of|The|And|For)\b/g, (w, _, i) => (i ? w.toLowerCase() : w));
}

/** Picks the best picture per card and per alternate art: English first, then English sample, then Japanese. */
function groupImages(images) {
  const out = new Map();
  for (const i of images) {
    const m = /^([A-Z]{1,3}\d{0,2}-\d{2,3})(_P\d+)?(-Sample)?(-J)?\.(png|jpe?g|webp)$/i.exec(i.name);
    if (!m) continue;
    const entry = out.get(m[1]) ?? { best: {}, first: null };
    out.set(m[1], entry);
    const slot = m[2] ?? '';
    const score = (m[3] ? 1 : 0) + (m[4] ? 2 : 0);
    if (!entry.best[slot] || score < entry.best[slot].score) entry.best[slot] = { ...i, score };
    entry.first = earliest(entry.first, i.timestamp);
  }
  for (const e of out.values()) {
    e.main = e.best[''] ?? null;
    e.alts = Object.keys(e.best).filter(Boolean).sort().map((k) => e.best[k]);
  }
  return out;
}

const TEXT_FIELDS = { evocon: 'Digivolve', digixros: 'DigiXros', assembly: 'Assembly', applink: 'Link', rule: 'Rule', effect: 'Effect', inheriteff: 'Inherited effect', artsdigivolve: 'Arts Digivolve' };
async function addCardText(items) {
  for (const group of chunk(items, 10)) {
    let source = '';
    for (const [card, f] of group) {
      card.text = [];
      for (const key of Object.keys(TEXT_FIELDS)) if (f[key]) source += `\n@@${card.n}|${key}@@\n${f[key]}`;
    }
    if (!source) continue;
    const { expandtemplates } = await wiki({ action: 'expandtemplates', prop: 'wikitext', text: source }, true);
    const parts = expandtemplates.wikitext.split(/@@([A-Z0-9-]+)\|(\w+)@@/);
    for (let i = 1; i < parts.length; i += 3) {
      const [card] = group.find(([c]) => c.n === parts[i]);
      let label = TEXT_FIELDS[parts[i + 1]];
      if (parts[i + 1] === 'inheriteff') label = card.type === 'Dual' ? 'Option side' : card.type === 'Option' || card.type === 'Tamer' ? 'Security effect' : label;
      const text = plainText(parts[i + 2], parts[i + 1] === 'rule');
      if (text && text !== `[${label}]`) card.text.push([label, text.replace(/^\[Digivolve\] /gm, '')]);
    }
  }
}

// ---------- images ----------
let downloads = 0;
let stored; // what is already in online storage, looked up once and only when a picture is not in this folder
const VERSIONS_FILE = path.join(ROOT, 'images', 'versions.json'); // which version of each picture this folder has
let versions = {};
async function download(file, base, width, before) {
  const version = file.timestamp.replace(/\D/g, '');
  const source = `${file.name}@${version}`;
  try {
    if (before?.source === source) {
      // The card list can be newer than this folder, so an existing picture may still be the old art.
      if (existsSync(path.join(ROOT, before.file)) && (versions[before.file] ??= source) === source) return before;
      if (hasStorage && (await (stored ??= storedPictures())).has(before.file)) return before;
    }
    const url = new URL(file.url);
    url.pathname += `/scale-to-width-down/${width}`;
    const res = await get(url);
    const ext = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }[res.headers.get('content-type')?.split(';')[0]];
    if (!ext) throw new Error('not an image');
    const rel = `images/${base}.${ext}`;
    await writeFile(path.join(ROOT, rel), Buffer.from(await res.arrayBuffer()));
    versions[rel] = source;
    downloads++;
    return { file: rel, v: version, source };
  } catch (e) {
    warn(`could not get ${file.name}: ${e.message}`);
    return before ?? null;
  }
}

async function saveImages(card, before) {
  const out = [];
  for (const file of card.art) {
    const key = file.name.replace(/(-Sample)?(-J)?\.\w+$/i, '');
    const img = await download(file, key, 430, before?.art?.find((a) => a.key === key)); // compress.py shrinks it afterwards
    if (img) out.push({ key, file: img.file, v: img.v, source: img.source });
  }
  return out;
}

/** Pictures dropped into manual/ fill any card the wiki has no picture for yet. */
async function applyManual(sets, had) {
  const dir = path.join(ROOT, 'manual');
  for (const file of existsSync(dir) ? await readdir(dir) : []) {
    const m = /^([A-Z]{1,3}\d{0,2}-\d{2,3})(?:[\s_-]+(.*?))?\.(png|jpe?g|webp)$/i.exec(file);
    if (!m) { if (!/\.txt$/i.test(file)) warn(`manual/${file}: the name must start with a card number, like "BT28-045 Beelzemon.png"`); continue; }
    const n = m[1].toUpperCase();
    const set = sets.find((s) => prefixOf(s.code) === n.split('-')[0]);
    if (!set) { warn(`manual/${file}: no tracked set for ${n}`); continue; }
    let card = set.cards.find((c) => c.n === n);
    if (!card) set.cards.push(card = { n });
    if (card.art?.length) continue;
    const { mtime, size } = await stat(path.join(dir, file));
    const img = { file: `manual/${encodeURIComponent(file)}`, v: String(size) };
    card.manual = true;
    card.name ??= m[2]?.trim() || n;
    card.colors ??= [];
    card.traits ??= [];
    card.revealed ??= had.get(n)?.revealed ?? mtime.toISOString();
    card.art = [{ key: n, ...img }];
  }
}

// ---------- main ----------
async function main() {
  const config = JSON.parse(await readFile(path.join(ROOT, 'sets.json'), 'utf8'));
  await mkdir(path.join(ROOT, 'images'), { recursive: true });
  await mkdir(path.join(ROOT, 'data'), { recursive: true });
  try { versions = JSON.parse(await readFile(VERSIONS_FILE, 'utf8')); } catch { /* no list yet, or a damaged one: start a new list */ }
  let previous = null;
  if (existsSync(DATA_FILE)) previous = JSON.parse((await readFile(DATA_FILE, 'utf8')).replace(/^[^{]*/, '').replace(/;\s*$/, ''));
  const savedJson = JSON.stringify(previous?.sets); // taken now because the old sets are edited below
  const oldSets = new Map((previous?.sets ?? []).map((s) => [s.code, s]));
  const had = new Map([...oldSets.values()].flatMap((s) => s.cards.filter((c) => c.name).map((c) => [c.n, c])));

  // Manual pictures are re-applied every run, so forget the ones stored last time.
  for (const s of oldSets.values()) s.cards = s.cards.map((c) => (c.manual ? (c.rev ? { ...c, art: [], manual: undefined } : { n: c.n, egg: c.egg }) : c));

  let reachedWiki = true;
  let found = [];
  console.log('Looking for sets...');
  try { found = await discoverSets(config); } catch (e) { reachedWiki = false; warn(`could not reach the wiki (${e.message}); keeping the cards you already have`); }

  const sets = [];
  await inParallel(found, async (s) => {
    const old = oldSets.get(s.code);
    oldSets.delete(s.code);
    try {
      const set = await buildSet(s, config, old);
      sets.push(set);
      console.log(`  ${set.code.padEnd(6)} ${String(set.cards.filter((c) => c.name).length).padStart(3)} / ${set.total || '?'}  ${set.name}`);
    } catch (e) {
      warn(`${s.code} was not updated: ${e.message}`);
      if (old) sets.push(old);
    }
  }, 4);
  // A set the wiki no longer lists is kept only if it has cards, so a mistaken entry goes away by itself.
  for (const old of oldSets.values()) if (!config.sets[old.code]?.hide && (!reachedWiki || old.cards.some((c) => c.name))) sets.push(old);
  await applyManual(sets, had);
  if (!sets.length) throw new Error('nothing to save');
  for (const s of sets) s.cards.sort((a, b) => a.n.localeCompare(b.n, 'en', { numeric: true }));
  sets.sort((a, b) => (a.date ?? '9999').padEnd(10, '-99').localeCompare((b.date ?? '9999').padEnd(10, '-99')) || a.code.localeCompare(b.code));

  const json = JSON.stringify(sets);
  const changed = json !== savedJson;
  const now = new Date().toISOString();
  if (changed) {
    await writeFile(DATA_FILE + '.tmp', `window.DCG_DATA = ${JSON.stringify({ changed: now, sets }, null, 1)};\n`);
    await rename(DATA_FILE + '.tmp', DATA_FILE);
  }
  await writeFile(VERSIONS_FILE + '.tmp', JSON.stringify(versions, null, 1));
  await rename(VERSIONS_FILE + '.tmp', VERSIONS_FILE);
  if (reachedWiki) await writeFile(path.join(ROOT, 'data', 'checked.js'), `window.DCG_CHECKED = "${now}";\n`);

  const fresh = sets.flatMap((s) => s.cards).filter((c) => c.name && !had.has(c.n));
  console.log(`\n${fresh.length} new card(s), ${downloads} picture(s) downloaded.`);
  for (const c of fresh.slice(0, 40)) console.log(`  + ${c.n}  ${c.name}`);
  if (warnings.length) console.log(`\n${warnings.length} warning(s), see above.`);
  if (!reachedWiki) process.exitCode = 1;
}

main().catch((e) => { console.error(`\nUpdate failed, nothing was changed: ${e.message}`); process.exitCode = 1; });
