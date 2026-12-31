# Files for the checks

Checked: 31 December 2026.

These files sit beside the search terms. They are read by `packages/formats/src/extras.ts`, which finds columns by name. Case, spacing and a currency in brackets don't matter. A file is recognised by the columns that only it has, never by its name.

| File | Recognised by | Also read | Source |
| --- | --- | --- | --- |
| Shop orders | `Name` or an order number, `Created at` or `Date`, `Total` or `Subtotal` | `Refunded Amount`, `Cancelled at`, `Financial Status`, `Source`, `Currency` | [Shopify, exporting orders](https://help.shopify.com/en/manual/fulfillment/managing-orders/exporting-orders) |
| Google Analytics purchases | `Transaction ID`, `Ecommerce purchases` or `Purchase revenue` | `Date` | [Analytics dimensions and metrics](https://support.google.com/analytics/table/13948007?hl=en) |
| Google Ads conversions by day | `Conversion action`, `Day`, `Conversions` | `Conversions (by conv. time)` and its value, preferred when present | [Conversion columns](https://support.google.com/google-ads/answer/6270625?hl=en) |
| Google Ads campaigns | `Campaign type`, `Campaign`, `Cost` | `Conversions` | Names from the statistics table, by third parties |
| Amazon placement | `Placement` or `Placement classification`, `Campaign name` | Clicks, spend, orders, sales in the old and the new wording | Third parties |
| Amazon advertised product | `Advertised ASIN`, `Advertised SKU` or `Advertised product ID` | The same | [Jungle Scout, 2021](https://www.junglescout.com/blog/amazon-advertising-ppc-reports-guide/) |
| Amazon purchased product | `Purchased ASIN` or `Converted product ID` | `7 Day Other SKU Orders (#)`, `Purchases (halo)` and the sales beside them | [Intentwise](https://www.intentwise.com/foundation/data-store/amazon-ads/sponsored-products-purchased-product-report) |
| Amazon impression share | `Search Term Impression Share`, `Customer Search Term` | `Search Term Impression Rank` | [Seller Labs](https://www.sellerlabs.com/?p=9575) |
| Amazon budget | `Average Time in Budget` | `Estimated Missed Sales Range Min` | Third parties |
| Meta Ads Manager export | `Amount spent`, `Campaign name`, `Impressions` | `Day`, or `Reporting starts` and `Reporting ends`; `Ad name`; `Link clicks` or `Clicks (all)`; `Purchases` or `Website purchases` and their conversion value | Third parties, such as [Ours Privacy](https://docs.oursprivacy.com/docs/channels/import-meta-ads) |
| Product costs | `ASIN` or `SKU`, and `Cost per item`, `Unit cost` or `COGS` | `Fees per unit`, `Price` | A sheet of the client's own |

## Details that matter


- Shopify writes one line for each product in an order and fills in the order only on the first. Lines are grouped by order number.
- An email in the orders is only used while reading, to tell a returning buyer from a new one. It isn't stored or sent. Names and addresses are never read.
- A Meta export needs one line per day to be compared with the shop. A line that covers the whole period is only used for the verdicts.
- A product without a cost is named and left out. An empty cost is never taken for zero.
- Orders from a till and draft orders are left out of the tracking check, because no tag on the website could see them.
- Google Ads counts a sale on the day of the click unless the "by conv. time" columns are exported. The check says which one it got.
- Amazon renamed its columns in 2026: `7 Day Total Orders (#)` became `Purchases`, `7 Day Total Sales` became `Sales`, `Spend` became `Total cost`. Both are read.
- Amazon's budget report has no version in the new reporting yet.

## Performance Max

Performance Max search terms come from Campaigns, Search terms report, and the choice for Performance Max. Cost and conversions are included. The rows have no keyword and no ad group. They go through the normal importer.

| Fact | Value | Source |
| --- | --- | --- |
| Negatives for one campaign | 10,000 | [Google Ads API](https://developers.google.com/google-ads/api/performance-max/create-campaign-criteria) |
| Where they apply | Search and Shopping | [Google Ads Help](https://support.google.com/google-ads/answer/15726455) |
| In Ads Editor | Since version 2.10 | [Release notes](https://support.google.com/google-ads/editor/answer/16320144?hl=en) |

Google documents no file value for a campaign negative with a match type, so these are given as a list to paste.

Hidden spend is the cost in the campaign report minus the cost of the searches that can be seen. It covers rare searches Google keeps back for privacy, and places without a search.

## The Google Ads script

`apps/web/public/files/google-ads-weekly-export.js` writes four tabs to a Google Sheet, with the headers above. It uses `AdsApp.search` with `search_term_view`, `campaign_search_term_view`, `campaign` and `customer`. A test runs it against stand-ins for Google's objects, reads its output with the normal readers, and checks that it calls nothing that changes an account.
