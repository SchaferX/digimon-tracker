# Digimon Card Game Set Tracker

See what's been revealed in upcoming Digimon Card Game sets, and what's still missing. Look up any of the 4,600+ cards released so far, or keep track of the ones you own.

**[Open the tracker](https://schaferx.github.io/digimon-tracker/)** · **[Search all cards](https://schaferx.github.io/digimon-tracker/database.html)**

## What it does

### Set tracker

- **Full set grid:** every card number has a slot. Revealed cards show their art, and the rest stay empty, so you can see at a glance how much of a set is left.
- **Release timeline:** boosters, extra boosters, starter decks and LM packs (Limited Card Packs) by month, each with its reveal progress.
- **LM packs:** every card in the pack, with the new cards and the reprints in separate groups.
- **Promo cards:** one running list from P-245 on, showing which tournament pack each card comes from.
- **New cards stand out:** anything revealed in the last 3 days has a green border.
- **Card details:** click a card for its effects, stats, artist and any revealed alternate art.
- **Market prices:** each card's US market price, and the prices of its other versions such as alternate arts and reprints.
- **Search and filters:** look up a name, trait or effect, or filter by color, type, rarity, level, play cost, DP, trait, keyword or alternate art. Sort by number, reveal date, level, cost, DP or price.

### All cards

- **Every card released,** with its alternate arts, effects, digivolution costs, artist and market prices.
- **Pick one set, several or all of them,** then search and filter as in the tracker. You can also filter by form and by deck limit (banned or restricted), and sort by price.
- **Shareable:** link to a card ([#BT5-086](https://schaferx.github.io/digimon-tracker/database.html#BT5-086)), a set ([#BT-07](https://schaferx.github.io/digimon-tracker/database.html#BT-07)) or a filtered view ([#?color=Red&form=Hybrid](https://schaferx.github.io/digimon-tracker/database.html#?color=Red&form=Hybrid)).

### Economy

- **Buy the box, or buy singles?** For each booster set: what a sealed box costs today, what you would typically pull from it, and how many boxes are worth more than they cost. Pull rates are not published, so these are estimates, shown as a range. Type in what you pay for a box to see the result for your price.
- **Starter decks, LM packs and promo sets** are in the same list. Their contents are known, so their value is what the same cards cost as singles. Tournament prize packs are listed too, to show what their cards are worth. You can show one kind of set, or sort by the best value.
- **Most valuable cards:** every card and version in a set worth $2 or more, with its own picture and price.
- **Biggest price changes** over 1, 7 and 30 days.

### Collection

- **Keep track of the cards you own:** how many of each version, sorted into folders that look like your real deck boxes, binders and storage boxes. Put them in any order, see how full a deck is, and mark folders as for trade. Every version is shown with its own art and price. Add cards one by one, as a whole starter deck, or from a pasted list.
- **See what they are worth,** how that changes over time, and which cards you still need from each set. There is a wishlist too.
- **On all your devices:** a private code opens your collection on your phone or another computer. A view-only link shows it to friends.
- **Starting one needs an invite code,** because this is a small site for friends. It asks for no name, email or password. Only the cards, folders and daily totals are saved online, and you can delete them at any time.

### Updates and links

The site checks for new cards twice a day, updates prices once a day, and refreshes older cards once a week. You can link straight to a set or a card, for example [#BT-28](https://schaferx.github.io/digimon-tracker/#BT-28) or [#EX14-077](https://schaferx.github.io/digimon-tracker/#EX14-077). A reprint in an LM pack has its own link, such as [#LM-09/BT23-013](https://schaferx.github.io/digimon-tracker/#LM-09/BT23-013). Filters are part of the address too, so you can share a filtered view: [#BT-27?color=Red,Black&type=Tamer](https://schaferx.github.io/digimon-tracker/#BT-27?color=Red,Black&type=Tamer).

## Where the data comes from

- **Cards, text and pictures:** the [Digimon Card Game wiki](https://digimoncardgame.fandom.com), through its public API. Thank you to the editors who keep it up to date. Wiki text is available under CC BY-SA.
- **Release dates, prices and set sizes:** [Bandai's official site](https://world.digimoncard.com), once a set has a product page there.
- **Market prices:** [tcgcsv.com](https://tcgcsv.com), in US dollars, including its archive of past prices. Thank you for making them available.
- **Pull rates:** box and case counts from the Digimon Card Game wiki, and [InkSight's estimate](https://inksighttcg.com/digimon/guides/digimon-pull-rates.html). They are in `pullrates.json`.

Until Bandai confirms them, dates may come from the wiki or retailers, and set sizes are estimates. The tracker labels both. Check the official site before you buy anything.

## How it works

It's a static site in plain HTML, CSS and JavaScript, with no framework or build step. A Node.js script, `update.mjs`, collects the card data and pictures, and a small Python script, `compress.py`, shrinks new pictures. GitHub Actions runs both twice a day and publishes the result to GitHub Pages. A second script, `database.mjs`, does the same for all older cards once a week, and `prices.mjs` gets the market prices and the numbers for the economy page (`economy.mjs`) once a day. It also works out which picture shows which version of a card (`arts.mjs`). The pictures are not in this repository: `storage.mjs` uploads them to Cloudflare R2, and a small Cloudflare Worker (`worker/pictures.js`) serves them to the site. Collections are kept in the browser and synced through a second Worker (`worker/collections.js`) with a Cloudflare D1 database.

To run it on your own computer, install [Node.js](https://nodejs.org) 20.11 or newer, then:

```
git clone https://github.com/SchaferX/digimon-tracker.git
cd digimon-tracker
node update.mjs
```

The first update downloads every picture, so it takes a little longer. Then open `index.html` in a browser. On Windows, you can double-click `Update Cards.bat` to do both steps.

To shrink the pictures too, install [Python](https://www.python.org) and Pillow (`pip install pillow`), then run `python compress.py` after the update. This step is optional.

The all cards page works right away and loads its pictures from the site's online storage. To have them on your own computer too, run `node database.mjs`. That downloads about 8,700 pictures, so it takes about an hour. You can stop it and continue later.

`sets.json` controls which sets appear: `trackFrom` is the earliest release month, `promoFrom` is the first promo card, `prices` turns market prices on or off, and `sets` holds corrections for individual sets.

## Disclaimer

This is an unofficial, non-profit fan project, made just for fun to follow new card releases. It has no ads, sells nothing and makes no money. It is not affiliated with, endorsed by or sponsored by Bandai, Toei Animation or any other company or website.

Digimon, the Digimon Card Game, and all card names, text and images belong to their respective owners. © Akiyoshi Hongo, Toei Animation, Bandai.
