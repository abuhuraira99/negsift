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

## The checks

**Sales tracking.** The shop's online orders are the truth, and the other counts are compared with them on the days all files cover. The last two days are left out of "silent day" and "missing order" tests, because platforms fill them in late.

| Finding                | When it is raised                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| Counted twice          | Two purchase actions with nearly equal counts on at least 70% of their shared days, over four days or more     |
| Not sales              | An action whose name says cart, sign-up, lead or call is counted as a conversion                               |
| More than the shop had | Google Ads has over 5% more sales than the shop had orders                                                     |
| Silent days            | Days with orders and no tracked sale, when chance alone would do that less than once in a hundred              |
| Wrong values           | No value, one fixed value, or an average that matches the full bill with shipping and tax                      |
| Sent more than once    | An order number with more than one purchase in Google Analytics                                                |
| Missing                | Orders whose number never reached Google Analytics. Over 20% is a fault, because Google calls up to 20% normal |

Fewer sales in Google Ads than in the shop is never a fault by itself. Ads only bring part of the orders.

**Amazon's other reports.** A placement, product, search or campaign is compared with the client's target, starting from how the whole account sells. It has to be 90% sure to be called a loss. When one placement loses and another pays, the bid comes down far enough for the weak one, and the boost for the good one puts it back where it was.

**Performance Max.** Its searches are judged like all others. Hidden spend is the campaign's cost minus the cost of the searches that can be seen.

**Shop and ads.** Google and Microsoft spend is set against the shop's sales after refunds, without shipping and tax. Amazon and Walmart are left out, because they sell in their own shops.

**Why ACOS changed.** ACOS is the price of a click, divided by orders per click and by money per order. So a change splits into exactly those three, and the parts add up to the whole. The last four weeks are compared with the four before. A change in orders per click has to be two standard deviations from nothing before it stops being called possible chance.

**Meta.** Its count of sales includes people who only saw an ad, so it is treated as a claim. An ad is wearing out when its click rate in the second half of the export is at least a quarter lower than in the first, by more than three standard deviations. The export needs 14 days or more.

**What a product leaves.** Sales from ads, minus the unit cost and fees for each order, minus the ads. The ACOS where nothing is left is one minus cost and fees as a share of the price. The report has orders and not units, so one unit is counted for each order.

**New buyers.** The first order of a buyer in the export counts as new. In the first 60 days of an export nearly everyone looks new, so those weeks are left out.

## The scorecard

Every campaign gets one step, judged on four weeks against its own target.

| Step  | When                                                                                                                                      |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Stop  | 90% sure it loses, and an order costs twice what it may, or there is none                                                                 |
| Lower | 90% sure it loses, by less than that                                                                                                      |
| Raise | At least ten orders, sure to pay, and at least 20% under what an order may cost                                                           |
| Hold  | It pays, with less room than that. Campaigns for the brand name are never raised, because the number of people who search for it is fixed |
| Wait  | Too close to call                                                                                                                         |

A step counts as missed when it was already due a week earlier, nobody marked it, and it is still due. The budget line takes what was spent this month and adds the daily average of the last four weeks for the days that are left.

## The audit

The audit puts the open suggestions and the findings in the order to do them. Tracking and near-certain blocks come first, then the less certain ones and lower bids, then growth, and in the fourth week the comparison. It describes what searches cost now. It doesn't promise what will be saved.

## Known limits

- Clicks near the end of a report may still turn into orders. The last three days aren't held against a search. A weekly line doesn't show its days, so its clicks are spread evenly over them, which is a guess.
- The average order value is treated as known. For a shop with very uneven prices, the real uncertainty is larger than shown.
- Judging needs history. Eight weeks work well. With two, most searches stay on the watch list.
