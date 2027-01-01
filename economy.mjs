// The numbers for the economy page: what a booster box, starter deck, LM box or promo set is worth, and which prices changed the most. Used by prices.mjs.
import { readFile, writeFile, mkdtemp, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { ROOT, get, wikiPages } from './wiki.mjs';

export const ECONOMY_VERSION = 7; // raise this after changing what is saved here or in data/prices.js, so the next run builds both again
const ARCHIVE = 'https://tcgcsv.com/archive/tcgplayer'; // every day's prices since February 8, 2024, about 4 MB a day
const PERIODS = [1, 7, 30]; // days
const MOST = 16; // cards in each list of changes
const KEEP_FROM = 1; // cards under this price are only counted, not listed. "minimum" in pullrates.json cannot be lower

// ---------- box forecast ----------
/** What kind of pull a version is. Null for cards that do not come out of this set's boxes, such as tournament prizes. */
function pullKind({ label }, rarity, setName, own) {
  if (/Legend Pack|Promotion Pack/.test(label) && label.includes(setName)) return 'promo'; // also when tcgcsv lists it with another set
  if (!own) return null;
  if (/Box Topper|Box Promotion/i.test(label)) return /Special Booster/.test(label) ? null : 'promo';
  if (!label) return ['C', 'U', 'R', 'SR', 'UR', 'SEC'].includes(rarity) ? rarity : null;
  if (/^(Extended Art|Full Art)$/.test(label)) return 'promo'; // EX-13's and BT-25's box promos
  if (/^(Limited )?Foil$/.test(label)) return 'foil'; // nobody knows how many are in a box
  if (/Stamp|Pack|Box|Champion|Finalist|Participant|Japanese/i.test(label)) return null;
  if (/^(SP|Special Rare)$|Special Edition|Rare Pull|Textured|Silver|Gold|Ghost|Black & White|Background|Exclusive Alternate/.test(label)) return 'special';
  return /^Alternate Art/.test(label) ? 'alt' : null;
}

/** Every regular booster set with a box price, newest first: its box price, and its cards by kind of pull.
 * The box price is the middle of the current listings. The owner chose it: the market price (recent sales) was far below what boxes cost to buy. New sets are found by tcgcsv's short name, such as "BT27" or "EX-14".
 * "rarities" are our own, because tcgcsv has a few wrong ones. */
export function buildBoxes(lists, versions, rarities) {
  const boxes = [];
  for (const { group, products, prices } of lists) {
    const [, type, number] = /^(BT|EX)-?(\d{1,2})$/.exec(group.abbreviation ?? '') ?? [];
    const product = products.find((p) => /Booster Box$/.test(p.name));
    if (!type || !product) continue;
    const listed = prices.find((p) => p.productId === product.productId);
    const price = listed?.midPrice || listed?.marketPrice;
    const code = `${type}-${number.padStart(2, '0')}`;
    const prefix = `${type}${Number(number)}-`;
    const pulls = {};
    for (const v of versions) {
      if (v.foilOf) continue; // the same product in another finish
      const kind = pullKind(v, rarities.get(v.n), group.name, v.group === group);
      if (!kind || (!v.label && !v.n.startsWith(prefix))) continue;
      (pulls[kind] ??= { count: 0, priced: 0, cards: [] }).count++;
      if (v.price) pulls[kind].priced++;
      if (v.price >= KEEP_FROM) pulls[kind].cards.push([v.n, v.name, v.price, v.id]);
    }
    for (const p of Object.values(pulls)) p.cards.sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));
    const main = ['SR', 'SEC', 'alt'].map((k) => pulls[k]);
    // Without most of its prices a set would look worthless, so it waits until they are there.
    if (price && main.every((p) => p && p.priced >= p.count * 0.8)) boxes.push({ code, date: group.publishedOn?.slice(0, 10) ?? '', price, pulls });
  }
  return boxes.sort((a, b) => b.date.localeCompare(a.date) || b.code.localeCompare(a.code));
}

const STEP = 0.25; // dollars. Values are rounded to this
/**
 * The typical value of a box, the share of boxes worth more than the box costs, and "spread": what a box is worth at each percent from 1 to 99,
 * so the page can work out the chance for a price that a visitor types in.
 * This works out the chance of every possible total, so unlike opening pretend boxes it gives the same answer every time.
 * Every card of a kind is taken to be equally likely.
 */
export function forecast(box, counts, minimum) {
  let chances = new Float64Array([1]); // chances[i] is the chance that the cards so far are worth i steps
  for (const [kind, amount] of Object.entries(counts)) {
    const { count, cards } = box.pulls[kind] ?? {};
    const worth = (cards ?? []).filter(([, , price]) => price >= minimum).map(([, , price]) => Math.round(price / STEP));
    if (!worth.length) continue;
    for (let left = amount; left > 1e-9; left--) {
      const each = Math.min(1, left) / count; // "0.5 in a box" is one card with half the chance
      const nothing = 1 - each * worth.length;
      const next = new Float64Array(chances.length + Math.max(...worth));
      for (let i = 0; i < chances.length; i++) {
        if (chances[i] < 1e-12) continue;
        next[i] += chances[i] * nothing;
        for (const w of worth) next[i + w] += chances[i] * each;
      }
      let end = next.length;
      while (end > 1 && next[end - 1] < 1e-12) end--;
      chances = next.slice(0, end);
    }
  }
  const spread = [];
  for (let i = 0, sum = chances[0]; spread.length < 99; ) {
    if (sum >= (spread.length + 1) / 100 - 1e-9) spread.push(Math.round(i * STEP));
    else sum += chances[++i];
  }
  const beats = chances.reduce((sum, chance, i) => (i * STEP > box.price ? sum + chance : sum), 0);
  return { typical: spread[49], beats: Math.round(beats * 100), spread };
}

/** Adds the forecasts. Done on every run, so a change in pullrates.json needs no new download. */
export async function addForecasts(economy) {
  const rates = JSON.parse(await readFile(path.join(ROOT, 'pullrates.json'), 'utf8'));
  const boxes = economy.boxes.map((box) => ({ ...box, forecasts: rates.estimates.map((e) => forecast(box, e[box.code.slice(0, 2)], rates.minimum)) }));
  return { ...economy, rates, boxes };
}

// ---------- starter decks, LM boxes, promo sets and tournament packs ----------
// The first three hold known cards, so their value is a sum and not a forecast. Each card is saved as [number, price, copies, ID of the version].
// The ID is "r" for the regular card, or as in data/prices.js. It is for the picture, and for adding a starter deck to a collection.
const DECK_SIZE = 54;
const ENOUGH = 0.8; // the share of a set's cards that must have a price. With fewer, the set would look worthless
const listedPrice = (product, prices) => { const p = prices.find((x) => x.productId === product.productId); return p?.midPrice || p?.marketPrice; };

/** The cards in a starter deck and how many of each, from its wiki page: [[number, copies], ...]. Copies are null if the page does not say.
 * Left out: cards for other countries, rare pulls, and packs with random cards. */
export function deckList(text) {
  const rows = [];
  let heading = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('=')) heading = line;
    const [, n, rest] = /^\|([A-Z]{1,3}\d{0,2}-\d{2,3}),(.*)$/.exec(line.trim()) ?? [];
    if (!n || /\bOnly\b|\bPulls?\b|Secret Pack|Bonus Pack/i.test(heading)) continue;
    const parts = rest.split(',').map((s) => s.trim());
    if (/\.\w{3,4}$/.test(parts.at(-1))) parts.pop(); // the picture, which some decks do not have
    rows.push([n, /^\d$/.test(parts.at(-1)) ? Number(parts.at(-1)) : null]);
  }
  const counted = rows.reduce((sum, [, copies]) => sum + (copies ?? 0), 0);
  // Extra cards next to a full deck have no number of copies, because there is one of each.
  return rows.map(([n, copies]) => [n, counted >= DECK_SIZE ? copies ?? 1 : null]);
}

/** What an LM box holds, from its wiki page: the numbers of its cards, those of its new art cards, and its size. */
export function lmList(text) {
  const out = { cards: [], art: [], perPack: Number(/pack contains (\d+) cards/i.exec(text)?.[1] ?? 0), packs: Number(/box contains (\d+) packs/i.exec(text)?.[1] ?? 0) };
  let heading = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('=')) heading = line;
    const n = /^\|([A-Z]{1,3}\d{0,2}-\d{2,3}),/.exec(line.trim())?.[1];
    if (n) (/Alternative Art/i.test(heading) ? out.art : out.cards).push(n);
  }
  return out;
}

/** The contents of all starter decks and LM boxes, by code. */
async function contentLists() {
  const TABLE = 'Template:CardTable/setLinks';
  const links = (await wikiPages([TABLE])).get(TABLE)?.text ?? '';
  const titles = [...links.matchAll(/^\|((?:ST|LM)-\d{1,2})=\[\[([^\]|\n]+)/gm)].map(([, code, title]) => [code, title]);
  const pages = await wikiPages(titles.map(([, title]) => title));
  const lists = new Map();
  for (const [code, title] of titles) {
    const text = pages.get(title)?.text ?? '';
    const list = code.startsWith('LM') ? lmList(text) : deckList(text);
    if ((list.cards ?? list).length) lists.set(code, list);
  }
  if (!lists.size) throw new Error('the wiki has no starter decks');
  return lists;
}
/** The same lists, from the numbers saved last time. */
const savedLists = (saved) => new Map((saved?.decks ?? []).filter((d) => d.kind === 'ST' || d.kind === 'LM')
  .map((d) => [d.code, d.kind === 'ST' ? d.cards.map(([n, , copies]) => [n, copies]) : { cards: d.cards.map(([n]) => n), art: d.art.map(([n]) => n), perPack: d.perPack, packs: d.packs }]));

const ownVersion = (here) => here.find((v) => !v.label) ?? here.find((v) => /^(Alternate Art|Reprint|Parallel Rare|Limited Foil)$/.test(v.label));
const cents = (n) => Math.round(n * 100) / 100;

/** LM boxes. A box has 2 copies of every card, except the new art cards: what is left of the box is filled with some of those.
 * The owner knows this, and it fits the numbers: LM-06 to LM-09 have 29 cards twice and 2 of the 4 new arts, which makes 60 cards. */
function buildLmBoxes(lists, versions, contents) {
  const out = [];
  for (const { group, products, prices } of lists) {
    if (!/^LM-\d{2}/.test(group.abbreviation ?? '')) continue;
    const sealed = products.filter((p) => !p.extendedData?.some((x) => x.name === 'Number'));
    const here = versions.filter((v) => v.group === group && !v.foilOf);
    // The Special Limited Set (LM-01 to LM-05 in one box) has no wiki list, so it is read from tcgcsv.
    const about = sealed.map((p) => p.extendedData?.find((x) => x.name === 'Description')?.value ?? '').join('\n');
    const list = contents.get(group.abbreviation) ?? {
      cards: here.filter((v) => /^(Reprint)?$/.test(v.label)).map((v) => v.n), art: here.filter((v) => v.label === 'Alternate Art').map((v) => v.n),
      perPack: Number(/pack contains (\d+) cards/i.exec(about)?.[1] ?? 0), packs: Number(/box contains (\d+) packs/i.exec(about)?.[1] ?? 0),
    };
    const { perPack, packs } = list;
    const artCopies = perPack * packs - 2 * list.cards.length;
    const box = sealed.find((p) => /Sealed Promotional Box|Booster Box$/.test(p.name.replace(/\)$/, '')));
    const pack = sealed.find((p) => /Sealed Promotional Pack|Booster Pack$/.test(p.name.replace(/\)$/, '')));
    const boxPrice = box && listedPrice(box, prices);
    const packPrice = pack && listedPrice(pack, prices);
    const row = (n, copies) => { const found = ownVersion(here.filter((v) => v.n === n)); return [n, found?.price ?? null, copies, ...(found ? [found.id] : [])]; };
    const cards = list.cards.map((n) => row(n, 2));
    const art = list.art.map((n) => row(n, null));
    const all = [...cards, ...art];
    if (!(boxPrice || packPrice) || artCopies < 1 || artCopies > art.length || all.filter(([, p]) => p).length < all.length * ENOUGH) continue;
    // Most LM boxes are only sold as loose packs. Then the price is that of enough packs for a box.
    out.push({ kind: 'LM', code: group.abbreviation, name: group.name.replace(/^Limited Card Pack\s*-|-$/g, ''), date: group.publishedOn?.slice(0, 10) ?? '', price: boxPrice || cents(packPrice * packs), ...(!boxPrice && { packPrice }), perPack, packs, cards, art, artCopies });
  }
  return out;
}

function buildDecks(lists, versions, decks) {
  const out = [];
  for (const { group, products, prices } of lists) {
    const number = /^Starter Deck (\d+):(?!.*(?:Release Event|Pre-Release))/.exec(group.name)?.[1];
    const product = number && products.find((p) => /Starter Deck$/.test(p.name));
    const price = product && listedPrice(product, prices);
    const list = decks.get(`ST-${Number(number)}`);
    if (!price || !list) continue;
    const cards = list.map(([n, copies]) => {
      const all = versions.filter((v) => v.n === n && !v.foilOf);
      const here = all.filter((v) => v.group === group);
      const found = ownVersion(here)
        ?? all.find((v) => v.label === `Starter Deck ${Number(number)} Exclusive`) ?? all.find((v) => !v.name);
      return [n, found?.price ?? null, copies, ...(found ? [found.id] : [])];
    });
    if (cards.filter(([, p]) => p).length >= cards.length * ENOUGH) out.push({ kind: 'ST', code: `ST-${Number(number)}`, date: group.publishedOn?.slice(0, 10) ?? '', price, cards });
  }
  return out;
}

const plainName = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');
/** What tcgcsv says is in a promo set: how many different cards, copies of each, and everything that is not a card. */
export function promoContents(description) {
  const text = description.replace(/<[^>]+>/g, '\n').replace(/&amp;/g, '&');
  const items = text.slice(text.search(/contents\s*:|contains\s*:/i)).replace(/^[^:]*:/, '').split(/[\n•]+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const isCards = (s) => /\bcards?\b|alt-arts/i.test(s) && !/sleeve|case|booklet/i.test(s);
  const count = (s) => Number((/(\d+) types/i.exec(s) ?? /^(\d+) /.exec(s) ?? /cards?(?: x ?|: )(\d+)/i.exec(s))?.[1] ?? 0);
  const cards = items.filter(isCards);
  return { types: cards.reduce((sum, s) => sum + count(s), 0), copies: Number(/x ?(\d) each|(\d) of each/i.exec(cards.join(' '))?.slice(1).find(Boolean) ?? 1), extras: items.filter((s) => !isCards(s)).map((s) => s.replace(/^(\d+)(?=[A-Z])/, '$1 ')) };
}

/** Promo sets that always hold the same cards. New ones are found by the product's name. Their cards have the set's name as their label.
 */
function buildPromoSets(lists, versions) {
  const out = [];
  for (const { products, prices } of lists) {
    for (const product of products) {
      if (!/\(Sealed Promotional Bundle\)$|^Premium Card Collection\b/.test(product.name) || product.extendedData?.some((x) => x.name === 'Number')) continue;
      const price = listedPrice(product, prices);
      const name = product.name.replace(/\s*\([^()]*\)$/, '');
      const { types, copies, extras } = promoContents(product.extendedData?.find((x) => x.name === 'Description')?.value ?? '');
      const labelled = (test) => versions.filter((v) => !v.foilOf && v.label && test(plainName(v.label)));
      let found = labelled((label) => label === plainName(name));
      if (!found.length) found = labelled((label) => label.startsWith(plainName(name.replace(/ Set$/, '')))); // "2nd Anniversary Card Set" and "2nd Anniversary Frontier Card"
      const cards = found.map((v) => [v.n, v.price ?? null, copies, v.id]).sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
      if (!price || !types || cards.length > types || cards.filter(([, p]) => p).length < types * ENOUGH) continue;
      out.push({ kind: 'PROMO', code: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), name, date: product.presaleInfo?.releasedOn?.slice(0, 10) ?? '', id: product.productId, price, cards, types, extras });
    }
  }
  return out.sort((a, b) => b.id - a.id);
}

const TOURNAMENT = /^Official Tournament (Pack )?Vol|^(Official )?Store Tournament|^Winner Pack|^(Special )?Event Pack|^Tamer Battle Pack|Championship\b.*\b(Tamers|Event|Evolution) Pack/;
/** Prize packs from official tournaments. They are not sold and nobody has published the odds, so they have no price, only their cards. */
function buildTournamentPacks(lists, versions) {
  const key = (name) => plainName(name.replace(/Official|Pack|Digimon/g, '').replace(/Participa\w+/, 'Participation'));
  const sizes = new Map(lists.flatMap(({ products }) => products).filter((p) => TOURNAMENT.test(p.name) && !p.extendedData?.some((x) => x.name === 'Number'))
    .map((p) => [key(p.name), Number(/(\d+) cards? per pack|pack contains (\d+) card/i.exec(p.extendedData?.find((x) => x.name === 'Description')?.value ?? '')?.slice(1).find(Boolean) ?? 0)]));
  const packs = new Map();
  for (const v of versions) if (v.label && !v.foilOf && TOURNAMENT.test(v.label)) packs.set(v.label, [...(packs.get(v.label) ?? []), v]);
  return [...packs].map(([label, found]) => {
    const name = label.replace(/^Official (?=Store)/, '').replace(/Vol\.\s*/, 'Vol. ').replace(/Participant$/, 'Participation Pack').replace(/Winner$/, 'Winner Pack').replace(/^(Winner Pack) -(.+)-$/, '$1 $2');
    const cards = found.map((v) => [v.n, v.price ?? null, null, v.id]).sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true }));
    const perPack = sizes.get(key(label));
    const ids = found.map((v) => parseInt(v.key)).filter(Boolean); // versions that never had a price have none
    return { kind: 'TOUR', code: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), name, date: '', id: ids.length ? Math.min(...ids) : 0, ...(perPack && { perPack }), cards };
  }).sort((a, b) => b.id - a.id); // tcgcsv's numbers go up over time, so this is about newest first
}

// ---------- price changes ----------
function unpack(file, date, folder) {
  const programs = ['7z', 'C:/Program Files/7-Zip/7z.exe'];
  for (const program of programs) {
    try { return execFileSync(program, ['x', '-y', '-bd', `-o${folder}`, file, `${date}/63/*`], { stdio: 'ignore' }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  throw new Error('7-Zip is not installed');
}

/** All Digimon prices of one day in the past. If that day is missing, up to two days before it are tried. */
async function oldPrices(updated, days) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'old-prices-'));
  try {
    for (let back = 0; back < 3; back++) {
      const date = new Date(Date.parse(updated) - (days + back) * 864e5).toISOString().slice(0, 10);
      let res;
      try { res = await get(`${ARCHIVE}/prices-${date}.ppmd.7z`); } catch (e) { if (e.status === 404 || e.status === 403) continue; throw e; }
      const file = path.join(folder, 'day.7z');
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      unpack(file, date, folder);
      const root = path.join(folder, date, '63');
      const prices = new Map();
      for (const group of existsSync(root) ? await readdir(root) : []) {
        for (const p of JSON.parse(await readFile(path.join(root, group, 'prices'), 'utf8')).results) if (p.marketPrice > 0) prices.set(`${p.productId} ${p.subTypeName}`, p.marketPrice);
      }
      if (!prices.size) throw new Error(`the old prices of ${date} are empty`);
      return { date, prices };
    }
    throw new Error(`there are no old prices from ${days} days before`);
  } finally { await rm(folder, { recursive: true, force: true }); }
}

/** The cards whose price went up and down the most, in percent. One of the two prices must be at least the minimum, and neither under $1.
 * Otherwise cards going from 5 to 10 cents, and the commons of every new set, would fill the lists. */
export function biggestChanges(versions, { date, prices }, minimum) {
  const rows = [];
  for (const v of versions) {
    const before = prices.get(v.key);
    if (v.price && before && v.price !== before && Math.max(v.price, before) >= minimum && Math.min(v.price, before) >= KEEP_FROM) rows.push([v.n, v.name, v.price, before, v.id]);
  }
  const change = ([, , now, before]) => now / before;
  rows.sort((a, b) => change(b) - change(a) || a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  return { from: date, up: rows.filter((r) => change(r) > 1).slice(0, MOST), down: rows.filter((r) => change(r) < 1).slice(-MOST).reverse() };
}

/** Everything the page needs. If the old prices cannot be read, the previous changes are kept, and they carry their own dates. */
export async function buildEconomy({ updated, lists, versions, rarities, saved, warn }) {
  const { minimum } = JSON.parse(await readFile(path.join(ROOT, 'pullrates.json'), 'utf8'));
  let changes = saved?.changes ?? null;
  try {
    const found = { to: updated.slice(0, 10), periods: {} };
    for (const days of PERIODS) found.periods[days] = biggestChanges(versions, await oldPrices(updated, days), minimum);
    changes = found;
  } catch (e) { warn(`No new price changes: ${e.message}. ${changes ? 'The previous ones were kept.' : 'There are none yet.'}`); }
  let contents;
  try { contents = await contentLists(); } catch (e) {
    contents = savedLists(saved); // what is in a deck or box does not change
    warn(`No starter deck and LM lists from the wiki: ${e.message}. ${contents.size ? 'The previous ones were kept.' : 'There are none yet.'}`);
  }
  const decks = [...buildDecks(lists, versions, contents), ...buildLmBoxes(lists, versions, contents), ...buildPromoSets(lists, versions), ...buildTournamentPacks(lists, versions)];
  return { version: ECONOMY_VERSION, updated, changes, boxes: buildBoxes(lists, versions, rarities), decks };
}
