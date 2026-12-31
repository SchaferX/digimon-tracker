// The all cards page. It loads data/database.js, and data/cards.js for the cards that the tracker follows. The list itself is in cardlist.js.
// Without a search or filter, the page starts empty.
const state = listState();
const pool = () => CARDS;
const choosePool = pool;
const drawn = () => {};
const isStart = nothingAsked;

function renderPage() {
  $('count').textContent = `${number(CARDS.length)} cards from ${SETS.size} sets`;
  $('cards').innerHTML = listHtml();
  renderGrid();
}

const tile = (c) => cardTile(c, `<span class="extra">${moreArt(c)}${esc(c.rarity)}</span>`);
function startScreen() {
  const newest = dated.filter((s) => s.date <= today).at(-1);
  return `<strong>Search for a card, or choose a set</strong>You can also start with one of these.
    <p class="start">${newest ? `<button data-pickset="${newest.code}">Newest set: ${esc(setName(newest))}</button>` : ''}<button data-all>All ${number(CARDS.length)} cards</button></p>`;
}
const nothingFound = () => '<strong>No cards match</strong>Try a different search, or clear the filters.';
const cardWord = (n) => (n === 1 ? 'card' : 'cards');
const pageClick = () => false;
const pageLink = () => [];
const readPageLink = () => {};

if (CARDS.length) fromHash(); else $('cards').innerHTML = '<div class="empty"><strong>No card data yet</strong>Run “node database.mjs” in the tracker folder, then reload this page.</div>';
