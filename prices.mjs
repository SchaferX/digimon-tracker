// Writes data/prices.js, the US market price of every card, and data/economy.js for the economy page, from tcgcsv.com.
// The files are not in git, because they change every day.
// Run: node prices.mjs            copies the prices from the live site, for looking at the pages on a PC
//      node prices.mjs --update   gets new prices if tcgcsv has any. GitHub does this, so a PC never needs to
// tcgcsv's rules: one full download per update at most, a pause between requests, an app name (see get() in wiki.mjs),
// and never from a visitor's browser.
import { readFile, writeFile, rename, rm, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, get } from './wiki.mjs';
import { ECONOMY_VERSION, buildEconomy, addForecasts } from './economy.mjs';
import { matchArts } from './arts.mjs';

const FILE = path.join(ROOT, 'data', 'prices.js');
const ECONOMY_FILE = path.join(ROOT, 'data', 'economy.js');
const LIVE = 'https://schaferx.github.io/digimon-tracker/data';
const SOURCE = 'https://tcgcsv.com';
const DIGIMON = `${SOURCE}/tcgplayer/63`;
const PAUSE = 200; // milliseconds between requests. They ask for at least 100
const OLD_AFTER_DAYS = 3;

const parse = (text) => JSON.parse(text.replace(/^[^{]*/, '').replace(/;\s*$/, ''));
const byNumber = new Intl.Collator('en', { numeric: true }).compare;
const groupBy = (list, key) => { const out = new Map(); for (const x of list) out.set(key(x), [...(out.get(key(x)) ?? []), x]); return out; };
const onGitHub = Boolean(process.env.GITHUB_ACTIONS);
const warn = (text) => console.log(onGitHub ? `::warning::${text}` : `  ! ${text}`);

// ---------- matching ----------
/** "EX14-063 U", "BT23-047SR" and "P - 214 P" -> EX14-063, BT23-047, P-214. Anything that is not a card gives null. */
export function cleanNumber(text) {
  const [, kind, set = '', n] = /^\s*([A-Z]+)(\d*)\s*-\s*(\d{2,3})(?!\d)/i.exec(text ?? '') ?? [];
  return kind ? `${kind.toUpperCase()}${set}-${n}` : null;
}
const sameNumber = (n) => n.replace(/(^[A-Z]+|-)0+(?=\d)/g, '$1'); // ST3-015 is the same card as ST3-15
const isLmPack = (group) => /^LM-\d{2}$/.test(group.abbreviation ?? '');

/** What makes this version special, such as "Alternate Art". Empty for the regular card. Words in the card's own name do not count. */
function versionLabel(productName, cardName = '') {
  const name = productName.replace(/\s*(-\s*)?\b[A-Z]{1,3}\d*\s?-\s?\d{2,3}\b/g, '');
  return [...name.matchAll(/\(((?:[^()]|\([^()]*\))*)\)|\[([^\]]+)\]/g)].map((m) => (m[1] ?? m[2]).trim())
    .filter((part) => part && !cardName.includes(`(${part})`) && !/^(X.?Antibody|Secret Rare)$/i.test(part)).join(', ');
}
/** The name for an unlabelled version that is not the regular card: it only differs by where it came from. */
function groupLabel(group) {
  if (isLmPack(group)) return group.abbreviation;
  if (/pre-release cards$/i.test(group.name)) return 'Pre-release';
  if (/event cards$/i.test(group.name)) return 'Release event';
  return group.name.replace(/ Cards$/, '');
}

const words = (name) => name.toLowerCase().replace(/\(.*|\[.*|\s-\s.*/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
/** True if a product has the number of one card and the name of another. Other spellings and English names are fine, so the two must have no word in common. */
function wrongNumber(productName, cardName, known) {
  const theirs = words(productName);
  const ours = words(cardName);
  return !theirs.some((w) => ours.includes(w)) && known.has(theirs.join(' '));
}

/**
 * Turns the downloaded lists into one entry for each card: { p: regular price, v: [[other version, price, ID], ...] }. matchArts() adds the picture of each version.
 * The ID is tcgcsv's product number, with an "f" for the foil of the same product. Collections remember a version by it,
 * because a label can change when another version appears. So never change what an ID looks like.
 * A price is null if there is none yet. "p" is left out if no version can be called the regular one.
 * "names" holds our own cards: number -> name. "versions" lists the same prices one by one, for the economy page.
 */
export function buildPrices(lists, names) {
  const ours = new Map([...names.keys()].map((n) => [sameNumber(n), n]));
  const versions = new Map(); // number -> versions
  const sizes = new Map(); // "BT27" -> for each group, how many BT27 cards it has
  const known = new Set([...names.values()].map((name) => words(name).join(' ')));
  const unknown = [];
  const listed = [];
  for (const { group, products, prices } of lists) {
    const rows = groupBy(prices, (p) => p.productId);
    for (const product of products) {
      const text = product.extendedData?.find((x) => x.name === 'Number')?.value;
      if (!text) continue; // boosters, boxes and packs
      const clean = cleanNumber(text);
      const n = clean && (ours.get(sameNumber(clean)) ?? clean);
      if (!n || !names.has(n)) unknown.push(`${text} ${product.name}`);
      if (!n) continue;
      if (names.has(n) && wrongNumber(product.name, names.get(n), known)) { unknown.push(`${text} ${product.name}, but ${n} is ${names.get(n)}`); continue; }
      const found = (rows.get(product.productId) ?? []).sort((a, b) => (b.subTypeName === 'Normal') - (a.subTypeName === 'Normal'));
      const price = (row) => (row?.marketPrice > 0 ? row.marketPrice : null);
      const entry = { id: product.productId, group, name: product.name, label: versionLabel(product.name, names.get(n)), price: price(found[0]), foil: found.length > 1 ? price(found[1]) : undefined, keys: found.map((row) => `${product.productId} ${row.subTypeName}`) };
      if (versions.has(n)) versions.get(n).push(entry); else versions.set(n, [entry]);
      const prefix = n.split('-')[0];
      if (!sizes.has(prefix)) sizes.set(prefix, new Map());
      const groups = sizes.get(prefix);
      if (!groups.has(group)) groups.set(group, new Set());
      groups.get(group).add(n);
    }
  }

  const cards = {};
  for (const n of [...versions.keys()].sort(byNumber)) {
    const all = versions.get(n).sort((a, b) => a.id - b.id);
    const prefix = n.split('-')[0];
    const size = (v) => sizes.get(prefix).get(v.group).size;
    // The regular card is the unlabelled one from its own set, which is the group with the most cards of that set.
    // This needs no list of set names, so new sets work by themselves. An LM pack only has reprints of other sets' cards.
    const plain = all.filter((v) => !v.label && (prefix === 'LM' || !isLmPack(v.group)));
    const best = plain.filter((v) => size(v) === Math.max(...plain.map(size)));
    const named = best.filter((v) => v.name.startsWith(names.get(n) ?? ' '));
    const regular = best.length === 1 ? best[0] : named.length === 1 ? named[0] : null;

    const others = [];
    for (const v of all) {
      if (v === regular) listed.push({ n, id: 'r', name: '', label: '', price: v.price, key: v.keys[0], group: v.group });
      else others.push([!v.label ? (best.length > 1 && best.includes(v) ? v.name : groupLabel(v.group)) : isLmPack(v.group) ? `${v.group.abbreviation} ${v.label}` : v.label, v.price, v.group, { label: v.label, key: v.keys[0] }, String(v.id)]);
      if (v.foil !== undefined) others.push([v === regular ? 'Foil' : `${v.label || groupLabel(v.group)}, foil`, v.foil, v.group, { label: v.label, key: v.keys[1], foilOf: true }, `${v.id}f`]);
    }
    // Two versions with the same label are told apart by where they came from. A card that is listed twice is left out if it has no price.
    const used = groupBy(others, ([label]) => label);
    const several = (label) => new Set(used.get(label).map(([, , group]) => group)).size > 1;
    const fullName = (label, group) => (several(label) ? `${label}, ${group.name.replace(/ Cards$/, '')}` : label);
    for (const [label, price, group, more, id] of others) listed.push({ n, id, name: fullName(label, group), price, group, ...more });
    const rows = groupBy(others.map(([label, price, group, , id]) => [fullName(label, group), price, id]), ([label]) => label);
    const v = [...rows.values()].flatMap((same) => { const priced = same.filter(([, price]) => price); return priced.length ? priced : same.slice(0, 1); });
    cards[n] = { ...(regular && { p: regular.price }), ...(v.length && { v }) };
  }
  return { cards, unknown, versions: listed };
}
const countPriced = (cards) => Object.values(cards).filter((c) => c.p || c.v?.some(([, price]) => price)).length;

// ---------- files ----------
async function ourCards() {
  const names = new Map();
  const rarities = new Map();
  const arts = new Map(); // what arts.mjs needs to know of each card
  const setNames = new Map();
  for (const file of ['database.js', 'cards.js']) {
    const { sets } = parse(await readFile(path.join(ROOT, 'data', file), 'utf8'));
    for (const s of sets) setNames.set(s.code, s.name);
    for (const c of sets.flatMap((s) => s.cards)) {
      if (!c.name) continue;
      names.set(c.n, c.name);
      if (c.reprint) continue;
      rarities.set(c.n, c.rarity);
      const pictures = (c.art ?? []).map((a) => /_(P\d+)\.\w+/.exec(a.file ?? a)?.[1]).filter(Boolean); // a picture is an object in cards.js, and text in database.js
      arts.set(c.n, { n: c.n, pictures, prints: c.prints ?? [] });
    }
  }
  return { names, rarities, arts: [...arts.values()], setNames };
}
/** Done on every run, so that new pictures and corrections need no new download. */
async function addArts(cards) {
  const { arts, setNames } = await ourCards();
  const { cards: corrections } = JSON.parse(await readFile(path.join(ROOT, 'artmatches.json'), 'utf8'));
  matchArts(cards, arts, setNames, corrections);
}
async function write(file, text) {
  await writeFile(file + '.tmp', text);
  await rename(file + '.tmp', file);
}
async function save({ updated, cards, economy }) {
  await write(FILE, `window.DCG_PRICES = {"updated":"${updated}","cards":{\n${Object.entries(cards).map(([n, c]) => `${JSON.stringify(n)}:${JSON.stringify(c)}`).join(',\n')}\n}};\n`);
  if (economy) await write(ECONOMY_FILE, `window.DCG_ECONOMY = ${JSON.stringify(await addForecasts(economy))};\n`);
}
function readPrices(text, economyText) {
  const data = parse(text);
  if (!Date.parse(data.updated) || !data.cards) throw new Error('the price file is damaged');
  if (economyText) data.economy = parse(economyText);
  return data;
}
const orNothing = async (work) => { try { return await work(); } catch (e) { if (e.status && e.status !== 404) throw e; return null; } };

/** The newest prices we already have: on this computer, or on the live site. "lost" means there may be some, but they could not be read. */
async function savedPrices() {
  const found = [];
  let lost = false;
  if (existsSync(FILE)) try { found.push(readPrices(await readFile(FILE, 'utf8'), await orNothing(() => readFile(ECONOMY_FILE, 'utf8')))); } catch { /* replaced below */ }
  const live = async (name) => (await get(`${LIVE}/${name}?t=${Date.now()}`)).text();
  try { found.push(readPrices(await live('prices.js'), await orNothing(() => live('economy.js')))); } catch (e) { lost = e.status !== 404; } // 404: never published
  const ready = (p) => Number(p.economy?.version === ECONOMY_VERSION);
  return { saved: found.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated) || ready(b) - ready(a))[0], lost: lost && !found.length };
}

// ---------- tcgcsv ----------
async function results(address, emptyIfMissing = false) {
  await new Promise((r) => setTimeout(r, PAUSE));
  try {
    const { success, results: list } = await (await get(`${DIGIMON}/${address}`)).json();
    if (success === false || !Array.isArray(list)) throw new Error(`tcgcsv sent no list for ${address}`);
    return list;
  } catch (e) {
    if (emptyIfMissing && e.status === 404) return []; // a set without products yet
    throw e;
  }
}

async function newPrices(saved) {
  const updated = new Date((await (await get(`${SOURCE}/last-updated.txt`)).text()).trim().replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
  if (isNaN(updated)) throw new Error('tcgcsv did not say when it was updated');
  // A new version of the economy page's data needs the full lists again, even if the prices are the same.
  if (saved && Date.parse(saved.updated) >= updated && saved.economy?.version === ECONOMY_VERSION) return null;

  console.log('Downloading prices...');
  const lists = [];
  for (const group of await results('groups')) {
    const products = await results(`${group.groupId}/products`, true);
    lists.push({ group, products, prices: products.length ? await results(`${group.groupId}/prices`) : [] });
  }
  const { names, rarities } = await ourCards();
  const { cards, unknown, versions } = buildPrices(lists, names);
  const [now, before] = [countPriced(cards), saved ? countPriced(saved.cards) : 0];
  if (!now || now < before * 0.9) throw new Error(`the new list has prices for only ${now} cards, and the last one had ${before}`);
  if (unknown.length) console.log(`${unknown.length} products left out, or not cards we have:\n  ${unknown.join('\n  ')}`);
  const economy = await buildEconomy({ updated: updated.toISOString(), lists, versions, rarities, saved: saved?.economy, warn });
  return { updated: updated.toISOString(), cards, economy };
}

async function main() {
  const config = parse(await readFile(path.join(ROOT, 'sets.json'), 'utf8'));
  if (config.prices === false) {
    await rm(FILE, { force: true });
    await rm(ECONOMY_FILE, { force: true });
    return console.log('Prices are switched off in sets.json.');
  }
  const { saved, lost } = await savedPrices();
  let prices = saved;
  if (process.argv.includes('--update')) {
    try { prices = (await newPrices(saved)) ?? saved; } catch (e) {
      // Stopping here keeps the live site as it is. Publishing would remove its prices.
      if (lost) throw new Error(`no new prices (${e.message}), and the ones on the live site could not be read`);
      warn(`No new prices: ${e.message}. ${saved ? 'The previous ones were kept.' : 'There are none yet.'}`);
    }
  }
  if (!prices) return console.log('No prices yet.');
  try { await addArts(prices.cards); } catch (e) { warn(`The pictures were not matched with the versions: ${e.message}`); } // the prices matter more
  await save(prices);
  console.log(`${prices === saved ? 'No newer prices' : 'New prices'}: ${countPriced(prices.cards)} cards, from ${prices.updated.slice(0, 10)}.`);
  const old = Date.now() - Date.parse(prices.updated) > OLD_AFTER_DAYS * 864e5;
  if (old && process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'old=true\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main().catch((e) => { console.error(`\nPrices failed: ${e.message}`); process.exitCode = 1; });
