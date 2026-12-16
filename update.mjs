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

async function wikiImages(prefix, from = '') {
  const out = [];
  let cont = {};
  do {
    const r = await wiki({ action: 'query', list: 'allimages', aiprefix: prefix, ...(from && { aifrom: from }), ailimit: '500', aiprop: 'url|timestamp', ...cont });
    out.push(...r.query.allimages);
    cont = r.continue;
  } while (cont);
  return out;
}

/** Looks up pictures by exact name, in the same form as wikiImages(). Missing ones are left out. */
async function wikiFiles(names) {
  const out = [];
  for (const group of chunk(names, 50)) {
    const { query } = await wiki({ action: 'query', prop: 'imageinfo', iiprop: 'url|timestamp', titles: group.map((n) => `File:${n}`).join('|') });
    for (const p of query.pages) if (p.imageinfo) out.push({ name: p.title.replace(/^File:/, '').replace(/ /g, '_'), ...p.imageinfo[0] });
  }
  return out;
}

// ---------- small helpers ----------
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
async function inParallel(items, work, limit = 6) {
  const queue = [...items];
  await Promise.all(Array.from({ length: limit }, async () => { while (queue.length) await work(queue.shift()); }));
}
const prefixOf = (code) => { const [l, n] = code.split('-'); return l + Number(n); }; // EX-14 -> EX14, AD-02 -> AD2. Not for LM packs or promos
const numberOf = (n) => Number(n.split('-')[1]);
const idOf = (set, c) => (c.reprint ? `${set.code}/${c.n}` : c.n); // the same number can be in an LM pack and in the promo list
const inOrder = (a, b) => Boolean(a.reprint) - Boolean(b.reprint) || a.n.localeCompare(b.n, 'en', { numeric: true }); // an LM pack's new cards come first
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
  for (const m of wikitext.matchAll(/^\|[ \t]*([^\s=|]+)[ \t]*=[ \t]*([\s\S]*?)(?=^\|[ \t]*[^\s=|]+[ \t]*=|^\}\})/gm)) out[m[1]] = m[2].trim();
  return out;
}

/** A card page's "sets" field: one "artist,CODE,rarity,finish,regions" line for each product the card is in. */
const printings = (f) => (f.sets ?? '').split('\n').map((line) => line.split(',').map((s) => s.trim())).filter((p) => p.length >= 5)
  .map((p) => ({ artist: p[0], code: p[1], english: /^en/i.test(p.at(-1)) }));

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
  const titles = new Map();
  for (const [, code, title] of links.matchAll(/^\|([^=\n]+)=\[\[([^\]|\n]+)/gm)) if (!titles.has(code)) titles.set(code, title);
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
  // LM packs are only in the link table, so their dates come from their own pages. LM-09 is a pack, LM-069 is a card.
  const packs = [...titles.keys()].filter((code) => /^LM-\d{1,2}$/.test(code)).sort((a, b) => numberOf(a) - numberOf(b));
  const packPages = await wikiPages(packs.map((code) => titles.get(code)));
  const packDates = packs.map((code) => [code, parseDate(fields(packPages.get(titles.get(code))?.text ?? '').release_date)]);
  const lastOldPack = Math.max(0, ...packDates.filter(([, date]) => date && date < config.trackFrom).map(([code]) => numberOf(code)));
  for (const [code, date] of packDates) if (date ? date >= config.trackFrom : numberOf(code) > lastOldPack) found.set(code, date);
  if (config.promoFrom) found.set('PROMO', null);
  for (const [code, o] of Object.entries(config.sets)) {
    if (o.hide) found.delete(code); else if (!found.has(code)) found.set(code, null);
  }
  return [...found].map(([code, date]) => ({ code, date, title: titles.get(code) ?? null, titles }));
}

async function officialInfo(url) {
  let html;
  try { html = await (await get(url)).text(); } catch { return null; } // page not published yet
  const spec = {};
  const clean = (s) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  for (const m of html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>([\s\S]*?)<\/dl>/g)) spec[clean(m[1]).toLowerCase()] ??= clean(m[2]);
  // LM pages say "Release date (For Other regions)", next to a shipping date for the United States.
  const date = parseDate(spec['release date'] ?? spec['release date (for other regions)']);
  const preRelease = parseDate(spec['pre-release date']);
  const perBox = /MSRP:\s*(.+)/i.exec(spec['1 box'] ?? '')?.[1];
  const msrp = spec.msrp || (perBox ? `${perBox} per box` : null);
  if (!date && !preRelease && !msrp) return null; // an empty placeholder page
  return { date, preRelease, msrp, rarities: parseRarities(spec.rarity ?? ''), types: Number(/\d+/.exec(spec['card types'] ?? '')?.[0]) || null };
}

function parseCardRows(text) {
  const rows = new Map();
  for (const m of text.matchAll(/^\|([A-Z]{1,3}\d{0,2}-\d{2,3}),(.*)$/gm)) {
    const f = m[2].split(',').map((s) => s.trim());
    if (f.length < 6 || rows.has(m[1])) continue;
    const [level, colour, type, rarity, image] = f.slice(-5);
    const name = f.slice(0, -5).join(', ');
    rows.set(m[1], { name, level, colors: colour ? colour.split('/') : [], type, rarity, image, egg: /Digi-Egg/i.test(image + type) });
  }
  return rows;
}

async function buildSet({ code, date, title }, config, old) {
  const override = config.sets[code] ?? {};
  const isPack = code.startsWith('LM-');
  const prefix = isPack ? null : prefixOf(code);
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
  const sure = override.total ?? ((isPack ? official?.types : raritySum) || 0);
  const total = sure || (isPack ? rows.size : highest);
  const width = numbers[0]?.split('-')[1].length ?? (isBooster ? 3 : 2);
  // An LM pack holds cards from many sets, so its slots are the rows of its list.
  const slots = isPack ? [...rows.keys()] : Array.from({ length: total }, (_, i) => `${prefix}-${String(i + 1).padStart(width, '0')}`);
  if (isPack && !slots.length && old?.cards.length) throw new Error('its card list disappeared');

  const files = isPack ? await packImages(code, rows) : groupImages(await wikiImages(prefix + '-'));
  const cards = await buildCards(isPack ? slots : [...new Set([...slots, ...files.keys()])], { rows, files, old, pack: isPack ? code : null });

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
    block: isPack ? null : info.block || null, // reprints keep their own block
    rarities: isBooster ? rarities : null,
    total: total && Math.max(total, cards.length), totalSure: Boolean(sure),
    wiki: page ? `${WIKI}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` : null,
    official: official ? officialUrl : null,
    pack, cards: cards.sort(inOrder),
  };
}

/** The picture each card has in this LM pack. New cards also get their other arts. */
async function packImages(code, rows) {
  const all = groupImages(await wikiImages('LM-'));
  const out = new Map();
  const names = [];
  for (const [n, row] of rows) {
    const key = (row.image ?? '').replace(/ /g, '_').replace(/(-Sample)?(-J)?\.\w+#?$/i, '');
    if (n.startsWith('LM-') && (!key || key === n)) { if (all.has(n)) out.set(n, all.get(n)); continue; }
    row.reprint = true; // an older LM card can come back with new art too
    if (key !== n && !key.startsWith(n + '_')) { warn(`${code}: the wiki lists the picture "${row.image}" for ${n}, so it was left out`); continue; }
    for (const kind of ['', '-Sample', '-J', '-Sample-J']) for (const ext of ['png', 'jpg']) names.push(`${key}${kind}.${ext}`);
  }
  for (const [n, art] of groupImages(await wikiFiles(names))) out.set(n, art);
  return out;
}

/** One running list of promo cards, from "promoFrom" in sets.json to the highest revealed number. */
async function buildPromos({ titles }, config, old) {
  const first = config.promoFrom;
  if (!/^P-\d{3}$/.test(first)) throw new Error('"promoFrom" in sets.json must look like "P-245"');
  const files = groupImages(await wikiImages('P-', first));
  const { query } = await wiki({ action: 'query', list: 'allpages', apprefix: 'P-', apfrom: first, aplimit: '500' });
  const known = [...files.keys(), ...query.allpages.map((p) => p.title)].filter((n) => /^P-\d{3}$/.test(n)).map(numberOf);
  const slots = [];
  for (let i = numberOf(first); i <= Math.max(...known); i++) slots.push(`P-${String(i).padStart(3, '0')}`);
  const cards = await buildCards(slots, { rows: new Map(), files, old, titles });
  if (!cards.some((c) => c.name) && old?.cards.some((c) => c.name)) throw new Error('its cards disappeared');
  return {
    code: 'PROMO', kind: 'PROMO', name: config.sets.PROMO?.name ?? 'Promo cards',
    date: null, dateFrom: null, preRelease: null, msrp: null, types: null, block: null, rarities: null, total: null, totalSure: false,
    wiki: `${WIKI}/wiki/Promo_Cards`, official: null, pack: null, cards,
  };
}

/** Fills gaps in the promo list with empty slots, and drops empty ones after the last revealed card (wiki placeholder pages). */
function tidyPromos(set, config) {
  const cards = new Map(set.cards.map((c) => [c.n, c]));
  const last = Math.max(0, ...set.cards.filter((c) => c.name).map((c) => numberOf(c.n)));
  set.cards = [];
  for (let i = numberOf(config.promoFrom ?? set.cards[0]?.n ?? 'P-1'); i <= last; i++) {
    const n = `P-${String(i).padStart(3, '0')}`;
    set.cards.push(cards.get(n) ?? { n });
  }
}

/** Where promo cards come from: the first English product on each card's page, with its dates as the wiki writes them. */
async function promoSources(pages, titles) {
  const codes = new Map();
  for (const [n, p] of pages) {
    const code = printings(fields(p.text)).find((x) => x.english && x.code)?.code;
    if (code) codes.set(n, code);
  }
  const products = await wikiPages([...new Set([...codes.values()].map((code) => titles.get(code)).filter(Boolean))]);
  return new Map([...codes].map(([n, code]) => {
    const name = titles.get(code) ?? code;
    return [n, { name, dates: plainText(fields(products.get(name)?.text ?? '').release_date ?? '') || null }];
  }));
}

async function buildCards(numbers, { rows, files, old, pack = null, titles = null }) {
  const pages = numbers.length ? await wikiPages(numbers) : new Map();
  const sources = titles ? await promoSources(pages, titles) : new Map();
  const oldCards = new Map((old?.cards ?? []).map((c) => [c.n, c]));
  const cards = [];
  const needText = [];
  for (const n of numbers) {
    const row = rows.get(n);
    const p = pages.get(n);
    const f = p ? fields(p.text) : {};
    const art = files.get(n);
    const isLevel = (v) => /^\d+$/.test(v);
    const level = pack ? [f.level, row?.level].find(isLevel) : isLevel(row?.level) ? row.level : f.level; // a regular set's list is right more often, an LM pack's is not
    const name = [f.name || row?.name?.split('/')[0], f.name2].filter(Boolean).join(' / ');
    const before = oldCards.get(n);
    const card = { n, ...(row?.egg && { egg: true }), ...(row?.reprint && { reprint: true }) };
    if (name || art?.main) {
      Object.assign(card, {
        name: name || n,
        jp: f.jpname || null,
        type: f.cardtype || row?.type || null,
        colors: [f.colour, f.colour2, f.colour3].filter(Boolean),
        rarity: (pack ? f.rarity || row?.rarity : row?.rarity || f.rarity)?.toUpperCase() || null, // an LM pack's list says only "Alt"
        level: level || null,
        cost: f.playcost || null,
        dp: f.dp || null,
        attribute: f.attribute || null,
        traits: Object.keys(f).filter((k) => /^type\d*$/.test(k)).map((k) => f[k]).filter(Boolean),
        artist: ((pack && printings(f).find((x) => x.code === pack)?.artist) ?? /^([^,]+),/.exec(f.sets ?? '')?.[1])?.replace(/^(to be completed|-)$/i, '').trim() || null,
        ...(sources.has(n) && { source: sources.get(n) }),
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
  return cards;
}

function cleanSetName(raw) {
  const name = (raw ?? '').replace(/\[.*?\]/g, '').replace(/^\s*LM-\d+:/, '').replace(/^\s*(limited card (?:pack|set)|extra booster|advanced booster|advanced deck set|starter deck|booster)\b/i, '').replace(/\s+/g, ' ').trim();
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
const started = new Map(); // a picture can be in an LM pack and in the promo list, so each one is fetched once
function download(file, base, width, before) {
  if (!started.has(base)) started.set(base, fetchPicture(file, base, width, before ?? savedArt.get(base)));
  return started.get(base);
}
let savedArt = new Map(); // every card picture in the saved list, by name
async function fetchPicture(file, base, width, before) {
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
async function applyManual(sets, had, config) {
  const dir = path.join(ROOT, 'manual');
  for (const file of existsSync(dir) ? await readdir(dir) : []) {
    const m = /^([A-Z]{1,3}\d{0,2}-\d{2,3})(?:[\s_-]+(.*?))?\.(png|jpe?g|webp)$/i.exec(file);
    if (!m) { if (!/\.txt$/i.test(file)) warn(`manual/${file}: the name must start with a card number, like "BT28-045 Beelzemon.png"`); continue; }
    const n = m[1].toUpperCase();
    const kind = n.split('-')[0];
    const set = sets.find((s) => (kind === 'LM' ? s.kind === 'LM' && s.cards.some((c) => c.n === n)
      : kind === 'P' ? s.kind === 'PROMO' && numberOf(n) >= numberOf(config.promoFrom ?? n) : !['LM', 'PROMO'].includes(s.kind) && prefixOf(s.code) === kind));
    if (!set) { warn(`manual/${file}: ${kind === 'LM' ? `${n} is not in any tracked LM pack` : kind === 'P' && config.promoFrom ? `${n} comes before the promo list, which starts at ${config.promoFrom}` : `no tracked set for ${n}`}`); continue; }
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
  const had = new Map([...oldSets.values()].flatMap((s) => s.cards.filter((c) => c.name).map((c) => [idOf(s, c), c])));
  savedArt = new Map([...oldSets.values()].flatMap((s) => s.cards.flatMap((c) => (c.manual ? [] : c.art ?? []))).map((a) => [a.key, a]));

  // Manual pictures are re-applied every run, so forget the ones stored last time.
  for (const s of oldSets.values()) s.cards = s.cards.map((c) => (c.manual ? (c.rev ? { ...c, art: [], manual: undefined } : { n: c.n, egg: c.egg, reprint: c.reprint }) : c));

  let reachedWiki = true;
  let found = [];
  console.log('Looking for sets...');
  try { found = await discoverSets(config); } catch (e) { reachedWiki = false; warn(`could not reach the wiki (${e.message}); keeping the cards you already have`); }

  const sets = [];
  await inParallel(found, async (s) => {
    const old = oldSets.get(s.code);
    oldSets.delete(s.code);
    try {
      const set = await (s.code === 'PROMO' ? buildPromos : buildSet)(s, config, old);
      sets.push(set);
      console.log(`  ${set.code.padEnd(6)} ${String(set.cards.filter((c) => c.name).length).padStart(3)} / ${set.total || '?'}  ${set.name}`);
    } catch (e) {
      warn(`${s.code} was not updated: ${e.message}`);
      if (old) sets.push(old);
    }
  }, 4);
  // A set the wiki no longer lists is kept only if it has cards, so a mistaken entry goes away by itself.
  for (const old of oldSets.values()) if (!config.sets[old.code]?.hide && (!reachedWiki || old.cards.some((c) => c.name))) sets.push(old);
  await applyManual(sets, had, config);
  if (!sets.length) throw new Error('nothing to save');
  for (const s of sets) {
    s.cards.sort(inOrder);
    if (s.kind === 'PROMO') tidyPromos(s, config);
  }
  // The promo list never ends, so it comes first, as it does in the timeline.
  sets.sort((a, b) => (b.kind === 'PROMO') - (a.kind === 'PROMO') || (a.date ?? '9999').padEnd(10, '-99').localeCompare((b.date ?? '9999').padEnd(10, '-99')) || a.code.localeCompare(b.code));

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

  const fresh = sets.flatMap((s) => s.cards.filter((c) => c.name && !had.has(idOf(s, c))));
  console.log(`\n${fresh.length} new card(s), ${downloads} picture(s) downloaded.`);
  for (const c of fresh.slice(0, 40)) console.log(`  + ${c.n}  ${c.name}`);
  if (warnings.length) console.log(`\n${warnings.length} warning(s), see above.`);
  if (!reachedWiki) process.exitCode = 1;
}

main().catch((e) => { console.error(`\nUpdate failed, nothing was changed: ${e.message}`); process.exitCode = 1; });
