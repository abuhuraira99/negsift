# Architecture

Negsift is four small packages and one app. Each package only knows about the ones before it.

| Package            | What it does                                                                    | What it may use                         |
| ------------------ | ------------------------------------------------------------------------------- | --------------------------------------- |
| `packages/engine`  | Money, dates, statistics, the analysis, the checks, rules, before and after     | Nothing. No files, no network, no clock |
| `packages/formats` | Reads reports and setup files, writes upload and undo files                     | The engine, `fflate`                    |
| `packages/sample`  | Builds the demo shops and their files, and scores the engine                    | The engine, the formats                 |
| `packages/api`     | Database schema, permissions, imports, decisions, exports, reports, HTTP routes | All of the above, Hono, Zod             |
| `apps/web`         | The screens, the landing page, two workers and the Node server                  | All of the above, React                 |

The engine can't read the clock or the network because the linter refuses it. That is what makes its answers repeatable.

## Two ways to run it

The API is a Hono app with no Node imports. The same code runs in a server process and in a browser worker.

```mermaid
flowchart LR
  subgraph browser["In the browser (the public version)"]
    UI1[Screens] -- messages --> W1[API worker]
    W1 --> PG1[(PGlite, kept in private files)]
    UI1 -- file --> I1[Import worker]
    I1 -- batches of rows --> UI1
  end
  subgraph server["On a server (teams)"]
    UI2[Screens] -- HTTPS --> N[Node process]
    N --> PG2[(Postgres, or a PGlite folder)]
    UI2 -- file --> I2[Import worker]
    I2 -- batches of rows --> UI2
  end
```

Files are always read in the visitor's own browser. The server receives rows, never the file, and checks every row again before storing it.

## From a report to a result

```mermaid
flowchart TD
  F[Report file] --> D{Platform and layout recognised?}
  D -- yes --> R[Read row by row]
  D -- no --> M[Person maps the columns, once per client] --> R
  R -- rejected rows, each with a reason --> X[Reject list]
  R -- accepted rows --> S[Stored out of sight]
  S --> O{Overlaps an earlier report?}
  O -- newest wins per day --> L[Live rows]
  O -- two totals overlap in part --> P[Person decides] --> L
  L --> A[Analysis of the last eight weeks]
  A --> Q[Review queue]
  A --> W[Watch list, protected searches, spend jumps]
  Q -- approved --> E[Upload file and undo file]
  E -- person uploads it and says when --> U[Uploaded]
  U -- next report arrives --> C[Before and after]
  C --> T[Client report]
```

## The checks and the audit

```mermaid
flowchart TD
  O[Shop orders] --> T{Same days,<br/>same counts?}
  G[Google Ads conversions] --> T
  N[Google Analytics purchases] --> T
  T --> F[Findings, each with its repair]
  P[Placements, products,<br/>impression share, budgets] --> V{Against the<br/>client's target}
  V --> F
  M[Google campaign report] --> H[Hidden Performance Max spend]
  Q[Review queue] --> U[Audit: plan for 30 days,<br/>fix list for Excel]
  F --> U
```

One file of each kind is kept per account, in the table `extras`. The checks are worked out when they are opened, so they always fit the newest report. Orders are stored without anything about the customer.

## The first visit

```mermaid
sequenceDiagram
  participant V as Visitor
  participant S as Screens
  participant P as Prepared answers
  participant D as Database worker
  V->>S: opens the demo
  S->>P: clients, queue, results
  P-->>S: at once
  S->>D: start, load the demo rows
  V->>S: approves a search
  S->>D: waits until ready, then stored
  D-->>S: ready, answers from here on
```

## The review process

```mermaid
stateDiagram-v2
  [*] --> Open: suggested
  Open --> Recommended: analyst
  Open --> Approved: approver
  Recommended --> Approved: approver
  Open --> Snoozed: later
  Snoozed --> Open: day reached
  Open --> Rejected: with a reason
  Rejected --> Open: spent twice as much since
  Approved --> Open: put back, or the goal changed
  Approved --> Exported: file made
  Exported --> Approved: file discarded
  Exported --> Uploaded: person says when
  Uploaded --> Rejected: undo file uploaded
  Open --> Gone: evidence no longer supports it
  Gone --> Open: evidence is back
```

Every arrow made by a person adds a line to the log. A new goal is checked against approvals that were not sent yet, and those it no longer supports go back to the queue. An undo file covers only what the first file added, change by change.

A changed bid rests for 28 days of new data before the same bid is judged again, because until then most of the evidence is from before the change.

## Data model

```mermaid
erDiagram
  AGENCIES ||--o{ MEMBERSHIPS : has
  USERS ||--o{ MEMBERSHIPS : has
  USERS ||--o{ SESSIONS : opens
  AGENCIES ||--o{ CLIENTS : has
  CLIENTS ||--o{ ACCOUNTS : has
  CLIENTS ||--o{ RULES : has
  CLIENTS ||--o{ MAPPINGS : remembers
  ACCOUNTS ||--o{ IMPORTS : receives
  IMPORTS ||--o{ FACTS : contains
  IMPORTS ||--o{ IMPORT_REJECTS : refused
  IMPORTS ||--o{ ENTITIES : "describes setup"
  CLIENTS ||--o{ EXTRAS : "checked with"
  CLIENTS ||--o{ SCORES : "steps done"
  CLIENTS ||--o{ RUNS : analysed
  ACCOUNTS ||--o{ SUGGESTIONS : about
  SUGGESTIONS ||--o{ EVENTS : "logged in"
  ACCOUNTS ||--o{ EXPORTS : for
  EXPORTS ||--o{ EXPORT_ITEMS : contains
  SUGGESTIONS ||--o{ EXPORT_ITEMS : sent
  CLIENTS ||--o{ REPORTS : gets
```

`facts` holds one row per report line. `hidden_by` names the import that replaced it, so removing an import brings the older rows back. An account has one currency, so amounts in two currencies never share a sum.

## Where things are

```text
packages/engine/src     analyse.ts is the way in; evidence.ts and stats.ts hold the model
packages/formats/src    platforms/ has one file per platform for reading and one for writing
packages/engine/src     checks.ts and growth.ts hold the checks and the scorecard, extras.ts the shape of their files
packages/sample/src     catalog.ts names the demo shops; world.ts and extras.ts build their data
packages/api/src        app.ts lists every route; schema.ts is the whole database
apps/web/src/app        one file per screen
apps/web/src/workers    the API worker and the import worker
apps/web/server.ts      the Node server
```
