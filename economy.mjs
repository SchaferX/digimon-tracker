// The numbers for the economy page: what a booster box is worth, and which prices changed the most. Used by prices.mjs.
import { readFile, writeFile, mkdtemp, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { ROOT, get } from './wiki.mjs';

export const ECONOMY_VERSION = 3; // raise this after changing what is saved, so the next run builds it again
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
      if (v.price >= KEEP_FROM) pulls[kind].cards.push([v.n, v.name, v.price]);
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
    if (v.price && before && v.price !== before && Math.max(v.price, before) >= minimum && Math.min(v.price, before) >= KEEP_FROM) rows.push([v.n, v.name, v.price, before]);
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
  return { version: ECONOMY_VERSION, updated, changes, boxes: buildBoxes(lists, versions, rarities) };
}
