# 8. Prepare the first visit when the site is built

31 December 2026

**Situation.** The public version has no server. A new visitor had to fetch a database of about six megabytes, and then their computer worked out ten weeks of demo data, before anything showed.

**Decision.** The build makes the demo workspace once and stores two things: its rows, and the answers each screen asks for. The screens open on the answers. The database loads behind them and takes in the rows, with the same IDs, so nothing on screen changes when it takes over. A decision made in the meantime waits for the database and is then stored.

**What it costs.** About one megabyte more to download, in the background. The demo ends in the week of the last build.

**What it gives.** The first screen shows in about a second, and the queue right after it, instead of waiting for the database.
