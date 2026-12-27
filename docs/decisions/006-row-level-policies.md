# 6. Row-level policies for separation

27 December 2026

**Situation.** One missing `where agency_id = ...` in one query would show an agency's data to another.

**Decision.** The database enforces separation. Requests run as a role that can't switch the policies off.

**What it costs.** Each request is a transaction with two extra statements. The analysis reads through a cursor inside it. Tables for users and sessions sit outside this role and are handled in a few routes that name the agency.

**What it gives.** A forgotten filter returns nothing. The tests write such queries on purpose.
