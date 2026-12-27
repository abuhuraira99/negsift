# 1. Run the API in the browser

27 December 2026

**Situation.** The sample has to open in one click, without an account, on free hosting. A free server sleeps, limits upload size and shares one database between strangers.

**Decision.** The API has no Node imports, so the same app runs in a web worker with a database in the browser. The public site is plain files.

**What it costs.** The first visit downloads 6 to 10 MB for the database engine, depending on what the host compresses. Only one tab can be open at a time. Data stays in that browser and isn't backed up.

**Where the data goes.** Into the browser's private files, where only the changed parts are written. The first version used IndexedDB, which keeps each table as one record. Chrome refuses records over 133 MB, so saving failed near 480,000 lines. Browsers without private files, such as some private windows, still use IndexedDB and stop at 400,000 lines with a message.

**What it gives.** No running costs, no waiting for a server to wake, and nothing a visitor imports leaves their computer. Teams run the same code on a server.
