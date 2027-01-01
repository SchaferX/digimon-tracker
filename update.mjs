// Refreshes data/cards.js and images/ from the Digimon Card Game wiki and Bandai's product pages.
// Run "Update Cards.bat", or: node update.mjs      No packages to install (Node 20+).
import { readFile, writeFile, mkdir, readdir, stat, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  ROOT, WIKI, PARSER_VERSION, RARITY_ORDER, warnings, warn, wiki, wikiPages, wikiImages, wikiFiles, inParallel, prefixOf,
  numberOf, earliest, parseDate, fields, parseRarities, officialInfo, parseCardRows, promoSources, cardFacts, extraFacts, cleanSetName,
  groupImages, englishPrints, addCardText, downloads, loadVersions, saveVersions, download, setSavedArt, saveImages,
} from './wiki.mjs';

const DATA_FILE = path.join(ROOT, 'data', 'cards.js');

// ---------- small helpers ----------
const idOf = (set, c) => (c.reprint ? `${set.code}/${c.n}` : c.n); // the same number can be in an LM pack and in the promo list
const inOrder = (a, b) => Boolean(a.reprint) - Boolean(b.reprint) || a.n.localeCompare(b.n, 'en', { numeric: true }); // an LM pack's new cards come first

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
    const before = oldCards.get(n);
    const card = { n, ...(row?.egg && { egg: true }), ...(row?.reprint && { reprint: true }) };
    if (f.name || f.name2 || row?.name || art?.main) {
      Object.assign(card, {
        ...cardFacts(n, f, row, pack),
        ...(sources.has(n) && { source: sources.get(n) }),
        revealed: earliest(before?.revealed, art?.first) ?? new Date().toISOString(),
        rev: p?.rev ?? null, pv: PARSER_VERSION,
      });
      if (!card.colors.length && row) card.colors = row.colors;
      Object.assign(card, extraFacts(f));
      if (art?.alts.length && !card.reprint) card.prints = englishPrints(f); // says which version each picture shows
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
  await loadVersions();
  let previous = null;
  if (existsSync(DATA_FILE)) previous = JSON.parse((await readFile(DATA_FILE, 'utf8')).replace(/^[^{]*/, '').replace(/;\s*$/, ''));
  const savedJson = JSON.stringify(previous?.sets); // taken now because the old sets are edited below
  const oldSets = new Map((previous?.sets ?? []).map((s) => [s.code, s]));
  const had = new Map([...oldSets.values()].flatMap((s) => s.cards.filter((c) => c.name).map((c) => [idOf(s, c), c])));
  setSavedArt(new Map([...oldSets.values()].flatMap((s) => s.cards.flatMap((c) => (c.manual ? [] : c.art ?? []))).map((a) => [a.key, a])));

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
  await saveVersions();
  if (reachedWiki) await writeFile(path.join(ROOT, 'data', 'checked.js'), `window.DCG_CHECKED = "${now}";\n`);

  const fresh = sets.flatMap((s) => s.cards.filter((c) => c.name && !had.has(idOf(s, c))));
  console.log(`\n${fresh.length} new card(s), ${downloads} picture(s) downloaded.`);
  for (const c of fresh.slice(0, 40)) console.log(`  + ${c.n}  ${c.name}`);
  if (warnings.length) console.log(`\n${warnings.length} warning(s), see above.`);
  if (!reachedWiki) process.exitCode = 1;
}

main().catch((e) => { console.error(`\nUpdate failed, nothing was changed: ${e.message}`); process.exitCode = 1; });
