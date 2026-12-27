# Walmart Connect Sponsored Search file formats

Checked: 27 December 2026. Scope: United States Ad Center, Sponsored Products.

Confidence labels used below:

- **Confirmed by the platform**: stated in Walmart documentation or present in a file that Walmart publishes.
- **Confirmed by third party**: seen outside Walmart.
- **Not confirmed**: no source found. Do not hard-code it.

No Ad Center account was used for this research. Items that need a real export are listed under "Not confirmed".

## Summary of supported actions

| Action | Bulk operations file | Undo in a file | Notes |
| --- | --- | --- | --- |
| Add a keyword (exact, phrase, broad) | Yes | Partly: disable it | Manual campaigns only. Keywords cannot be deleted by file |
| Change a keyword bid | Yes | Yes, write the old bid | Needs the keyword ID |
| Enable or disable a keyword | Yes | Yes | Needs the keyword ID |
| Change an item bid (automatic campaigns) | Yes | Yes, write the old bid | Bids sit on items in automatic campaigns |
| Add a negative keyword | No | No | Negatives exist, but the bulk operations file has no record type for them |
| Campaign-level negative | Not supported | | Negatives are ad group level only |
| Broad match negative | Not supported | | Exact and phrase only |
| Negative in Sponsored Brands or Sponsored Videos | Not supported | | |

For negatives the user has two manual routes in the Ad Center: paste up to 100 keywords, one per line, into an ad group, or upload the ad group's own CSV template with up to 100 keywords. The headers of that CSV are not published. Negsift can offer a plain text list per ad group and match type. It should not claim to write an uploadable negative keyword file.

## A. Search term data

Two reports hold what shoppers searched for. Source for both: https://advertisinghelp.walmart.com/s/guides?channel=Sponsored%20Products&article=000001025&language=en_US (confirmed by the platform).

| Report | Campaigns | Placements | Row level |
| --- | --- | --- | --- |
| Keyword Performance | Manual | All | Searched keyword and bidded keyword |
| Item Keyword Performance | Manual and automatic | Search In-grid only | Searched keyword and item |

Path: Reports > On-demand > Request Report. The user picks a report type, attribution window (3, 14 or 30 days), grouping (Cumulative or Daily) and period.

The two reports overlap for manual campaigns. Adding their spend together counts it twice.

### API field names

Confirmed by the platform: https://developer.walmart.com/advertising-partners-search/docs/element-definitions-for-snapshot-reports-v2 and https://developer.walmart.com/advertising-partners-search/docs/parameters-generated-by-snapshot-reports-v2-updated

Fields of `itemKeyword`. `{3,14,30}` stands for three fields, for example `attributedOrders3days`, `attributedOrders14days` and `attributedOrders30days`.

```text
date
campaignId
adGroupId
itemId
keywordId
biddedKeyword
searchedKeyword
matchType
numAdsShown
numAdsClicks
adSpend
advertisedSkuSales{3,14,30}days
otherSkuSales{3,14,30}days
advertisedSkuUnits{3,14,30}days
otherSkuUnits{3,14,30}days
attributedOrders{3,14,30}days
advertisedAddToCart{3,14,30}days
otherAddToCart{3,14,30}days
advertisedProductDetailPageViews{3,14,30}days
otherProductDetailPageViews{3,14,30}days
inStoreAdvertisedSales{3,14,30}days
inStoreOtherSales{3,14,30}days
inStoreOrders{3,14,30}days
inStoreUnitsSold{3,14,30}days
```

`keyword` has the same fields without `itemId`, plus:

```text
attributedSales{3,14,30}days
attributedUnits{3,14,30}days
inStoreAttributedSales{3,14,30}days
ntbOrders{3,14,30}days
ntbUnits{3,14,30}days
ntbRevenue{3,14,30}days
```

`itemKeyword` has no `attributedSales` field. Total online sales there are `advertisedSkuSales` plus `otherSkuSales` for the same window.

| Field | Meaning |
| --- | --- |
| `numAdsShown` | Impressions |
| `numAdsClicks` | Clicks |
| `adSpend` | Spend in dollars |
| `advertisedSkuSales14days` | Online sales of the clicked item, 14 days after the click |
| `otherSkuSales14days` | Online sales of other items of the same brand |
| `attributedOrders14days` | Online orders, 14 days after the click |
| `keywordId` | Keyword ID. Empty for automatic campaigns |
| `matchType` | `exact`, `phrase`, `broad`. Match type of the bid, not of the search. It can be `category` in Sponsored Brands and Sponsored Videos |

### Web header names

The header row of a downloaded CSV is not published. The help pages and the glossary use these labels for the metrics on screen:

```text
Campaign Name
Campaign ID
Ad Group Name
Ad Group ID
Bidded keyword
Searched keyword
Match type
Bid
Average CPC
Impressions
Clicks
CTR
Ad spend
Orders
Units sold
Conversion rate
Total attributed sales revenue
Advertised item sales
Other item sales
ROAS
```

Sources: https://advertisinghelp.walmart.com/s/guides?channel=Sponsored%20Products&article=000001113&language=en_US and https://advertisinghelp.walmart.com/s/guides?channel=Sponsored%20Products&article=000001017&language=en_US. Use the list as alias hints for column mapping and ask the user to confirm the match.

### Values in "searched keyword"

Confirmed by the platform. The searched keyword is sometimes no search at all:

| Value | Meaning |
| --- | --- |
| Text, or text with digits | A shopper's search |
| One number that is a valid item ID | The ad was shown on the page of that item |
| Numbers joined by underscores | The ad was shown on a browse page |

Never propose a numeric value as a keyword or a negative without a check by the user. A real search can also be a number, so flag these rows and keep their spend in the totals.

### File types and number formats

- On-demand reports download as CSV or JSON.
- ROAS is a multiplier such as `4.5`. It is no percentage.
- API dates are `yyyy-MM-dd`.
- Encoding, percent format, date format in the CSV, totals rows and empty value placeholders are not confirmed.

### Thresholds, attribution and timing

| Topic | Fact |
| --- | --- |
| Row threshold, web help | Impressions are shown only for keywords with more than 0 clicks |
| Row threshold, API docs | A row appears if impressions are above 10, or spend is above 0, or attributed sales are above 0 |
| Attribution windows | 3, 14 and 30 days after a click. The All Keywords page uses 14 by default |
| Attribution model | Last touch across Sponsored Search and Display since 1 June 2026. Before that: last click without removing duplicates against Display. Avoid comparing periods across that date |
| Sales date | A sale is booked on the date of the click. Recent days keep growing until the window closes, so up to 30 days |
| Cancellations | Online orders cancelled within 72 hours are removed |
| In-store sales | Separate columns. The default ROAS covers online sales only |
| Maximum period | 60 days for both reports |
| History | Two years |
| File life | A generated report expires after 3 days |

Sources: the on-demand reports page above, https://advertisinghelp.walmart.com/s/guides?channel=Sponsored%20Products&article=000001186&language=en_US and https://developer.walmart.com/advertising-partners-search/docs/retrievable-snapshot-v2-report-definitions-updated. The two row thresholds contradict each other. The reporting time zone is not confirmed.

## B. Bulk operations file

Sources, confirmed by the platform:

- Guide: https://advertisinghelp.walmart.com/s/guides?channel=Sponsored%20Products&article=000001061&language=en_US
- Template with error list, "Bulk_Operations_Resource.xlsx", dated 26 February 2024 and linked from that guide: https://sforce.co/430HRY8

### Rules

- Works for Sponsored Products campaigns in one account.
- XLSX or CSV. The downloads come in both. The template is XLSX.
- Maximum 25 MB. Walmart gives 25,000 rows as the maximum for the file.
- Processing can take up to four hours. Results are `Success`, `Partial success` or `Error`, with a feedback file.
- Changes cannot be cancelled. To undo, upload a new file with the old values.
- Keep only the sheet with the data. Walmart asks users to delete the two help sheets of the template before uploading.
- Delete rows that should not change. A downloaded file has `update` filled in on every row.
- Quotes and commas inside values must be escaped. Asterisks are discouraged.

### Headers

All 24 columns, in template order:

```text
Record Type
Operation
Campaign Id
Ad Group Id
Campaign Name
Ad Group Name
Start Date
End Date
Campaign Targeting Type
Total Budget
Daily Budget
Bid
Suggested Bid
Item Id
Item Name
Keyword
Keyword Id
Match Type
Status
Placement Inclusion Type
Placement Bid Multiplier Type
Placement Bid Multiplier
Platform Bid Multiplier Type
Platform Bid Multiplier
```

### Allowed values

From the drop-down lists inside the template:

| Column | Values |
| --- | --- |
| `Record Type` | `Campaign`, `Ad Group`, `Campaign Platform Bid Multiplier`, `Campaign Placement Bid Multiplier`, `Campaign Placement Inclusion`, `Keyword`, `Item` |
| `Operation` | `Create`, `Update` |
| `Campaign Targeting Type` | `auto`, `manual` |
| `Match Type` | `Broad`, `Exact`, `Phrase` |
| `Status` | `Enabled`, `Disabled` |

There is no delete operation and no negative keyword record type. The template is from 2024, before negatives existed. The current guide lists the same record types, and it does not mention negatives either.

### Add an exact keyword

Fill these columns and leave the rest empty:

| Column | Value |
| --- | --- |
| `Record Type` | `Keyword` |
| `Operation` | `Create` |
| `Campaign Id`, `Ad Group Id` | IDs of the existing campaign and ad group |
| `Campaign Name`, `Ad Group Name` | Both required when adding keywords |
| `Bid` | `0.75` |
| `Keyword` | Keyword text |
| `Match Type` | `Exact` |
| `Status` | `Enabled` |

```csv
Record Type,Operation,Campaign Id,Ad Group Id,Campaign Name,Ad Group Name,Start Date,End Date,Campaign Targeting Type,Total Budget,Daily Budget,Bid,Suggested Bid,Item Id,Item Name,Keyword,Keyword Id,Match Type,Status,Placement Inclusion Type,Placement Bid Multiplier Type,Placement Bid Multiplier,Platform Bid Multiplier Type,Platform Bid Multiplier
Keyword,Create,600001,500001,Shoes manual,Running shoes,,,,,,0.75,,,,red running shoes,,Exact,Enabled,,,,,
```

Undo: an `Update` row with `Status` = `Disabled` and the new `Keyword Id`. Walmart creates that ID, so the user has to download a fresh bulk file first.

Walmart normalizes keywords. `gift cards`, `gift cardz` and `gyft cards` all become `gift card`. In the API, adding a keyword that normalizes to an existing one updates the existing keyword, including its bid. Whether the bulk file does the same is not documented. The feedback file says nothing about normalization. Compare new keywords with the existing list first.

### Change a keyword bid

```csv
Record Type,Operation,Campaign Id,Ad Group Id,Campaign Name,Ad Group Name,Start Date,End Date,Campaign Targeting Type,Total Budget,Daily Budget,Bid,Suggested Bid,Item Id,Item Name,Keyword,Keyword Id,Match Type,Status,Placement Inclusion Type,Placement Bid Multiplier Type,Placement Bid Multiplier,Platform Bid Multiplier Type,Platform Bid Multiplier
Keyword,Update,600001,500001,Shoes manual,Running shoes,,,,,,0.60,,,,red running shoes,700001,Exact,Enabled,,,,,
```

Undo: the same row with the old bid.

Walmart does not list the required columns for a keyword update. The error list has messages for a wrong campaign, ad group and keyword ID, so the example fills all of them, as a downloaded file does. `Status` in the row must be the current status, otherwise the upload changes it. The Canadian help page says that cells that are not being updated can stay empty (https://www.walmartconnect.ca/en/advertising-help/resources/FAQ).

### Automatic campaigns

Automatic campaigns have no keywords to bid on. The bid sits on the item: `Record Type` = `Item`, `Operation` = `Update`, with `Item Id` and `Bid`. To act on a good search term from an automatic campaign, add it as a keyword to a manual campaign.

One error text in the template says "Keywords cannot be added to manual targeting campaigns". It contradicts the guide and is most likely a slip for automatic campaigns.

### Bidding strategies

| Strategy | Campaigns | Bid changes |
| --- | --- | --- |
| Fixed bidding | Automatic, manual | The bid is used as entered |
| Dynamic bidding, Maximize orders (the default) | Automatic, manual | The bid is a base. Walmart adjusts it per auction |
| Target ROAS | Automatic | Walmart sets the bids |

Source: https://advertisinghelp.walmart.com/s/guides?channel=Sponsored%20Products&article=000001118&language=en_US

## C. Negative keywords

Available since late July 2026. Sources, confirmed by the platform:

- https://www.walmartconnect.com/resources/articles/2026/negative-keywords-for-sponsored-products
- https://advertisinghelp.walmart.com/s/guides?channel=Sponsored%20Products&article=000001016&language=en_US
- https://developer.walmart.com/advertising-partners-search/docs/negative-keywords
- https://developer.walmart.com/advertising-partners-search/docs/negative-keyword-faqs

| Topic | Fact |
| --- | --- |
| Match types | Negative exact and negative phrase. API values: `negativeExact`, `negativePhrase` |
| Level | Ad group |
| Campaigns | Sponsored Products manual campaigns, and automatic campaigns with Fixed bidding |
| Placements | Search page only. Item pages and other placements still serve |
| Limit | 500 per ad group, both match types together |
| Length | 80 characters |
| Batch size | 100 per paste or CSV upload in the Ad Center, 50 per API request |
| Conflict | If the same term is a keyword and a negative, the negative wins. No error is shown |
| Bidding change | Switching an automatic campaign to another bidding strategy turns its negatives off. They return with Fixed bidding |
| Removal | In the Ad Center. In the API: state `enabled`, `paused` or `archived` |
| Normalization | Applied to negatives too. It can block spellings the user did not enter |

The developer notes say negatives are not supported with Dynamic Bidding or Target ROAS. The help pages limit that rule to automatic campaigns. For a manual campaign with Dynamic bidding the sources disagree, so show a warning.

Spend on item pages and browse pages cannot be stopped with a negative. Leave those rows out of any saving estimate for negatives.

Walmart Connect Canada has older documents with different rules, for example exact match only for Sponsored Products. They do not apply to the United States.

## Limits

| Limit | Value | Source |
| --- | --- | --- |
| Keyword bid, manual Sponsored Products | $0.30 to $100 | https://developer.walmart.com/advertising-partners-search/docs/update-state-and-bid-of-existing-keywords |
| Item bid, automatic campaigns | Minimum $0.20 | Same |
| Sponsored Brands and Sponsored Videos | Minimum $0.50 | Same |
| Bid decimals | 2. More digits are cut off, not rounded (API) | Same |
| Keyword length | 80 characters with spaces | https://advertisinghelp.walmart.com/s/guides?channel=Sponsored%20Products&article=000001016&language=en_US |
| Keywords per ad group | 1,000 combinations of keyword and match type | Same |
| Characters | Keywords made only of special characters are refused | Same |

The Ad Center guide says bids must be "less than $100". The API page says "less than or equal to $100". Stay at $99.99 or below.

## Not confirmed

- The CSV header row of the Keyword Performance and Item Keyword Performance reports.
- Encoding, date format, percent format, totals rows and empty value placeholders in those files.
- The headers of the negative keyword CSV template in the ad group editor.
- Whether the current bulk operations template, behind the login, has a negative keyword record type. Public documentation shows none.
- The minimum set of columns for a keyword bid update.
- Whether the column values are case sensitive. The guide writes `create` and `enabled`, the template `Create` and `Enabled`.
- A word limit per keyword.
- The reporting time zone.
