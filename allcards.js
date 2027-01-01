// Every released or revealed card, from data/database.js and data/cards.js. Shared by the all cards page and the economy page.
// Both lists become one. If a card is in both, the tracker's copy is used, because it is updated daily.
const SETS = new Map();
const addSet = (code, name, date) => { if (!SETS.has(code)) SETS.set(code, { code, name, date: date ?? null, cards: [] }); return SETS.get(code); };
const seen = new Set();
for (const s of window.DCG_DATA?.sets ?? []) {
  for (const c of s.cards) {
    if (!c.name || c.reprint) continue; // an LM reprint is one more picture of a card that is already here
    const set = s.kind === 'LM' ? addSet('LM', 'Limited cards') : addSet(s.code, s.name, s.date);
    set.cards.push({ ...c, id: c.n, set: set.code });
    seen.add(c.n);
  }
}
for (const s of window.DCG_DATABASE?.sets ?? []) {
  const set = addSet(s.code, s.name, s.date);
  for (const c of s.cards) {
    if (seen.has(c.n)) continue;
    const art = (c.art ?? []).map((a) => { const [file, v] = a.split('?'); return { file: `images/${file}`, v }; });
    set.cards.push({ ...c, id: c.n, set: s.code, colors: c.colors ?? [], traits: c.traits ?? [], art, source: c.source && { name: c.source } });
  }
}
const byNumber = (() => { const { compare } = new Intl.Collator('en', { numeric: true }); return (a, b) => compare(a.n, b.n); })();
for (const s of SETS.values()) s.cards.sort(byNumber);
// Promo and LM cards came out over many years, so they have no date and go last.
const oldestFirst = [...SETS.values()].sort((a, b) => !a.date - !b.date || (a.date ?? '').localeCompare(b.date ?? '') || a.code.localeCompare(b.code, 'en', { numeric: true }));
const dated = oldestFirst.filter((s) => s.date);
const undated = oldestFirst.filter((s) => !s.date);
const newestFirst = [...[...dated].reverse(), ...undated];
const CARDS = newestFirst.flatMap((s) => s.cards);
const byId = new Map(CARDS.map((c) => [c.id, c]));
/** One version of a card, such as its Alternate Art, as a card of its own with the ID "BT8-012~489123". "version" is "r" for the regular card, or an ID from data/prices.js. Undefined if the card is not in the list. */
function versionCard(n, version) {
  const id = `${n}~${version}`;
  if (!byId.has(id) && byId.has(n)) byId.set(id, { ...byId.get(n), id, version, versionName: versionLabel(n, version) });
  return byId.get(id);
}
const setName = (s) => (s.date ? `${s.code} ${s.name}` : s.name);
