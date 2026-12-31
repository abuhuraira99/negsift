# Negsift

[![CI](https://github.com/abuhuraira99/negsift/actions/workflows/ci.yml/badge.svg)](https://github.com/abuhuraira99/negsift/actions/workflows/ci.yml)
[![Licence: AGPL-3.0](docs/images/badge-licence.svg)](LICENSE)
[![Node 22.18+](docs/images/badge-node.svg)](package.json)

You pay for every search. Some never buy. Negsift reads the reports of Amazon Ads, Walmart Connect, Google Ads and Microsoft Advertising, finds the searches that cost money without selling, and writes the files that switch them off.

**Run it live:** [on a report, on the front page](https://negsift.pages.dev/#run) · [the whole tool, with six demo shops](https://negsift.pages.dev/app/) · [what I build for ads teams](https://negsift.pages.dev/work/)

Nothing to install and no sign-up. Everything runs in your browser, and files stay on your computer.

![A search that never sells is reviewed, and its light goes out in the building](docs/images/demo.webp)

Every window in the building is a search somebody pays for. A lit one costs money. Approve a block and its light goes out.

## What it does

| Job                                                                                         | Open it live                                                 |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Review what to block, keep in one campaign, promote or rebid                                | [Review](https://negsift.pages.dev/app/?go=review)           |
| Give every campaign one step a week, see what was missed and where the month's budget ends  | [Scorecard](https://negsift.pages.dev/app/?go=scorecard)     |
| Say why ACOS changed: dearer clicks, fewer buyers or smaller orders                         | [Why it changed](https://negsift.pages.dev/app/?go=change)   |
| Check that sales tracking works: double counting, silent days, missing orders, wrong values | [Sales tracking](https://negsift.pages.dev/app/?go=tracking) |
| Look inside Performance Max: its searches, its negatives, and the spend that stays hidden   | [Performance Max](https://negsift.pages.dev/app/?go=pmax)    |
| Read Amazon's placement, product, impression share and budget reports together              | [Amazon reports](https://negsift.pages.dev/app/?go=amazon)   |
| See Meta ads beside the rest: tired ads, weak campaigns, sales claimed twice                | [Meta ads](https://negsift.pages.dev/app/?go=meta)           |
| Set ad spend against everything the shop sells, and work out what a new buyer costs         | [Shop and ads](https://negsift.pages.dev/app/?go=shop)       |
| See what each product leaves after its cost, fees and ads                                   | [Products](https://negsift.pages.dev/app/?go=profit)         |
| Write an audit with a 30-day plan, a fix list for Excel and a message for Slack             | [Audit](https://negsift.pages.dev/app/?go=audit)             |
| Compare equal periods before and after every change, and print the client report            | [Results](https://negsift.pages.dev/app/?go=results)         |

It never connects to an ad account. A person approves each change and uploads the file.

| Review                                                                               | Sales tracking                                                                          |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| ![One search with its evidence, and the building beside it](docs/images/review.webp) | ![Shop orders, Google Ads and Google Analytics on one chart](docs/images/tracking.webp) |

| Scorecard                                                                                   | Why ACOS changed                                                         |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| ![One step for each campaign, with a button to mark it as done](docs/images/scorecard.webp) | ![ACOS before and now, split into three causes](docs/images/change.webp) |

| Meta ads                                                                             | Shop and ads                                                    |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| ![An ad that is wearing out, and a verdict for each campaign](docs/images/meta.webp) | ![Weekly sales with the ad spend inside](docs/images/shop.webp) |

| Performance Max                                                              | Amazon reports                                                        |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| ![Spend with a search behind it, and the hidden part](docs/images/pmax.webp) | ![Things to fix, from placements to budgets](docs/images/amazon.webp) |

| Audit and 30-day plan                                 | Before and after                                                       |
| ----------------------------------------------------- | ---------------------------------------------------------------------- |
| ![The first page of an audit](docs/images/audit.webp) | ![Weekly spend before and after each change](docs/images/results.webp) |

| All clients                                                                     | At night                                                     |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| ![One building for each client, as tall as its queue](docs/images/clients.webp) | ![The review in night colours](docs/images/review-dark.webp) |

Also here: [the table view](docs/images/table.webp), [import](docs/images/import.webp), [upload files](docs/images/uploads.webp), [spend jumps](docs/images/jumps.webp), [the log](docs/images/log.webp), [on a phone](docs/images/review-phone.webp), an [audit as PDF](docs/images/audit.pdf) and a [client report as PDF](docs/images/client-report.pdf). The pictures show the demo shops.

## The problem

An ads manager at a small agency looks after 5 to 40 client accounts. Every week they download a report from each platform, clean it in Excel, and look for searches that cost money and never sold. They add negative keywords, change bids, and write the client report from memory. Three parts of this usually go wrong:

- **Deciding.** A rule such as "10 clicks and no order" ignores how often the client sells. At a 10% conversion rate, that happens about one time in three by luck.
- **Trusting the numbers.** When a second tag counts every sale again, every bid and every report built on it is wrong.
- **Following up.** The old report and the new one are rarely compared for each change.

Amazon also stops new reports on its old pages on 18 January 2027 and closes them on 31 January ([Amazon's notice](https://advertising.amazon.com/help/GK3JZZE5QLTF8U8A), checked 27 December 2026). Negsift reads both the old and the new exports.

## Files it works with

| Platform              | Reads                                                                                                                               | Writes                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Amazon Ads            | Search term reports, old and new; bulk files; placement, advertised product, purchased product, impression share and budget reports | Bulk file and undo file                                              |
| Walmart Connect       | Keyword and item keyword reports, bulk operations files                                                                             | Bulk file and undo file, negatives as a list to paste                |
| Google Ads            | Search terms, Performance Max search terms, campaigns, conversions by day, Ads Editor exports                                       | Ads Editor file and undo file, campaign negatives as a list to paste |
| Microsoft Advertising | Search term report, bulk downloads                                                                                                  | Bulk file and undo file                                              |
| Meta and the shop     | Ads Manager exports, Shopify orders, Google Analytics purchases, product costs                                                      | Audit, fix list, client report                                       |

Try it with [these files](apps/web/public/files). [google-ads-weekly-export.js](apps/web/public/files/google-ads-weekly-export.js) is a Google Ads script that fills a Google Sheet with all four Google exports. It only reads.

CSV, Excel and zipped files work. The platform, header row, encoding, currency and number format are found automatically, and columns you point out by hand are remembered. Lines that can't be read are listed with their row number and the reason.

## Run it yourself

You need [Node](https://nodejs.org) 22.18 or newer. There is nothing else to install.

```sh
git clone https://github.com/abuhuraira99/negsift.git
cd negsift
npm install
npm start
```

Open <http://localhost:5181/app/?sample> for the demo shops. Without `?sample` you can open an account and add your own clients.

`npm start` keeps its data in the `.data` folder. To use Postgres, copy `.env.example` to `.env` and set `DATABASE_URL`.

For the version that runs entirely in the browser:

```sh
npm run build
npm run preview -w @negsift/web    # http://localhost:5182
```

The folder `apps/web/dist/browser` is plain files. Any static host can serve it. In Windows PowerShell, write `npm.cmd` if scripts are blocked.

## For a team

The team version is in this repository: accounts, invitations, four roles, and each agency and client kept apart in Postgres. Analysts recommend, approvers approve, clients read their reports, and a log keeps who decided what, when and on which evidence.

I host it for agencies on request, or set it up on your server. Write to me on [WhatsApp](https://wa.me/923296247414), by [email](mailto:iamabuhuraira7@gmail.com?subject=Negsift) or on [LinkedIn](https://www.linkedin.com/in/abu-huraira-dev/).

## A week with it

1. Drop this week's reports on **Import**. The first time, also drop each account's bulk file, because Amazon, Walmart and Microsoft need their own IDs for some changes.
2. Look at **Checks**. If tracking has a fault, repair that first. Then do the steps on the **Scorecard**.
3. Go through **Review**. `A` approves, `R` rejects, `S` puts off, `U` undoes, `?` lists the rest.
4. Make the files on **Upload files**, upload them, and note the day. Start with a small file.
5. Next week, import the new reports. **Results** shows each change before and after.
6. Write the client's **Report**, add a note, and share it or save it as a PDF.

## How it is built

TypeScript throughout: React for the screens, Hono for the API, Postgres for the data. The API has no Node-only code, so the same server also runs in a browser worker on [PGlite](https://pglite.dev), which is Postgres compiled to WebAssembly.

```mermaid
flowchart LR
  A[Report files] --> B[formats<br/>read and check]
  S[Shop orders, Analytics,<br/>Amazon and Google reports] --> B
  B --> C[(Postgres<br/>or PGlite)]
  C --> D[engine<br/>judge the evidence]
  D --> E[Review queue]
  D --> K[Checks]
  K --> L[Audit and fix list]
  E --> L
  E -- a person approves --> F[formats<br/>write upload files]
  F -- a person uploads --> G[Ad platform]
  G -- next week's report --> A
  C --> H[Before and after,<br/>client report]
```

The first visit doesn't wait for that database. The first screens come from answers prepared when the site is built, and the database takes over behind them with the same rows.

```text
packages/engine    the analysis and the checks, with no files, network or clock
packages/formats   readers and writers for every file
packages/sample    the demo shops, and the scoring of the engine
packages/api       database, permissions, routes, audit
apps/web           screens, public pages, workers, Node server
docs               how it works, file formats, decisions
scripts            demo data, downloadable files, speed and picture scripts
```

- [Architecture, data flow, data model and review process](docs/architecture.md)
- [How decisions are made](docs/how-decisions-are-made.md)
- [File formats, with sources](docs/formats/README.md)
- [Speed with 500,000 rows](docs/measured/speed.md)
- [Security model](docs/security.md)
- [Decision records](docs/decisions/README.md)

## Tests

```sh
npm run check          # lint, types, and the unit, property, golden-file and API tests
npm run test:browser   # the weekly routine, the checks, the public pages and accessibility, in Chromium
```

The API tests also run on a real Postgres in CI. The separation tests try to reach another agency's data through every address and with SQL.

## Good to know

- Microsoft and Walmart don't publish the header row of their downloads, so the import screen asks you to look over the columns.
- Eight weeks of history work well. With less, it suggests less and keeps more searches on the watch list.
- In the browser version, only one tab can be open, and the data stays in that browser.
- Light is the default. The moon in the top bar switches to night colours and is remembered.

## Licence

[AGPL-3.0](LICENSE). You can use, change and host it. If you host a changed version for others, you have to publish your changes. For other terms, write to me.

Made by [Abu Huraira](https://github.com/abuhuraira99).

Amazon, Walmart, Google, Microsoft, Meta and Shopify are trademarks of their owners. Negsift is not connected to them, and their names only say which files it reads.
