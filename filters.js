// Searching, filtering and sorting cards. Shared by the tracker (app.js) and the all cards page (database.js).
// Nothing here knows about the page it runs on.
const COLORS = { Red: '#e6002e', Blue: '#2a93d1', Yellow: '#f6d41b', Green: '#00a878', Black: '#5b6472', Purple: '#8b4fd8', White: '#f1f5f9' };

// Reading a card's text is slow with thousands of cards, so the result is kept.
const remember = (work) => { const done = new WeakMap(); return (c) => { if (!done.has(c)) done.set(c, work(c)); return done.get(c); }; };
const keywords = remember((c) => [...new Set((c.text ?? []).flatMap(([, text]) => [...text.matchAll(/<([^<>]+)>/g)]
  .map((m) => m[1].replace(/\(.*\)|\[.*\]/g, '').replace(/\s(up to )?[+-]? ?\d+/g, '').trim())).filter(Boolean))]); // "De-Digivolve 4" is "De-Digivolve"
const searchText = remember((c) => [c.n, c.name, c.jp, c.type, c.artist, c.source?.name, ...(c.traits ?? []), ...(c.text ?? []).flat()].filter(Boolean).join('\n').toLowerCase());
const oneOrNone = (v) => (v ? [v] : []);
const FACETS = {
  color: { label: 'Color', of: (c) => c.colors ?? [], order: Object.keys(COLORS) },
  type: { label: 'Type', of: (c) => (c.type === 'Dual' ? ['Digimon', 'Option', 'Dual'] : c.type === 'Ace' ? ['Digimon', 'Ace'] : oneOrNone(c.type)), order: ['Digi-Egg', 'Digimon', 'Tamer', 'Option', 'Dual', 'Ace'] },
  rarity: { label: 'Rarity', of: (c) => oneOrNone(c.rarity), order: ['C', 'U', 'R', 'SR', 'UR', 'SEC', 'P'] },
  level: { label: 'Level', of: (c) => oneOrNone(c.level), order: ['2', '3', '4', '5', '6', '7'] },
  alt: { label: 'Alternate art', of: (c) => (c.art?.length > 1 ? ['yes'] : []), names: { yes: 'Has alternate art' } },
  trait: { label: 'Trait', of: (c) => c.traits ?? [], search: 'traits' }, // "search" makes it a search field, for lists too long for buttons
  keyword: { label: 'Keyword', of: keywords, search: 'keywords' },
};
const RANGES = { cost: 'Play cost', dp: 'DP' };
const noFilters = () => ({ show: 'all', query: '', colorAll: false, ...Object.fromEntries(Object.keys(FACETS).map((k) => [k, []])), cost: [null, null], dp: [null, null] });

const facetOn = (f, k) => f[k].some((v) => v !== null);
const activeFilters = (f) => [...Object.keys(FACETS), ...Object.keys(RANGES)].filter((k) => facetOn(f, k));

/** Prepares a check for one set of filters. Much faster than preparing it again for every card. */
function matcher(f) {
  const q = f.query.trim().toLowerCase();
  const on = activeFilters(f).map((k) => {
    if (k in RANGES) {
      const [from, to] = [f[k][0] ?? -Infinity, f[k][1] ?? Infinity];
      return (c) => { const value = c[k] ? Number(c[k]) : NaN; return value >= from && value <= to; };
    }
    const { of } = FACETS[k];
    const picked = f[k];
    return k === 'color' && f.colorAll ? (c) => { const has = of(c); return picked.every((v) => has.includes(v)); } : (c) => of(c).some((v) => picked.includes(v));
  });
  return (c) => {
    if (c.name ? f.show === 'missing' : f.show === 'revealed' || on.length) return false; // an unrevealed card has no details to compare
    return on.every((check) => check(c)) && (!q || searchText(c).includes(q));
  };
}
const matches = (c, f) => matcher(f)(c);

// How many cards each choice of a filter gives, with all the other filters still applied.
function countChoices(cards, f, k) {
  const match = matcher(k === 'color' && f.colorAll ? f : { ...f, [k]: [] });
  const counts = new Map();
  for (const c of cards) if (match(c)) for (const v of new Set(FACETS[k].of(c))) counts.set(v, (counts.get(v) ?? 0) + 1);
  return counts;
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
    const known = new Set(cards.flatMap(FACETS[k].of));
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
