# Digimon Card Game Set Tracker

Shows every upcoming set with real card art and a slot for each card not revealed yet.

## Update the cards

Double-click **Update Cards.bat**. It downloads new reveals and opens the tracker. New sets appear on their own.

Needs [Node.js](https://nodejs.org) 20.11 or newer. There is nothing else to install.

**A card is out but not showing?** Save its picture in `manual/`, named with the card number (`BT28-045 Beelzemon.png`), and run the update again.

## Where the data comes from

| What | Source |
| --- | --- |
| Cards, pictures, set lists | [Digimon Card Game wiki](https://digimoncardgame.fandom.com), through its public API |
| Release dates, prices, set sizes | [Bandai's official site](https://world.digimoncard.com), once the product page is up |

## Change which sets show: `sets.json`

- `trackFrom`: the earliest release month to include. Set it to `"2026-12"` to add BT-27.
- `sets`: corrections for one set. Bandai's dates win over a `date` entered here.

```json
"BT-30": { "name": "Anniversary Set", "date": "2027-08-20", "total": 104 },
"ST-29": { "hide": true }
```

## Put it online for free (GitHub Pages)

1. Create a **public** GitHub repository and push this folder to its `main` branch.
2. In the repository, open Settings > Pages and set Source to **GitHub Actions**.
3. Open the Actions tab, choose **Update and publish**, and click **Run workflow**.

After that it checks for new cards once a day by itself, around 1:17 pm (UTC-4). You can press **Run workflow** from your phone for an immediate check, and upload files to `manual/` on the GitHub website.

- If the wiki blocks GitHub's servers, the run shows a warning and publishes the cards already saved. In that case run `Update Cards.bat` at home and push.
- GitHub pauses scheduled runs after 60 days without any change to the repository. The Actions tab has a button to resume them.
- Run `git pull` before changing files on your PC, because the site saves new cards to the repository too.
