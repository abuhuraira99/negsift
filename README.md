# Negsift

[![CI](https://github.com/abuhuraira99/negsift/actions/workflows/ci.yml/badge.svg)](https://github.com/abuhuraira99/negsift/actions/workflows/ci.yml)
[![Licence: AGPL-3.0](https://img.shields.io/badge/licence-AGPL--3.0-17130a)](LICENSE)
[![Node 22.18+](https://img.shields.io/badge/node-22.18%2B-17130a)](package.json)

Negsift reads search term reports from Amazon Ads, Walmart Connect, Google Ads and Microsoft Advertising. It ranks what to block, promote or rebid, shows how sure it is, and writes the files you upload and the report your client reads.

**[Open the sample workspace](https://negsift.pages.dev/app/)**. It runs in your browser with invented data, without an account.

![The review queue: a suggestion to block a search, with its weekly cost, the reason and the evidence](docs/images/demo.webp)

## The problem

An ads manager at a small agency looks after 5 to 40 client accounts. Every week they download a search term report from each platform, clean it in Excel, and look for searches that cost money and never sold. They add negative keywords, change bids, and write the client report from memory. The decisions are rarely written down, so nobody can say later whether a change worked.

Two parts of this are usually done badly:

- **Deciding.** A rule such as "10 clicks and no order" ignores how often the client sells. At a 10% conversion rate, that happens about one time in three by luck.
- **Following up.** The old report and the new one are rarely compared for each change.

Amazon also stops new reports on its old pages on 18 January 2027 and closes them on 31 January ([Amazon's notice](https://advertising.amazon.com/help/GK3JZZE5QLTF8U8A), checked 27 December 2026). Negsift reads both the old and the new export.

## What it does

- **Imports** CSV, Excel and zipped reports. It finds the platform, header row, encoding, currency and number format by itself, and remembers columns you map by hand. Lines it can't read are listed with their row number and the reason.
- **Judges** each search against that client's own margin and order history. Thin data goes to a watch list with the number of clicks that would settle it.
- **Protects** brand names and any search you mark, typos included.
- **Reviews** by keyboard. Approve, reject with a reason, put off, edit or undo. Pick a batch in the table. Open any number down to the file and row it came from.
- **Writes** one upload file per ad account, checked against that platform's rules, with an undo file where the platform allows it.
- **Compares** equal periods before and after each change.
- **Reports** to the client as a web page or a PDF with your logo.
- **Records** who decided what, when and on which evidence, in a log that shows tampering.

It never connects to an ad account. A person approves each change and uploads the file.

| Review in a table                                       | After the upload                                                       |
| ------------------------------------------------------- | ---------------------------------------------------------------------- |
| ![All suggestions in one table](docs/images/table.webp) | ![Weekly spend before and after each change](docs/images/results.webp) |

| Import                                                                     | Upload file                                                     |
| -------------------------------------------------------------------------- | --------------------------------------------------------------- |
| ![A dropped report, recognised, with its columns](docs/images/import.webp) | ![What will change in the ad account](docs/images/uploads.webp) |

| Client report                                 | Dark theme                                                          |
| --------------------------------------------- | ------------------------------------------------------------------- |
| ![The client report](docs/images/report.webp) | ![The review queue in the dark theme](docs/images/review-dark.webp) |

A full [client report as PDF](docs/images/sample-report.pdf) is in the docs. All pictures show invented sample data.

## Run it yourself

You need [Node](https://nodejs.org) 22.18 or newer. There is nothing else to install.

```sh
git clone https://github.com/abuhuraira99/negsift.git
cd negsift
npm install
npm start
```

Open <http://localhost:5181/app/?sample> for a workspace with six invented shops and ten weeks of reports. Without `?sample` you can open an account and add your own clients.

`npm start` keeps its data in the `.data` folder. To use Postgres, copy `.env.example` to `.env` and set `DATABASE_URL`.

For the version that runs entirely in the browser:

```sh
npm run build
npm run preview -w @negsift/web    # http://localhost:5182
```

The folder `apps/web/dist/browser` is plain files. Any static host can serve it.

In Windows PowerShell, write `npm.cmd` if scripts are blocked.

## A week with it

1. Drop this week's reports on **Import**. The first time, also drop each account's bulk file, because Amazon, Walmart and Microsoft need their own IDs for some changes.
2. Go through **Review**. `A` approves, `R` rejects, `S` puts off, `U` undoes, `?` lists the rest.
3. Make the files on **Upload files**, upload them, and note the day.
4. Next week, import the new reports. **Results** shows each change before and after.
5. Write the client's **Report**, add a note, and share it or save it as a PDF.

## How well it works

Measured on 520 invented ad accounts with planted problems and hidden true order rates. None were used while building the engine.

| Way of choosing what to block | Planted waste found | Searches it would block | Blocked by mistake |
| ----------------------------- | ------------------: | ----------------------: | -----------------: |
| Negsift                       |               66.4% |                   2,686 |               2.6% |
| 20 clicks and no order        |               84.5% |                   8,496 |              27.8% |
| 10 clicks and no order        |               84.5% |                  21,911 |              31.9% |

The click limits find more waste and block many good searches with it. With only two weeks of history, Negsift finds 5%. [All accuracy figures](docs/measured/accuracy.md), including the weak ones, and [speed with 500,000 rows](docs/measured/speed.md).

## How it is built

TypeScript throughout: React for the screens, Hono for the API, Postgres for the data. The API has no Node-only code, so the same server also runs in a browser worker on [PGlite](https://pglite.dev), which is Postgres compiled to WebAssembly. That is how the sample opens without a server.

```mermaid
flowchart LR
  A[Report files] --> B[formats<br/>read and check]
  B --> C[(Postgres<br/>or PGlite)]
  C --> D[engine<br/>judge the evidence]
  D --> E[Review queue]
  E -- a person approves --> F[formats<br/>write upload files]
  F -- a person uploads --> G[Ad platform]
  G -- next week's report --> A
  C --> H[Before and after,<br/>client report]
```

```text
packages/engine    the analysis, with no files, network or clock
packages/formats   readers and writers for the four platforms
packages/sample    invented accounts with planted problems, and the scoring
packages/api       database, permissions, routes
apps/web           screens, landing page, workers, Node server
docs               how it works, file formats, measurements, decisions
scripts            accuracy, speed and picture scripts
```

- [Architecture, data flow, data model and review process](docs/architecture.md)
- [How decisions are made](docs/how-decisions-are-made.md)
- [File formats, with sources](docs/formats/README.md)
- [Security model](docs/security.md)
- [Decision records](docs/decisions/README.md)

## Tests

```sh
npm run check          # lint, types, over 200 unit, property, golden-file and API tests
npm run test:browser   # the whole weekly routine and accessibility, in Chromium
npm run accuracy       # scores the engine again
```

The API tests also run on a real Postgres in CI. The separation tests try to reach another agency's data through every address and with SQL.

## Limits

- No upload file was tested on a live ad account. The files follow each platform's documentation. Start with a small one.
- Accuracy was measured on invented accounts. Real ones will differ.
- Microsoft and Walmart don't publish the exact header row of their downloads, so the import screen asks you to look over the columns.
- Walmart has no upload format for negative keywords. You get a list to paste.
- It judges search terms only. It doesn't see placements, budgets, audiences or product pages.
- In the browser version, only one tab can be open, and the data stays in that browser.

## Licence

[AGPL-3.0](LICENSE). You can use, change and host it. If you host a changed version for others, you have to publish your changes.

Made by [Abu Huraira](https://github.com/abuhuraira99).

Amazon, Walmart, Google and Microsoft are trademarks of their owners. Negsift is not connected to them, and their names only say which files it reads.
