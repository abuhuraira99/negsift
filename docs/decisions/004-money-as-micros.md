# 4. Money as whole micros

27 December 2026

**Situation.** Fractions such as 0.1 can't be stored exactly in binary, and small errors add up over half a million rows. Clients sell in several currencies.

**Decision.** Money is a whole number of millionths plus a currency code. Adding two currencies throws an error. Orders are whole thousandths, because Google and Microsoft report parts of a conversion.

**What it costs.** Amounts have to be converted at the edges. The largest safe amount is about nine billion units of a currency.

**What it gives.** Sums are the same in any order, and the total on a screen always equals its rows.
