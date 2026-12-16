# Digimon Card Game Set Tracker

See what's been revealed in upcoming Digimon Card Game sets, and what's still missing.

**[Open the tracker](https://schaferx.github.io/digimon-tracker/)**

## What it does

- **Full set grid:** every card number has a slot. Revealed cards show their art, and the rest stay empty, so you can see at a glance how much of a set is left.
- **Release timeline:** boosters, extra boosters, starter decks and LM packs (Limited Card Packs) by month, each with its reveal progress.
- **LM packs:** every card in the pack, with the new cards and the reprints in separate groups.
- **Promo cards:** one running list from P-245 on, showing which tournament pack each card comes from.
- **New cards stand out:** anything revealed in the last 3 days has a green border.
- **Card details:** click a card for its effects, stats, artist and any revealed alternate art.
- **Search and filters:** look up a name, trait or effect, or filter by color, type, rarity, level, play cost, DP, trait, keyword or alternate art. Search one set or all of them at once.

The site checks for new cards once a day. You can link straight to a set or a card, for example [#BT-28](https://schaferx.github.io/digimon-tracker/#BT-28) or [#EX14-077](https://schaferx.github.io/digimon-tracker/#EX14-077). A reprint in an LM pack has its own link, such as [#LM-09/BT23-013](https://schaferx.github.io/digimon-tracker/#LM-09/BT23-013). Filters are part of the address too, so you can share a filtered view: [#BT-27?color=Red,Black&type=Tamer](https://schaferx.github.io/digimon-tracker/#BT-27?color=Red,Black&type=Tamer).

## Where the data comes from

- **Cards, text and pictures:** the [Digimon Card Game wiki](https://digimoncardgame.fandom.com), through its public API. Thank you to the editors who keep it up to date. Wiki text is available under CC BY-SA.
- **Release dates, prices and set sizes:** [Bandai's official site](https://world.digimoncard.com), once a set has a product page there.

Until Bandai confirms them, dates may come from the wiki or retailers, and set sizes are estimates. The tracker labels both. Check the official site before you buy anything.

## How it works

It's a static site in plain HTML, CSS and JavaScript, with no framework or build step. A Node.js script, `update.mjs`, collects the card data and pictures, and a small Python script, `compress.py`, shrinks new pictures. GitHub Actions runs both daily and publishes the result to GitHub Pages. The pictures are not in this repository: `storage.mjs` uploads them to Cloudflare R2, and a small Cloudflare Worker (`worker/pictures.js`) serves them to the site.

To run it on your own computer, install [Node.js](https://nodejs.org) 20.11 or newer, then:

```
git clone https://github.com/SchaferX/digimon-tracker.git
cd digimon-tracker
node update.mjs
```

The first update downloads every picture, so it takes a little longer. Then open `index.html` in a browser. On Windows, you can double-click `Update Cards.bat` to do both steps.

To shrink the pictures too, install [Python](https://www.python.org) and Pillow (`pip install pillow`), then run `python compress.py` after the update. This step is optional.

`sets.json` controls which sets appear: `trackFrom` is the earliest release month, `promoFrom` is the first promo card, and `sets` holds corrections for individual sets.

## Disclaimer

This is an unofficial, non-profit fan project, made just for fun to follow new card releases. It has no ads, sells nothing and makes no money. It is not affiliated with, endorsed by or sponsored by Bandai, Toei Animation or any other company or website.

Digimon, the Digimon Card Game, and all card names, text and images belong to their respective owners. © Akiyoshi Hongo, Toei Animation, Bandai.
