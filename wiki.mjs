// Reads the Digimon Card Game wiki and Bandai's product pages. Shared by update.mjs (the tracker) and database.mjs (all cards).
import { readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { hasStorage, storedPictures } from './storage.mjs';

export const ROOT = import.meta.dirname;
export const WIKI = 'https://digimoncardgame.fandom.com';
const UA = { 'User-Agent': 'dcg-set-tracker/1.0' };
export const PARSER_VERSION = 3; // bump to re-read every card's text
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const RARITY_NAMES = { common: 'C', uncommon: 'U', rare: 'R', 'super rare': 'SR', 'ultimate rare': 'UR', 'ultra rare': 'UR', 'secret rare': 'SEC' };
export const RARITY_ORDER = ['C', 'U', 'R', 'SR', 'UR', 'SEC'];

export const warnings = [];
export const warn = (msg) => { warnings.push(msg); console.warn('  ! ' + msg); };

// ---------- network ----------
export async function get(url, options = {}) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
    try {
      const res = await fetch(url, { ...options, headers: UA, signal: AbortSignal.timeout(45000) });
      if (res.ok) return res;
      lastError = Object.assign(new Error(`HTTP ${res.status} from ${new URL(url).host}`), { status: res.status });
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) { lastError = e; }
  }
  throw lastError;
}

export async function wiki(params, post = false) {
  const body = new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  const res = post ? await get(`${WIKI}/api.php`, { method: 'POST', body }) : await get(`${WIKI}/api.php?${body}`);
  const json = await res.json();
  if (json.error) throw new Error(`wiki: ${json.error.info}`);
  return json;
}

/** Map of requested title -> {rev, text}; missing pages are left out. */
export async function wikiPages(titles) {
  const out = new Map();
  for (const group of chunk(titles, 50)) {
    const { query } = await wiki({ action: 'query', prop: 'revisions', rvprop: 'ids|content', rvslots: 'main', titles: group.join('|') });
    for (const p of query.pages) {
      if (p.revisions) out.set(p.title, { rev: p.revisions[0].revid, text: p.revisions[0].slots.main.content });
    }
  }
  return out;
}

export async function wikiImages(prefix, from = '') {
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
export async function wikiFiles(names) {
  const out = [];
  for (const group of chunk(names, 50)) {
    const { query } = await wiki({ action: 'query', prop: 'imageinfo', iiprop: 'url|timestamp', titles: group.map((n) => `File:${n}`).join('|') });
    for (const p of query.pages) if (p.imageinfo) out.push({ name: p.title.replace(/^File:/, '').replace(/ /g, '_'), ...p.imageinfo[0] });
  }
  return out;
}

// ---------- small helpers ----------
export const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
export async function inParallel(items, work, limit = 6) {
  const queue = [...items];
  await Promise.all(Array.from({ length: limit }, async () => { while (queue.length) await work(queue.shift()); }));
}
export const prefixOf = (code) => { const [l, n] = code.split('-'); return l + Number(n); }; // EX-14 -> EX14, AD-02 -> AD2. Not for LM packs or promos
export const numberOf = (n) => Number(n.split('-')[1]);
export const earliest = (...dates) => dates.filter(Boolean).sort()[0] ?? null;

/** "January 22, 2027" -> 2027-01-22,  "July, 2027" -> 2027-07 */
export function parseDate(text) {
  const m = /([A-Za-z]+)\s*(\d{1,2})?\s*,?\s*(\d{4})/.exec(text ?? '');
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 0;
  if (!month) return null;
  return [m[3], String(month).padStart(2, '0'), m[2]?.padStart(2, '0')].filter(Boolean).join('-');
}

/** Reads "|key = value" template fields. */
export function fields(wikitext) {
  const out = {};
  for (const m of wikitext.matchAll(/^\|[ \t]*([^\s=|]+)[ \t]*=[ \t]*([\s\S]*?)(?=^\|[ \t]*[^\s=|]+[ \t]*=|^\}\})/gm)) out[m[1]] = m[2].trim();
  return out;
}

/** A card page's "sets" field: one "artist,CODE,rarity,finish,regions" line for each product the card is in. */
export const printings = (f) => (f.sets ?? '').split('\n').map((line) => line.split(',').map((s) => s.trim())).filter((p) => p.length >= 5)
  .map((p) => ({ artist: p[0], code: p[1], kind: p[2], finish: p[3], english: /^en/i.test(p.at(-1)) }));
/** Every English printing of a card in one short text, such as "BT-08,Alt,TE". The wiki numbers its pictures in this order, so this says what each picture shows. See arts.mjs. */
export const englishPrints = (f) => printings(f).filter((p) => p.english).map((p) => [p.code, p.kind, p.finish].join(','));

export function parseRarities(text) {
  const out = {};
  for (const m of text.matchAll(/(super rare|ultimate rare|ultra rare|secret rare|uncommon|common|rare)\s*:\s*:?\s*(\d+)\s*types?/gi)) {
    out[RARITY_NAMES[m[1].toLowerCase()]] ??= Number(m[2]);
  }
  return Object.keys(out).length ? out : null;
}

export function plainText(s, keepSmall) {
  if (!keepSmall) s = s.replace(/<small>[\s\S]*?<\/small>/g, '');
  return s
    .replace(/<nowiki>\[<\/nowiki>/g, '\x01').replace(/<nowiki>\]<\/nowiki>/g, '\x02').replace(/<\/?nowiki\s*\/?>/g, '')
    .replace(/\[\[Category:[^\]]*\]\]/g, '')
    .replace(/\s*\n\s*/g, ' ').replace(/<br\s*\/?>/gi, '\n')
    .replace(/\[\[(?:(?!\]\]|\|)[\s\S])*\|((?:(?!\]\])[\s\S])*)\]\]/g, '$1').replace(/\[\[((?:(?!\]\])[\s\S])*)\]\]/g, '$1')
    .replace(/<[^>]*>/g, '').replace(/'{2,}/g, '')
    .replace(/\x01/g, '[').replace(/\x02/g, ']')
    .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(code)).replace(/\xa0/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/＜/g, '<').replace(/＞/g, '>')
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

// ---------- sets and cards ----------
export async function officialInfo(url) {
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

export function parseCardRows(text) {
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

/** Where promo cards come from: the first English product on each card's page, with its dates as the wiki writes them. */
export async function promoSources(pages, titles) {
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

/** Names and traits. Leaves out a field that a typo put on the same line, and "(App Name)", which is not on the card. */
const cleanWords = (text) => plainText((text ?? '').split('|')[0]).replace(/ \(App Name\)$/, '');

const COLOR_NAMES = ['Red', 'Blue', 'Yellow', 'Green', 'Black', 'Purple', 'White'];
const colorName = (text) => COLOR_NAMES.find((c) => c.toLowerCase() === text?.replace(/^\{\{Colour\|(\w+)\}\}$/i, '$1').toLowerCase()) ?? null;

/** Details that only some cards have: what a Digimon digivolves from, a form that its level does not give away, and deck limits. */
export function extraFacts(f) {
  const costs = new Map(); // "4|Lv.5" -> colors
  const add = (cost, color, from) => {
    if (!/^\d+$/.test(cost ?? '')) return;
    const key = `${cost}|${from}`;
    costs.set(key, [...new Set([...(costs.get(key) ?? []), color])]);
  };
  // The wiki leaves out the color and level when they are the card's own color and one level lower.
  for (let i = 1; i <= 6; i++) {
    const k = i === 1 ? '' : i;
    const color = f[`evocol${k}`] || [f.colour, f.colour2, f.colour3][i - 1];
    const level = f[`evolvl${k}`] || (/^\d+(?!\S)/.test(f.level ?? '') ? String(parseInt(f.level) - 1) : '');
    add(f[`evocost${k}`], /^all$/i.test(color) ? 'any color' : colorName(color), /^\d+$/.test(level) ? `Lv.${level}` : '');
  }
  for (const k of ['', '2']) {
    const color = f[`evocolform${k}`];
    add(f[`evocostform${k}`], /^all$/i.test(color) ? 'any color' : colorName(color), f[`evoform${k}`] ?? '');
  }
  const evoFrom = [...costs].map(([key, colors]) => {
    const [cost, from] = key.split('|');
    return [cost, [from, colors.filter(Boolean).join(' or ')].filter(Boolean).join(' ')];
  });
  const form = [f.form, f.form2].filter(Boolean);
  const limit = /^(banned|restricted|choice)$/i.exec(f.enstatus ?? '')?.[0].toLowerCase();
  return { ...(f.evocost && { evo: f.evocost }), ...(evoFrom.length && { evoFrom }), ...(form.length && { form }), ...(limit && { limit }) };
}

/** What a card page says about the card itself. "row" is the card's line in its set's list, "pack" the LM pack it is reprinted in. */
export function cardFacts(n, f, row = null, pack = null) {
  const isLevel = (v) => /^\d+$/.test(v);
  const level = pack ? [f.level, row?.level].find(isLevel) : isLevel(row?.level) ? row.level : f.level; // a regular set's list is right more often, an LM pack's is not
  const name = [f.name || row?.name?.split('/')[0], f.name2].map(cleanWords).filter(Boolean).join(' / ');
  return {
    name: name || n,
    jp: cleanWords(f.jpname) || null,
    type: f.dual ? 'Dual' : f.cardtype || row?.type || null, // only dual cards have a color requirement of their own
    colors: [f.colour, f.colour2, f.colour3].map(colorName).filter(Boolean),
    rarity: (pack ? f.rarity || row?.rarity : row?.rarity || f.rarity)?.toUpperCase() || null, // an LM pack's list says only "Alt"
    level: /^\d+(?!\S)/.exec(level ?? '')?.[0] ?? null, // "-" means no level
    cost: /^\d+(?!\S)/.exec(f.playcost ?? '')?.[0] ?? null,
    dp: f.dp || null,
    attribute: f.attribute || null,
    traits: Object.keys(f).filter((k) => /^type\d*$/.test(k)).map((k) => cleanWords(f[k])).filter(Boolean),
    artist: ((pack && printings(f).find((x) => x.code === pack)?.artist) ?? /^([^,]+),/.exec(f.sets ?? '')?.[1])?.replace(/^(to be completed|-)$/i, '').trim() || null,
  };
}

export function cleanSetName(raw) {
  const name = (raw ?? '').replace(/\[.*?\]/g, '').replace(/^\s*LM-\d+:/, '').replace(/^\s*(limited card (?:pack|set)|theme booster|extra booster|advanced booster|advanced deck set|starter deck|booster)\b/i, '').replace(/\s+/g, ' ').trim();
  if (!name) return 'Title to be announced';
  if (name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|\s)(\S)/g, (_, s, c) => s + c.toUpperCase()).replace(/\b(Of|The|And|For)\b/g, (w, _, i) => (i ? w.toLowerCase() : w));
}

/** Picks the best picture per card and per alternate art: English first, then English sample, then an English print with a mistake on it ("-Errata"), then Japanese. */
export function groupImages(images) {
  const out = new Map();
  for (const i of images) {
    const m = /^([A-Z]{1,3}\d{0,2}-\d{2,3})(_P\d+)?(-Sample|-Errata)?(-J)?\.(png|jpe?g|webp)$/i.exec(i.name);
    if (!m) continue;
    const entry = out.get(m[1]) ?? { best: {}, first: null };
    out.set(m[1], entry);
    const slot = m[2] ?? '';
    const score = (/errata/i.test(m[3]) ? 1.5 : m[3] ? 1 : 0) + (m[4] ? 2 : 0);
    if (!entry.best[slot] || score < entry.best[slot].score) entry.best[slot] = { ...i, score };
    entry.first = earliest(entry.first, i.timestamp);
  }
  for (const e of out.values()) {
    e.main = e.best[''] ?? null;
    e.alts = Object.keys(e.best).filter(Boolean).sort().map((k) => e.best[k]);
  }
  return out;
}

export const TEXT_FIELDS = {
  evocon: 'Digivolve', digixros: 'DigiXros', assembly: 'Assembly', applink: 'Link', rule: 'Rule', effect: 'Effect', ace: 'ACE',
  dual: 'Option color requirement', inheriteff: 'Inherited effect', applinkdp: 'Link DP', artsdigivolve: 'Arts Digivolve',
};
// The text at the bottom of a card. The page says what it is in "boteff" when the card type alone would give the wrong answer.
const BOTTOM_TEXT = { inherit: 'Inherited effect', security: 'Security effect', applink: 'Link effect', dual: 'Option side' };
const bottomLabel = (f) => BOTTOM_TEXT[f.boteff?.toLowerCase()] ?? { Dual: 'Option side', Option: 'Security effect', Tamer: 'Security effect' }[f.cardtype] ?? 'Inherited effect';

export async function addCardText(items, perRequest = 10) {
  for (const group of chunk(items, perRequest)) {
    let source = '';
    for (const [card, f] of group) {
      card.text = [];
      for (const key of Object.keys(TEXT_FIELDS)) if (f[key]) source += `\n@@${card.n}|${key}@@\n${key === 'applinkdp' ? `+${f[key]} DP` : f[key]}`;
    }
    if (!source) continue;
    const { expandtemplates } = await wiki({ action: 'expandtemplates', prop: 'wikitext', text: source }, true);
    const parts = expandtemplates.wikitext.split(/@@([A-Z0-9-]+)\|(\w+)@@/);
    for (let i = 1; i < parts.length; i += 3) {
      const [card, f] = group.find(([c]) => c.n === parts[i]);
      const label = parts[i + 1] === 'inheriteff' ? bottomLabel(f) : TEXT_FIELDS[parts[i + 1]];
      const text = plainText(parts[i + 2], parts[i + 1] === 'rule')
        .replace(/\s*\|\s*[a-z]+\d* =[\s\S]*$/, '') // a field that a typo put on the same line
        .replace(/^Overflow <(-\d+)>/, 'Overflow ($1)'); // the number is not a keyword
      if (text && text !== `[${label}]`) card.text.push([label, text.replace(/^\[Digivolve\] /gm, '')]);
    }
  }
}

// ---------- images ----------
export let downloads = 0;
let stored; // what is already in online storage, looked up once and only when a picture is not in this folder
const VERSIONS_FILE = path.join(ROOT, 'images', 'versions.json'); // which version of each picture this folder has
let versions = {};
export async function loadVersions() {
  try { versions = JSON.parse(await readFile(VERSIONS_FILE, 'utf8')); } catch { /* no list yet, or a damaged one: start a new list */ }
}
let saving = Promise.resolve(); // one save at a time, because two at once would take each other's temporary file
export function saveVersions() {
  return (saving = saving.catch(() => {}).then(async () => {
    await writeFile(VERSIONS_FILE + '.tmp', JSON.stringify(versions, null, 1));
    await rename(VERSIONS_FILE + '.tmp', VERSIONS_FILE);
  }));
}
/** The exact version of a picture that is already in this folder, or null. */
export function hasPicture({ name, timestamp }, base) {
  const v = timestamp.replace(/\D/g, '');
  const source = `${name}@${v}`;
  const file = ['webp', 'png', 'jpg'].map((ext) => `images/${base}.${ext}`).find((f) => versions[f] === source && existsSync(path.join(ROOT, f)));
  return file ? { file, v, source } : null;
}
const started = new Map(); // a picture can be in an LM pack and in the promo list, so each one is fetched once
export function download(file, base, width, before) {
  if (!started.has(base)) started.set(base, fetchPicture(file, base, width, before ?? savedArt.get(base)));
  return started.get(base);
}
let savedArt = new Map(); // every card picture in the saved list, by name
export const setSavedArt = (map) => { savedArt = map; };
async function fetchPicture(file, base, width, before) {
  const version = file.timestamp.replace(/\D/g, '');
  const source = `${file.name}@${version}`;
  try {
    if (before?.source === source) {
      // The card list can be newer than this folder, so an existing picture may still be the old art.
      if (existsSync(path.join(ROOT, before.file)) && (versions[before.file] ??= source) === source) return before;
      if (hasStorage && (await (stored ??= storedPictures())).has(before.file)) return before;
    }
    // Already fetched, by a run that stopped before it could save its card list.
    const here = hasPicture(file, base);
    if (here) return here;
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

/** "BT7-002_P1-Sample.png" -> "BT7-002_P1" */
export const pictureKey = (file) => file.name.replace(/(-Sample|-Errata)?(-J)?\.\w+$/i, '');

export async function saveImages(card, before) {
  const out = [];
  for (const file of card.art) {
    const key = pictureKey(file);
    const img = await download(file, key, 430, before?.art?.find((a) => a.key === key)); // compress.py shrinks it afterwards
    if (img) out.push({ key, file: img.file, v: img.v, source: img.source });
  }
  return out;
}
