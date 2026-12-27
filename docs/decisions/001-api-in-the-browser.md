# 1. Run the API in the browser

27 December 2026

**Situation.** The sample has to open in one click, without an account, on free hosting. A free server sleeps, limits upload size and shares one database between strangers.

**Decision.** The API has no Node imports, so the same app runs in a web worker with a database in the browser. The public site is plain files.

**What it costs.** The first visit downloads about 6 MB for the database engine. Only one tab can be open at a time. Data stays in that browser and isn't backed up.

**What it gives.** No running costs, no waiting for a server to wake, and nothing a visitor imports leaves their computer. Teams run the same code on a server.
