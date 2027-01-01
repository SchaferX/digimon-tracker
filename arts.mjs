// Works out which picture shows which version of a card, such as the Alternate Art. Used by prices.mjs.
// The pictures come from the wiki and the versions from tcgcsv, and neither mentions the other. But the wiki numbers its pictures
// (_P1, _P2 ...) in the order of the printings on the card's page, which the card lists save as "prints": "BT-08,Alt,TE" is the set, the kind and the finish.
// So this only has to find out which printing is which version. What is not certain is left out, and the page says so.
// Mistakes are corrected by hand in artmatches.json.

const STAMPED = /^(Pre-release|Release event)\b/; // printings with a code like PRP-BT08
const LIKE_REGULAR = /^(Foil|Limited Foil|Revision Pack|Pre-release\b.*|Release event\b.*)$/; // the regular art with another finish, a stamp or corrected text. The wiki has its own picture of only some
const isSet = (code) => /^(BT|EX|ST|AD|RB)-?[\d.]+$/.test(code);

/** What a printing in a regular set is called: [kind of printing, name of the version] */
const RULES = [
  [/^(Alt|CR)$/i, /^(Alternate Art(?! with)|Textured Alternate)/],
  [/^SP$/i, /^(SP|Special Rare)\b|^Textured$/],
  [/^Pull$/i, /Rare Pull|^Textured$|^Alternate Art with/],
  [/^L[CURS]?R?$/, /^(Limited )?Foil$/],
  [/^Box$/i, /Box Topper|Box Promotion|Legend Pack|^(Extended|Full) Art$/],
];
const PLACES = [[/^TopAll$/, /Participa/], [/^Top32$/, /Finalist$/], [/^(1st|Top[12])$/, /Champion$/]];

/** The set that a name ends with, as in "Alternate Art, Dual Revolution". Null if there is none, and "?" if it is not one of ours. */
function setIn(label, setNames) {
  const [, rest] = /^[^,]+, (.+)$/.exec(label) ?? [];
  if (!rest) return null;
  const deck = /^Starter Deck (\d+)\b/.exec(rest)?.[1];
  if (deck) return `ST-${Number(deck)}`;
  return [...setNames].filter(([, name]) => rest.toLowerCase().includes(name.toLowerCase())).sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? '?';
}

/** True if a printing can only be this version, false if it cannot be, and null if the names do not say. */
function byRule([code, kind, finish], label, setNames) {
  if (STAMPED.test(label) || code.startsWith('PRP')) return STAMPED.test(label) && code.startsWith('PRP');
  const pack = /^LM-\d+/.exec(label)?.[0];
  if (/^LM-\d+$/.test(code) || pack) return pack === code;
  if (/^Revision Pack/.test(label) || code.startsWith('REV')) return /^Revision Pack/.test(label) && code.startsWith('REV');
  const gold = /^AD/.test(code) && /^GF/.test(finish);
  if (/^Gold Border/.test(label) || gold) return /^Gold Border/.test(label) && gold;

  const place = /\bTop \d+/.exec(label)?.[0].replace(' ', '');
  if (place) { // "2024 Evolution Cup Top 4" is TO-EC24-1,Top4
    if (isSet(code) || kind !== place) return false;
    return label.includes(`20${/^TO-[A-Z]+(\d\d)/i.exec(code)?.[1]} `) || null;
  }
  if (/^Parallel Rare/.test(label)) return /^ST/.test(code);
  const regionals = /^(\d{4}) (?:Regionals|Championship (?:Online|Offline) Regional)|^Regionals (\d\d)-(\d\d) Season (\d)/.exec(label);
  const event = /^TO-RE(\d{2})(?:(\d{2})-(\d))?-/.exec(code);
  if (regionals && event) {
    const same = regionals[1] ? regionals[1] === `20${event[1]}` && !event[2] : regionals[2] === event[1] && regionals[3] === event[2] && regionals[4] === event[3];
    return same && PLACES.some(([kinds, names]) => kinds.test(kind) && names.test(label));
  }
  if (/Winner( Pack)?$/.test(label) && kind === '1st') return true;
  if (/Participa/.test(label) && /^(1st|Top\d+)$/.test(kind)) return false;
  if (/Winner|Champion$|Finalist/.test(label) && kind === 'TopAll') return false;

  const rule = RULES.find(([kinds]) => kinds.test(kind));
  const isNamed = RULES.some(([, names]) => names.test(label));
  const set = setIn(label, setNames);
  const sameSet = set === null ? true : set === '?' ? null : set === code;
  if (!isSet(code)) return kind === 'Box' && rule[1].test(label) ? true : /^(Alternate Art|Reprint|SP|Rare Pull|Textured)\b/.test(label) ? false : null;
  if (rule) return rule[1].test(label) ? sameSet : isNamed || /Reprint/.test(label) ? false : null;
  if (/^(C|U|R|SR|UR|SEC|P)$/.test(kind)) { // printed again in a later set
    if (/Reprint/.test(label)) return /^RB/.test(code) !== /^Resurgence/.test(label) ? false : sameSet;
    return isNamed ? false : null;
  }
  return null;
}

/**
 * Lines up the numbered pictures with the printings after the first one, which is the regular card. Null if that is not possible.
 * Some printings have no picture of their own, because they look like the regular card. So if there are too many, those are left out, one kind after the other.
 */
function lineUp(pictures, prints) {
  const numbers = pictures.filter((p) => /^P[1-9]/.test(p));
  if (!numbers.length || !numbers.every((p, i) => p === `P${i + 1}`)) return null;
  const others = prints.slice(1);
  const stamped = ([code]) => code.startsWith('PRP'); // its picture is _P0, but a few are numbered
  const corrected = ([, , finish]) => /\bERA\b/.test(finish);
  const trophy = ([, , finish]) => /\bTR\b/.test(finish);
  const ways = [[stamped], ...(pictures.includes('P0') ? [] : [[]]), [stamped, corrected], [stamped, corrected, trophy]];
  const list = ways.map((skip) => others.filter((p) => !skip.some((test) => test(p)))).find((left) => left.length === numbers.length);
  if (list) return list.map((print, i) => ({ picture: numbers[i], print }));
  // More pictures than printings: the wiki does not list every prize card. Those come after the arts of the set itself, so the first ones are still right.
  const first = others.filter((p) => !stamped(p));
  const end = first.findIndex(([code]) => !isSet(code) || code !== prints[0][0]);
  return first.length < numbers.length ? first.slice(0, end < 0 ? first.length : end).map((print, i) => ({ picture: numbers[i], print })) : null;
}

/**
 * Adds the picture to each version in "prices", { number: { p, v: [[name, price, ID], ...] } }: "P1" for the picture BT8-012_P1, or "" if it looks like the regular card.
 * A version without one is not certain. "cards" are ours: [{ n, pictures: ["P0", "P1"], prints: ["BT-08,R,F", "BT-08,Alt,TE"] }].
 * Codes such as EP-4 (Event Pack 4) are learned from the cards where only one answer is possible, so new packs work by themselves.
 */
export function matchArts(prices, cards, setNames, corrections = {}) {
  const found = new Map(); // version -> picture
  const open = []; // for each card, the printings and versions that are not matched yet
  for (const { n, pictures, prints } of cards) {
    const all = prices[n]?.v ?? [];
    for (const v of all) v.length = Math.min(v.length, 3); // what an earlier run found
    const versions = all.filter(([label, , id]) => id && (!/f$/.test(id) || /^(Limited )?Foil$/.test(label))); // the foil of a special version is done at the end
    const before = versions.filter(([label]) => STAMPED.test(label));
    if (pictures.includes('P0') && before.length === 1) found.set(before[0], 'P0');
    const list = prints.map((p) => p.split(','));
    const left = lineUp(pictures, list) ?? [];
    // Some promos have no regular version. Then the first printing is one of the versions too.
    if (prices[n] && !('p' in prices[n]) && list.length) left.push({ picture: '', print: list[0] });
    if (left.length) open.push({ prints: left, versions: versions.filter((v) => !found.has(v)) });
  }

  const learned = new Map(); // "EP-4|Alt" -> Map(name of the version -> how often)
  const keyOf = ([code, kind]) => `${code}|${kind}`;
  const isLearned = (print, label) => {
    const names = learned.get(keyOf(print));
    const total = names ? [...names.values()].reduce((a, b) => a + b, 0) : 0;
    return total >= 2 && (names.get(label) ?? 0) >= total * 0.8;
  };
  const fits = (print, label) => byRule(print, label, setNames) ?? (isLearned(print, label) || null);
  const match = (card, p, v) => {
    found.set(v, p.picture);
    card.prints = card.prints.filter((x) => x !== p);
    card.versions = card.versions.filter((x) => x !== v);
    if (isSet(p.print[0])) return;
    const key = keyOf(p.print);
    if (!learned.has(key)) learned.set(key, new Map());
    learned.get(key).set(v[0], (learned.get(key).get(v[0]) ?? 0) + 1);
  };
  for (const onlyOneLeft of [false, true]) { // first what the names say, and then also what is the only possibility left
    for (let more = true; more; ) {
      more = false;
      for (const card of open) {
        for (const p of [...card.prints]) {
          // A version that can only be this printing, and no other version can only be this one
          const only = card.versions.filter(([label]) => { const fitting = card.prints.filter((x) => fits(x.print, label)); return fitting.length === 1 && fitting[0] === p; });
          if (only.length === 1) { match(card, p, only[0]); more = true; }
        }
        if (!onlyOneLeft || card.prints.length !== 1 || card.versions.length !== 1) continue;
        const [p, v] = [card.prints[0], card.versions[0]];
        if (fits(p.print, v[0]) === null) { match(card, p, v); more = true; }
      }
    }
  }

  for (const { n } of cards) {
    const all = prices[n]?.v ?? [];
    for (const v of all) {
      const base = /f$/.test(v[2] ?? '') && all.find(([, , id]) => `${id}f` === v[2]);
      const picture = corrections[n]?.[v[0]] ?? found.get(v) ?? found.get(base) ?? (LIKE_REGULAR.test(v[0]) ? '' : undefined);
      if (picture !== undefined) v[3] = picture;
    }
  }
}
