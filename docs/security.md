# Security model

## What is protected

An agency's reports hold its clients' spend, sales and strategy. The two things that must never happen are one agency seeing another's data, and one client seeing another client's.

## Separation

Each request runs in one database transaction, as a role called `negsift_app`. That role has no rights to users, sessions or agencies, and row-level policies limit it to the current agency and, for people with limited access, to their clients. The role and its settings end with the transaction, so a pooled connection carries nothing over.

This means a query that forgets its `where` clause returns nothing. The tests in `packages/api/test/separation.test.ts` try to get around it: through every address, through a client of one's own, and by writing SQL directly.

| Role     | Import, recommend, settings, rules | Approve, make files, share reports | Team and agency | Read shared reports |
| -------- | ---------------------------------- | ---------------------------------- | --------------- | ------------------- |
| Owner    | yes                                | yes                                | yes             | yes                 |
| Approver | yes                                | yes                                | no              | yes                 |
| Analyst  | yes                                | no                                 | no              | yes                 |
| Client   | no                                 | no                                 | no              | yes, their own      |

A client's login sees shared reports only. Settings, the queue and the log are refused.

## Signing in

- Passwords have at least 12 characters and are stored with PBKDF2-SHA256, 600,000 rounds and a random salt.
- The session cookie is HttpOnly and SameSite=Lax, and Secure when `HTTPS=1`. Only a hash of it is stored.
- Ten attempts in 15 minutes per address and per email. An unknown email takes the same time and gives the same answer as a wrong password.
- A request that changes something is refused when it comes from another website.
- Invitation links work once, for seven days, and only their hash is stored. Someone who was removed can be invited again, and then sets a new password.

## Two people at once

Changes to one client happen one at a time, held by a lock in the database. An approval names the version of the suggestion that was on screen, and is refused if the numbers or the action changed since. A brand name or protected search is checked when a change is suggested, when it is approved and when the file is made.

The server decides what an edit may change. A new bid of more than five times the current one is refused as a likely slip.

## Files that come in

Files are read in the visitor's browser and never uploaded. They are recognised by content, not by name. Size, rows, cell length and unpacked size are limited, and a workbook that unpacks to more than it declares is refused. Every row sent to the server is checked again there. From an export of shop orders, only numbers, dates and amounts are kept. An email is used while reading, in the visitor's browser, to tell a returning buyer from a new one, and then dropped.

## Files that go out

Search terms are typed by strangers, and a spreadsheet runs a cell that starts with `=`, `+`, `-` or `@`. Excel files store text as text, so nothing runs. In CSV files, a value like that is held back with a reason, because changing it would change the keyword.

A Microsoft delete row without an ID would remove every negative in a campaign. The code that writes Microsoft files refuses to produce one.

## The log

Each entry includes a hash of the entry before it. A trigger refuses updates. Someone with full access to the database could switch the trigger off, but the chain would no longer match, and the log page would say so. Someone who recalculates every later hash could still hide a change, so this shows tampering and doesn't prevent it.

## Not covered

- There is no two-step sign-in, single sign-on or password reset by email. An owner has to invite someone again.
- Rate limits are kept in memory, per process. Behind a proxy, set `TRUST_PROXY=1` only when exactly one proxy adds the visitor's address.
- A public server lets anyone open a demo workspace. Each one is deleted after a day and holds up to 400,000 lines.
- In the browser version, anyone who can use that browser profile can open the data.

To report a problem, see [SECURITY.md](../SECURITY.md).
