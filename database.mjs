// Builds data/database.js, the list of every card that the tracker does not have, and downloads the pictures.
// Run: node database.mjs                     every set. It is safe to stop it and start it again.
//      node database.mjs BT-07 ST-1 LM P     only these sets, and the rest stays as it is
//      add --text                            no downloads: cards without a picture on this PC show none
// Then run: python compress.py
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  ROOT, PARSER_VERSION, RARITY_ORDER, warnings, warn, wiki, wikiPages, wikiImages, inParallel, prefixOf, numberOf, parseDate, fields,
  officialInfo, parseCardRows, promoSources, cardFacts, extraFacts, cleanSetName, groupImages, englishPrints, addCardText,
  loadVersions, saveVersions, hasPicture, pictureKey, download, downloads,
} from './wiki.mjs';

const DATA_FILE = path.join(ROOT, 'data', 'database.js');
const TRACKER_FILE = path.join(ROOT, 'data', 'cards.js');
const OWN_LISTS = { P: { code: 'PROMO', name: 'Promo cards' }, LM: { code: 'LM', name: 'Limited cards' } }; // not regular sets, so they have no page or date
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const readData = async (file) => JSON.parse((await readFile(file, 'utf8')).replace(/^[^{]*/, '').replace(/;\s*$/, ''));
const byNumber = (a, b) => a.n.localeCompare(b.n, 'en', { numeric: true });

/** "- 29th January 2021 (EN)<br>- 12th February 2021 (NA)" -> 2021-01-29. Older set pages list one date for each region. */
function englishDate(text) {
  const lines = (text ?? '').split(/<br\s*\/?>|\n/i).filter((l) => !/pre-?release/i.test(l));
  const line = lines.find((l) => /\((EN|EU|English|World|Global)\b/i.test(l)) ?? (lines.length === 1 && !/\((JP|CH|KR)\b/i.test(lines[0]) ? lines[0] : null);
  const m = /(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,})\.?,?\s+(\d{4})/.exec(line ?? '');
  const month = m && MONTHS[m[2].slice(0, 3).toLowerCase()];
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : parseDate(line);
}

async function cardNumbers(prefix) {
  const out = [];
  let cont = {};
  do {
    const r = await wiki({ action: 'query', list: 'allpages', apprefix: `${prefix}-`, apfilterredir: 'nonredirects', aplimit: '500', ...cont });
    out.push(...r.query.allpages.map((p) => p.title));
    cont = r.continue;
  } while (cont);
  return out.filter((n) => new RegExp(`^${prefix}-\\d{2,3}$`).test(n)); // LM-001 is a card, LM-01: ... is a pack
}

/** A picture is saved as one short piece of text: "BT7-002_P1.webp?20220304120000". */
const artText = (a) => `${a.file.replace('images/', '')}?${a.v}`;
const artVersion = (text) => text.split('?')[1];

/**
 * What to take from a set's list instead of the card's own page. Checked against the pictures of 36 cards where the two disagree:
 * the page is right about levels, and about rarity when it is written in lowercase (the older pages). Newer pages are often wrong about rarity.
 * Starter deck lists have other columns, so anything that is not a level or a rarity is ignored.
 */
function listFacts(row, f) {
  if (!row) return null;
  const level = /^\d/.test(f.level ?? '') || !/^[2-7]$/.test(row.level) ? null : row.level;
  const rarity = /^[a-z]+$/.test(f.rarity ?? '') || !RARITY_ORDER.includes(row.rarity?.toUpperCase()) ? null : row.rarity;
  return { ...row, level, rarity };
}

/** Reads one set. The pictures still have to be fetched: each card gets a hidden list of the ones it should have. */
async function readSet({ code, title }, titles, tracked, old) {
  const own = OWN_LISTS[code];
  const prefix = own ? code : prefixOf(code);
  const numbers = (await cardNumbers(prefix)).filter((n) => !tracked.has(n));
  const page = title ? (await wikiPages([title])).get(title) : null;
  const pages = numbers.length ? await wikiPages(numbers) : new Map();
  const files = numbers.length ? groupImages(await wikiImages(`${prefix}-`)) : new Map();
  const rows = page ? parseCardRows(page.text) : new Map();
  const sources = own ? await promoSources(pages, titles) : new Map();
  const info = page ? fields(page.text) : {};
  const before = new Map((old?.cards ?? []).map((c) => [c.n, c]));

  const cards = [];
  const needText = [];
  for (const n of numbers) {
    const p = pages.get(n);
    const f = p ? fields(p.text) : {};
    if (!f.name) continue; // a placeholder page for a card that is not revealed
    const art = files.get(n);
    const card = { n, ...cardFacts(n, f, listFacts(rows.get(n), f)), ...(sources.has(n) && { source: sources.get(n).name }), ...extraFacts(f), rev: p.rev, ...(art?.alts.length && { prints: englishPrints(f) }), text: [], art: [] };
    const saved = before.get(n);
    if (saved && saved.rev === p.rev && saved.pv === PARSER_VERSION) card.text = saved.text ?? []; else needText.push([card, f]);
    Object.defineProperty(card, 'wanted', { value: art ? [art.main, ...art.alts].filter(Boolean) : [] }); // not saved
    Object.defineProperty(card, 'saved', { value: saved?.art ?? [] });
    cards.push(card);
  }
  await addCardText(needText, 25);
  const have = new Set(cards.map((c) => c.n));
  for (const c of before.values()) if (!have.has(c.n) && !tracked.has(c.n)) { warn(`${c.n} is not on the wiki any more, so the saved card was kept`); cards.push(c); }

  // Some sets came out in English only as part of a combined box, such as "BT18-19: Special Booster Ver.2.0". Their own pages give the Japanese date.
  const n = /^BT-(\d+)$/.exec(code)?.[1];
  const boxes = [...titles.values()].filter((t) => { const [, from, to] = /^BT(\d+)-(\d+): /.exec(t) ?? []; return Number(n) >= Number(from) && Number(n) <= Number(to); });
  const boxPages = boxes.length ? await wikiPages(boxes) : new Map();
  const dates = boxes.length ? (await Promise.all(boxes.map((t) => releaseDate(fields(boxPages.get(t)?.text ?? ''))))).filter(Boolean).sort() : cards.length && page ? [await releaseDate(info)] : [];
  // The page title is used because the name inside the page is sometimes copied from another set (EX-10, BT-19).
  return { code: own?.code ?? code, name: own?.name ?? cleanSetName(title?.split(':')[1]), date: dates[0] ?? old?.date ?? null, cards: cards.sort(byNumber) };
}

/** Bandai's date first, then the wiki's, like the tracker. */
async function releaseDate(info) {
  const url = /https:\/\/world\.digimoncard\.com\/[^\s\]]+/.exec(info.official_link ?? '')?.[0];
  return (url && (await officialInfo(url))?.date) || englishDate(info.release_date);
}

/** Uses what is saved or already on this PC. With "fetch" it also downloads what is missing. */
async function addPictures(cards, fetchMissing) {
  let done = 0;
  await inParallel(cards.filter((c) => c.wanted), async (card) => {
    const art = [];
    for (const file of card.wanted) {
      const key = pictureKey(file);
      const version = file.timestamp.replace(/\D/g, '');
      const saved = card.saved.find((a) => a.startsWith(`${key}.`));
      const before = saved && { file: `images/${saved.split('?')[0]}`, v: artVersion(saved), ...(artVersion(saved) === version && { source: `${file.name}@${version}` }) };
      const img = fetchMissing ? await download(file, key, 430, before) : hasPicture(file, key) ?? before;
      if (img) art.push(artText(img));
    }
    card.art = art;
    if (fetchMissing && ++done % 100 === 0) { await saveVersions(); console.log(`  pictures for ${done} of ${cards.length} cards`); }
  }, 4);
}

/** One line for each card, without empty fields, so the file stays small. */
async function save(sets) {
  const line = (c) => JSON.stringify(Object.fromEntries(Object.entries(c).filter(([k, v]) => k !== 'pv' && v !== null && v !== undefined && !(Array.isArray(v) && !v.length))));
  const text = `window.DCG_DATABASE = {"pv":${PARSER_VERSION},"sets":[\n${sets.map(({ cards, ...s }) => `${JSON.stringify(s).slice(0, -1)},"cards":[\n${cards.map(line).join(',\n')}\n]}`).join(',\n')}\n]};\n`;
  if (existsSync(DATA_FILE) && (await readFile(DATA_FILE, 'utf8')).replace(/\r/g, '') === text) return false;
  await writeFile(DATA_FILE + '.tmp', text);
  await rename(DATA_FILE + '.tmp', DATA_FILE);
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.filter((a) => !a.startsWith('--')).map((a) => a.toUpperCase());
  await mkdir(path.join(ROOT, 'images'), { recursive: true });
  await loadVersions();
  const tracker = await readData(TRACKER_FILE);
  const tracked = new Set(tracker.sets.flatMap((s) => s.cards.filter((c) => c.name && !c.reprint).map((c) => c.n)));
  const previous = existsSync(DATA_FILE) ? await readData(DATA_FILE) : { sets: [] };
  const oldSets = new Map(previous.sets.map((s) => [s.code, { ...s, cards: s.cards.map((c) => Object.defineProperty(c, 'pv', { value: previous.pv })) }]));

  const links = (await wikiPages(['Template:CardTable/setLinks'])).get('Template:CardTable/setLinks')?.text ?? '';
  const titles = new Map();
  for (const [, code, title] of links.matchAll(/^\|([^=\n]+)=\[\[([^\]|\n]+)/gm)) if (!titles.has(code)) titles.set(code, title);
  const all = [...[...titles].filter(([code]) => /^(BT|EX|ST|AD|RB)-\d{1,2}$/.test(code)).map(([code, title]) => ({ code, title })), { code: 'P' }, { code: 'LM' }];
  if (all.length < 40) throw new Error('the list of sets on the wiki looks wrong');
  const unknown = only.filter((code) => !all.some((s) => s.code === code));
  if (unknown.length) throw new Error(`unknown set: ${unknown.join(', ')}. Write them like BT-07, ST-1, LM or P`);

  console.log('Reading cards...');
  await inParallel(only.length ? all.filter((s) => only.includes(s.code)) : all, async (s) => {
    const code = OWN_LISTS[s.code]?.code ?? s.code;
    try {
      const set = await readSet(s, titles, tracked, oldSets.get(code));
      if (set.cards.length) oldSets.set(code, set); else oldSets.delete(code);
      if (set.cards.length) console.log(`  ${code.padEnd(6)} ${String(set.cards.length).padStart(3)} cards  ${set.date ?? 'no date   '}  ${set.name}`);
    } catch (e) { warn(`${code} was not updated: ${e.message}`); }
  }, 3);
  // Cards that the tracker has picked up since the last run
  const sets = [...oldSets.values()].map((s) => ({ ...s, cards: s.cards.filter((c) => !tracked.has(c.n)) })).filter((s) => s.cards.length)
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.code.localeCompare(b.code, 'en', { numeric: true }));

  const cards = sets.flatMap((s) => s.cards);
  await addPictures(cards, false);
  let changed = await save(sets); // the text is safe from here on, even if the downloads are stopped
  if (!args.includes('--text')) {
    console.log('Downloading pictures...');
    await addPictures(cards, true);
    changed = (await save(sets)) || changed;
  }
  await saveVersions();
  console.log(`\n${cards.length} cards, ${cards.reduce((sum, c) => sum + (c.art?.length ?? 0), 0)} pictures, ${downloads} downloaded. The list ${changed ? 'was updated' : 'did not change'}.`);
  if (warnings.length) { console.log(`${warnings.length} warning(s), see above.`); process.exitCode = 1; }
}

main().catch((e) => { console.error(`\nThe database was not updated: ${e.message}`); process.exitCode = 2; }); // 1 means done, with warnings
