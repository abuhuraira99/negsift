# How decisions are made

This page explains what the engine does with a search before it suggests anything. The code is in `packages/engine/src`, mostly `stats.ts`, `evidence.ts` and `analyse.ts`.

## The question it answers

For each search, there is a rate of orders per click that would make it pay for itself. The engine asks how likely it is that the search's true rate is below that.

The rate it needs is:

```text
needed rate = cost per click / what the client can pay for one order
what the client can pay = average order value x break-even share
```

The break-even share is the client's profit margin before ads. A block needs a search to lose money at that margin. If the margin isn't known, a block needs a search to cost more than twice the target, because a search a little over the target may still earn money. Bid changes and promotions always use the target.

Campaigns can have a target of their own, picked by a text in their name. A search that runs in several campaigns is judged by the most generous target among them.

The average order value starts from the ad group and account, and moves toward the search's own average as orders come in.

## Why not a click limit

At a 10% conversion rate, ten clicks without an order happen about 35% of the time by luck. At 3%, they happen 74% of the time. A fixed limit treats both the same.

## The model

An account's searches are a mix of two groups:

1. Some never sell, however many clicks they get, because they are about something else.
2. The rest sell at rates that vary around an average.

The engine fits this mix to each account's own history: the share that never sells, the average rate of the others, and how much they vary. In statistics this is a zero-inflated gamma-Poisson model, fitted by expectation maximisation in `fitMix`.

For one search, the clicks and orders seen so far update that starting point. The result is a probability that it is in the first group, and a range for its rate if it is not. "97% sure" is the total probability that it loses money.

Three details matter:

- A search is taken out of the averages before it is judged against them, so a large search can't set its own bar.
- Brand searches are left out of the averages. They sell far better than the rest and would make everything else look bad.
- Shared history never weighs more than 100 clicks of a search's own.

## What becomes a suggestion

| Suggestion        | Conditions                                                                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Block a search    | At least 90% sure it loses money, and at least 8 clicks. If it has sold before, 97.5% sure and at least three times the cost of an order that pays                               |
| Block a word      | At least four searches with the word, 20 clicks together, 95% sure, and no single search with more than 60% of the spend. Never a word from a live keyword or a protected search |
| Keep one campaign | One campaign has two or more orders and probably meets the target. The others are 85% sure to miss it, and 90% sure to be worse than the winner                                  |
| Change a bid      | 85% sure the keyword is on the wrong side of the target, see below. Cuts stop at 30% and rises at 15%                                                                            |
| Promote to exact  | Three or more orders, 90% sure it beats the target, and no exact keyword for it yet, singular or plural                                                                          |

A cut leaves out the searches that are suggested for blocking, so a keyword isn't punished for them twice. A raise counts them, because nobody has agreed to block them yet. Searches that are already blocked are left out of both, and the suggestion says how much was left out.

The thresholds for blocking, bids and clicks can be changed per client. Everything else costs money without enough evidence and goes to the watch list, with the number of further clicks that would settle it.

An account with fewer than five orders in eight weeks is not judged at all. That usually means conversions aren't being tracked.

## Spend jumps

A campaign is flagged when its latest week is more than three standard deviations from its own earlier weeks, at least 20% different, and large enough to matter in the account. It needs three earlier weeks to compare with.

## Before and after

For each uploaded change, the engine compares the days before with the same number of days after. The upload day is left out of daily reports. Bid changes and new keywords wait until late orders are in, three days by default. With fewer than ten clicks on either side, the result is "too close to call". A week that contains the upload in its middle counts for neither side, because it can't be split.

This shows what followed a change. It can't show the cause. Season, price, stock and competitors change in the same weeks. The app and the client report say so.

## Known limits

- Clicks near the end of a report may still turn into orders. The last three days aren't held against a search. A weekly line doesn't show its days, so its clicks are spread evenly over them, which is a guess.
- The average order value is treated as known. For a shop with very uneven prices, the real uncertainty is larger than shown.
- How well "90 to 95% sure" holds up varies between sets of accounts. It was wrong 6.8% of the time in the [published measurement](measured/accuracy.md), where 7.4% was expected, and 9.7% of the time in an earlier set.
- Judging needs history. With two weeks of data the engine finds about 5% of planted waste. With eight weeks it finds 66%.
- All accuracy figures come from invented accounts. Real accounts will differ.
