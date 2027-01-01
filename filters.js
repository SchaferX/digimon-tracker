// Searching, filtering and sorting cards. Shared by the tracker (app.js) and the all cards page (database.js).
// Nothing here knows about the page it runs on.
const COLORS = { Red: '#e6002e', Blue: '#2a93d1', Yellow: '#f6d41b', Green: '#00a878', Black: '#5b6472', Purple: '#8b4fd8', White: '#f1f5f9' };

// Reading a card's text is slow with thousands of cards, so the result is kept.
const remember = (work) => { const done = new WeakMap(); return (c) => { if (!done.has(c)) done.set(c, work(c)); return done.get(c); }; };
const keywords = remember((c) => [...new Set((c.text ?? []).flatMap(([, text]) => [...text.matchAll(/<([^<>]+)>/g)]
  .map((m) => m[1].replace(/\(.*\)|\[.*\]/g, '').replace(/\s(up to )?[+-]? ?\d+/g, '').trim())).filter(Boolean))]); // "De-Digivolve 4" is "De-Digivolve"
/** Text as plain words with a space around them, so that "omnimon x antibody" finds "Omnimon (X Antibody)". */
const words = (text) => ` ${text.toLowerCase().replace(/['’]/g, '').replace(/[\0-\x2f\x3a-\x60\x7b-\xbf\u2000-\u206f\u3000-\u303f\u30fb\uff01-\uff0f\uff1a-\uff20]+/g, ' ').trim()} `; // a plain list of punctuation: \p{L} takes several times as long for all cards
const searchText = remember((c) => words([c.n, c.name, c.jp, c.type, ...(c.colors ?? []), c.level && `level ${c.level}`, c.artist, c.source?.name, c.versionName, ...(c.traits ?? []), ...(c.text ?? []).flat()].filter(Boolean).join('\n')));
/** More words to search, for what can change while the page is open. The collection page has the visitor's notes here. */
const moreText = { of: () => '' };
const hasWord = (c, word) => searchText(c).includes(word) || moreText.of(c).includes(word);
/** Prepares the search a little at a time while the browser has nothing to do, so that the first letter somebody types is not slow. */
function warmUp(cards, at = 0) {
  if (at < cards.length) setTimeout(() => { const end = performance.now() + 8; while (at < cards.length && performance.now() < end) searchText(cards[at++]); warmUp(cards, at); }, 30);
}
/** A card number without the zeros in front: "BT07-002" and "bt7-2" are both "bt7-2". */
const shortNumber = (n) => n.toLowerCase().replace(/(^[a-z]+|-)0+(?=\d)/g, '$1');
const ownNumber = remember((c) => shortNumber(c.n));

/** Prepares a search. Every word has to be somewhere on the card, in any order. Card numbers and sets can be written in different ways. */
function searcher(query) {
  const checks = [];
  const rest = query.toLowerCase()
    // BT7-002, bt07-2, BT-07-002, BT7 002 or P-35. While typing, "bt7-0" already finds BT7-001 and so on.
    .replace(/(?<![\p{L}\p{N}])([a-z]{1,4})-?(\d{1,2})(?:-(\d{1,3})|\s+(\d{2,3}))(?![\p{L}\p{N}])/gu, (_, kind, set, a, b) => {
      const number = shortNumber(`${kind}${set}-${a ?? b}`);
      const start = `${kind}${Number(set)}-${a ?? b}`;
      checks.push((c) => ownNumber(c) === number || c.n.toLowerCase().startsWith(start));
      return ' ';
    })
    // A set (BT-07, ex5), or a card without a set (P-35)
    .replace(/(?<![\p{L}\p{N}])([a-z]{1,4})(-?)(\d{1,3})(?![\p{L}\p{N}-])/gu, (all, kind, dash, n) => {
      if (kind === 'lv') return ` level ${n} `;
      const [set, number, word] = [`${kind}${Number(n)}-`, `${kind}-${Number(n)}`, words(all)];
      checks.push((c) => ownNumber(c).startsWith(set) || ownNumber(c) === number || c.n.toLowerCase().startsWith(all) || hasWord(c, word));
      return ' ';
    })
    .replace(/(?<![\p{L}\p{N}])(?:level|lv\.?)\s*(\d)(?![\p{L}\p{N}])/gu, (_, n) => {
      checks.push((c) => searchText(c).includes(` level ${n} `));
      return ' ';
    });
  // Numbers have to be a whole word, or "6" would find every "6000".
  for (const word of new Set(words(rest).split(' ').filter(Boolean))) checks.push((c) => hasWord(c, /^\d+$/.test(word) ? ` ${word} ` : word));
  return (c) => checks.every((check) => check(c));
}
const oneOrNone = (v) => (v ? [v] : []);
const FACETS = {
  color: { label: 'Color', of: (c) => c.colors ?? [], order: Object.keys(COLORS) },
  type: { label: 'Card type', of: (c) => (c.type === 'Dual' ? ['Digimon', 'Option', 'Dual'] : c.type === 'Ace' ? ['Digimon', 'Ace'] : oneOrNone(c.type)), order: ['Digi-Egg', 'Digimon', 'Tamer', 'Option', 'Dual', 'Ace'] },
  rarity: { label: 'Rarity', of: (c) => oneOrNone(c.rarity), order: ['C', 'U', 'R', 'SR', 'UR', 'SEC', 'P'], names: { C: 'Common (C)', U: 'Uncommon (U)', R: 'Rare (R)', SR: 'Super rare (SR)', UR: 'Ultimate rare (UR)', SEC: 'Secret rare (SEC)', P: 'Promo (P)' } },
  level: { label: 'Level', of: (c) => oneOrNone(c.level), order: ['2', '3', '4', '5', '6', '7'] },
  alt: { label: 'Alternate art', of: (c) => (c.art?.length > 1 ? ['yes'] : []), names: { yes: 'Has alternate art' } },
  trait: { label: 'Trait', of: (c) => c.traits ?? [], search: 'traits' }, // "search" makes it a search field, for lists too long for buttons
  keyword: { label: 'Keyword', of: keywords, search: 'keywords' },
};
const RANGES = { cost: 'Play cost', dp: 'DP' };
const noFilters = () => ({ show: 'all', query: '', colorAll: false, ...Object.fromEntries(Object.keys(FACETS).map((k) => [k, []])), cost: [null, null], dp: [null, null] });

const facetOn = (f, k) => f[k].some((v) => v !== null);
const activeFilters = (f) => [...Object.keys(FACETS), ...Object.keys(RANGES)].filter((k) => facetOn(f, k));

/** One check for each filter in use, as [name, check]. An unrevealed card has no details to compare, so it fails every filter except a search for its number. */
function checksOf(f) {
  const checks = activeFilters(f).map((k) => {
    if (k in RANGES) {
      const [from, to] = [f[k][0] ?? -Infinity, f[k][1] ?? Infinity];
      return [k, (c) => { const value = c[k] ? Number(c[k]) : NaN; return value >= from && value <= to; }];
    }
    const { of } = FACETS[k];
    const picked = f[k];
    return [k, k === 'color' && f.colorAll ? (c) => { const has = of(c); return picked.every((v) => has.includes(v)); } : (c) => of(c).some((v) => picked.includes(v))];
  });
  if (f.show !== 'all') checks.unshift(['show', (c) => Boolean(c.name) === (f.show === 'revealed')]);
  if (f.query.trim()) checks.push(['query', searcher(f.query)]); // the slowest one goes last
  return checks;
}
/** Prepares a check for one set of filters. Much faster than preparing it again for every card. */
function matcher(f) {
  const checks = checksOf(f);
  return (c) => checks.every(([, check]) => check(c));
}
const matches = (c, f) => matcher(f)(c);

/**
 * Counts everything the page wants to know in one go, because going through all cards once for each filter is slow on a phone.
 * "choices" = for each filter in "keys", how many cards each choice gives with all the other filters still applied.
 * "without" = how many cards there would be without one filter. Only filters that hide something are in it.
 */
function survey(cards, f, keys = []) {
  const checks = checksOf(f);
  const choices = new Map(keys.map((k) => [k, new Map()]));
  const without = new Map();
  const count = (c, k) => { const counts = choices.get(k); for (const v of new Set(FACETS[k].of(c))) counts.set(v, (counts.get(v) ?? 0) + 1); };
  let total = 0;
  for (const c of cards) {
    let failed = null;
    let fails = 0;
    for (const [k, check] of checks) if (!check(c)) { failed = k; if (++fails > 1) break; }
    if (!fails) { total++; for (const k of keys) count(c, k); }
    if (fails !== 1) continue;
    without.set(failed, (without.get(failed) ?? 0) + 1);
    if (choices.has(failed) && !(failed === 'color' && f.colorAll)) count(c, failed); // with "All of these", another color only narrows it down
  }
  for (const [k, n] of without) without.set(k, n + total);
  return { total, choices, without };
}

// Filters as the part of a link after "?", such as color=Red,Black&cost=3-7, and back again.
// Values from a link are only used if a card really has them.
function filtersToLink(f) {
  const safe = (v) => encodeURIComponent(v).replace(/[.!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`); // chat apps cut links at these
  const parts = activeFilters(f).map((k) => `${k}=${k in RANGES ? f[k].map((v) => v ?? 'any').join('-') : f[k].map(safe).join(',')}`);
  if (f.colorAll && f.color.length) parts.push('colors=all');
  if (f.show !== 'all') parts.unshift(`show=${f.show}`);
  if (f.query.trim()) parts.unshift(`q=${safe(f.query.trim())}`);
  return parts;
}
function readLink(text) {
  const params = new Map();
  for (const part of text.split('&')) {
    const [, key, value] = /^(\w+)=(.*)$/.exec(part) ?? [];
    if (key) params.set(key, decode(value));
  }
  return params;
}
function filtersFromLink(params, cards) {
  const f = noFilters();
  f.query = (params.get('q') ?? '').slice(0, 100);
  if (['revealed', 'missing'].includes(params.get('show'))) f.show = params.get('show');
  f.colorAll = params.get('colors') === 'all';
  for (const k of Object.keys(FACETS)) {
    if (!params.has(k)) continue;
    const known = new Set(FACETS[k].values ?? cards.flatMap(FACETS[k].of));
    f[k] = [...new Set(params.get(k).split(','))].filter((v) => known.has(v));
  }
  for (const k of Object.keys(RANGES)) {
    const found = /^(any|\d{1,6})-(any|\d{1,6})$/.exec(params.get(k) ?? '');
    if (!found) continue;
    f[k] = found.slice(1).map((v) => (v === 'any' ? null : Number(v)));
    if (f[k][0] !== null && f[k][1] !== null) f[k].sort((a, b) => a - b);
  }
  return f;
}
function decode(text) {
  try { return decodeURIComponent(text); } catch { return ''; }
}

// What to sort by when it is not simply a number on the card. NaN means the card has no such value.
const SORT_VALUES = { revealed: (c) => Date.parse(c.revealed) };
const HIGH_FIRST = ['revealed', 'price', 'worth']; // these start with the newest or highest

function sortCards(cards, key, desc) {
  if (key === 'number') return desc ? [...cards].reverse() : cards; // they already come in number order
  const value = SORT_VALUES[key] ?? ((c) => (c[key] ? Number(c[key]) : NaN));
  const values = new Map(cards.map((c) => [c, value(c)]));
  return [...cards].sort((a, b) => {
    const [x, y] = [values.get(a), values.get(b)];
    if (isNaN(x) || isNaN(y)) return isNaN(x) - isNaN(y); // cards without the value go last, in both directions
    return desc ? y - x : x - y;
  });
}
