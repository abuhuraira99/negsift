# Google Ads file formats

Checked: 27 December 2026.

Confidence labels used below:

- **Confirmed by the platform**: stated in Google documentation or present in a template file that Google publishes.
- **Confirmed by third party**: seen in public parsers, sample files or guides outside Google.
- **Not confirmed**: no source found. Do not hard-code it.

No Google Ads account was used for this research. Items that need a real export are listed under "Not confirmed".

## Summary of supported actions

| Action | File to write | Undo in a file | Confidence |
| --- | --- | --- | --- |
| Add negative to a shared negative keyword list | Web bulk upload | Yes, `Action` = `Remove` | Confirmed by the platform |
| Attach a negative keyword list to a campaign | Web bulk upload | Yes, `Action` = `Remove` | Confirmed by the platform |
| Add a keyword (exact, phrase, broad) | Web bulk upload | Yes, `Action` = `Remove` | Confirmed by the platform |
| Change keyword max CPC | Web bulk upload | Yes, old value or `remove_value` | Confirmed by the platform |
| Add ad group negative | Google Ads Editor CSV | Yes, `Status` = `Removed` | Confirmed by the platform, see notes |
| Add campaign negative | Google Ads Editor CSV | Yes, `Status` = `Removed` | Match type value confirmed by third party only |
| Add ad group or campaign negative | Web bulk upload | Unknown | Not confirmed. Google publishes no template for it |

## A. Search terms report

### File layout

Confidence: confirmed by third party.

Sources:

- https://github.com/searchsolved/search-solved-public-seo (`ppc/ppc-organic-overlap/sample_data/ads_search_terms_sample.csv`)
- https://dev.to/proxdigitalagencylondon/find-wasted-google-ads-spend-with-n-gram-analysis-in-python-j4
- A public export parser on GitHub that reads this layout

A download from the statistics table has this order:

1. Title row: `Search terms report`
2. Date range row, quoted because it contains commas: `"August 1, 2026 - August 31, 2026"`
3. Header row
4. Data rows
5. Total rows

The public sample starts and ends like this. It is a teaching sample, so treat its values as illustrative:

```csv
Search terms report
"August 1, 2026 - August 31, 2026"
Search term,Match type,Added/Excluded,Campaign,Ad group,Impr.,Clicks,CTR,Currency code,Avg. CPC,Cost,Conversions,All conv. value
Grandview hotel,Exact match,Added,Brand - Search,Brand Core,"22,000","3,100",14.09%,USD,1.50,"4,650.00",260.00,"91,000.00"
Total: Search terms,,,,,"102,600","13,060",12.73%,USD,,"23,552.50",779.00,"265,920.00"
Total: Account,,,,,"102,600","13,060",12.73%,USD,,"23,552.50",779.00,"265,920.00"
```

### Headers

Header row in that sample, one per line:

```text
Search term
Match type
Added/Excluded
Campaign
Ad group
Impr.
Clicks
CTR
Currency code
Avg. CPC
Cost
Conversions
All conv. value
```

Users can add, remove and reorder columns, so there is no fixed header list. Match by name and never by position (confirmed by the platform, https://support.google.com/google-ads/answer/2472708).

Header aliases that public parsers accept (confirmed by third party):

```text
Keyword
Cost
Conversions
Conv.
Conv. value
Conversion value
All conv.
All conv. value
Conversions (by conv. time)
Conv. value (by conv. time)
Impr.
Impressions
```

A header can carry a currency suffix such as `Cost (USD)`. Headers and total labels are translated when the account language is not English. Negsift also knows the German names, such as `Suchbegriff` and `Conv.-Wert`. They were not checked against a real German export. For other languages, match the columns by hand once and the choice is remembered.

| Column | Meaning |
| --- | --- |
| `Search term` | What the person typed |
| `Keyword` | The keyword that matched. Off by default. The user has to add it (confirmed by the platform) |
| `Match type` | How the search term relates to the keyword. This can differ from the keyword's own match type |
| `Added/Excluded` | Whether the term already exists as a keyword or a negative. `Added` and `Excluded` appear in the sample |
| `Conversions` | Conversions that the account counts for bidding. Can be fractional |
| `All conv. value` | Value of all conversion actions. A different metric from `Conv. value`, so do not merge the two |

### Match type values

Confirmed by the platform in https://support.google.com/google-ads/answer/2472708 and https://support.google.com/google-ads/answer/16470459:

```text
Exact match
Exact match (close variant)
Phrase match
Phrase match (close variant)
Broad match
AI Max
```

The Google Ads API has the enum values `AI_MAX`, `BROAD`, `EXACT`, `NEAR_EXACT`, `NEAR_PHRASE`, `PERFORMANCE_MAX` and `PHRASE` (https://developers.google.com/google-ads/api/reference/rpc/v26/SearchTermMatchTypeEnum.SearchTermMatchType). The label shown in a downloaded file for `PERFORMANCE_MAX` is not confirmed.

Terms from Dynamic Search Ads and Shopping return `Exact` in the match type field and leave the keyword empty, although no keyword matched them (confirmed by the platform). An exact match row without a keyword is therefore no proof that an exact keyword exists.

Dynamic Search Ads campaigns start moving to AI Max in February 2027 (https://support.google.com/google-ads/answer/16470459).

In November 2026 Google split the Report Editor field in two: `Search terms match type` and `Search terms match type (Keywords)`. The first one maps to `Match type` on the Search terms tab (confirmed by third party, https://semdispatch.com/paid-media/news/google-ads-adds-a-second-search-terms-match-type-field).

### Total rows

| Label | Where seen | Confidence |
| --- | --- | --- |
| `Total: Search terms` | Sample file | Third party |
| `Total: Account` | Sample file | Third party |
| `Total: Other search terms` | Report table in the web interface | Third party, https://searchengineland.com/google-ads-search-terms-report-tips-465174 (read as a search extract, the page itself could not be opened) |

Drop any row whose first cell starts with `Total:`. Keep the amount in `Total: Other search terms` if it is present, because that is spend on terms Google does not name.

### File types and encoding

- Formats offered: Excel CSV, CSV, TSV, PDF, XLSX, XML and Google Sheets. Google's list is at https://support.google.com/google-ads/answer/2404176 (confirmed by the platform, except plain CSV, which comes from the third party guide below).
- `.csv`: UTF-8, comma separated.
- `Excel .csv`: UTF-16LE. Confirmed by third party (https://digitalmarketingdan.com/google-ads-csv-files-explained/). Google says the same about a sister product (https://support.google.com/authorizedbuyers/answer/1046475).
- The tab separator inside `Excel .csv` is widely reported but no source was found for it. Detect the separator from the header row.

### Number and date formats

Confirmed by third party (parsers and sample above):

- Thousands separators inside quotes: `"4,650.00"`. Accounts in other locales can produce `4.650,00`.
- Percentages carry the sign: `14.09%`.
- Impression share columns can contain `< 10%` or `> 90%`.
- Empty metrics appear as `--`. Spaces around it are possible.
- Money in web downloads is in currency units. Micros appear in API exports only, for example `metrics.cost_micros`.
- `Currency code` holds an ISO code. A `$` sign alone does not identify the currency.
- A single value such as `1,234` is ambiguous until another value in the same file shows which separator is the decimal one.

### Privacy, attribution and timing

| Topic | Fact | Source |
| --- | --- | --- |
| Hidden terms | Only terms used by a significant number of people are listed. Google publishes no numeric threshold | https://support.google.com/google-ads/answer/2472708 |
| Refresh | Search terms data for a day is ready the next morning, about 6 AM Pacific for an account in San Francisco | https://support.google.com/google-ads/answer/2544985 |
| Restatement | Invalid clicks and late conversions change past days. No fixed end date is given | Same page |
| Conversion window | Set per conversion action. The default is 30 days | https://support.google.com/google-ads/answer/3123169 |
| Retention | Hourly, daily and weekly data: 37 months. Monthly and longer: 11 years. In force since 1 June 2026 | https://support.google.com/google-ads/answer/15188209 |
| Store visits | Store visit and store sales conversions are not compatible with this report | https://support.google.com/google-ads/answer/2472708 |

## B1. Web bulk upload

Path in Google Ads: Tools > Bulk actions > Uploads.

Sources, all confirmed by the platform:

- Rules: https://support.google.com/google-ads/answer/10702623
- Errors: https://support.google.com/google-ads/answer/10703636
- Templates: https://support.google.com/google-ads/answer/10702525 (the files are dated May and August 2021 and are still the ones linked)
- Undo: https://support.google.com/google-ads/answer/10591951

### General rules

- The first row must be the header row. The template files have a row of `#` comments above the header. Leave that row out of generated files.
- Accepted: Google Sheets, `.xls`, `.xlsx`, `.tsv`, `.csv`.
- Maximum 50 MB and 1,000,000 rows. An upload stops after 2 hours of processing.
- Google works out the intended change from the columns that are present. If identifying columns are missing it may create an item when an edit was meant.
- Match type and keyword text cannot be edited. Remove the old keyword and add a new one.
- Use either the ID or the name for a campaign or ad group. If both are given they must agree. With an ad group ID, the campaign columns are not needed.
- `Customer ID` (`123-456-7890`) is needed only when uploading from a manager account.
- `Action` values: `Add`, `Edit`, `Remove`.
- `remove_value` clears an optional field.
- Files are read as US English unless another locale is chosen. That default is documented for uploads made by scripts (https://developers.google.com/google-ads/scripts/docs/concepts/bulk-upload).

Google's templates write match types as `Exact match` in the notes and `Exact Match` in the example rows.

### Add an exact keyword

Template: "Add Keyword(s)". All headers, in order:

```text
Action
Keyword status
Account
Customer ID
Campaign ID
Campaign
Ad group ID
Ad group
Keyword ID
Keyword
Match Type
Label
Default max. CPC
Max. CPV
Final URL
Mobile final URL
Tracking template
Final URL suffix
Custom parameter
```

| Column | Required | Values |
| --- | --- | --- |
| `Action` | Optional in the template | `Add` |
| `Keyword status` | Optional | `Enabled`, `Paused`, `Removed`. Empty means enabled |
| `Campaign` or `Campaign ID` | Yes, unless `Ad group ID` is given | |
| `Ad group` or `Ad group ID` | Yes | |
| `Keyword` | Yes | Plain text |
| `Match Type` | Optional in the template. Always write it | `Exact match`, `Phrase match`, `Broad match` |
| `Default max. CPC` | Optional | `12.34` |

Minimal file:

```csv
Action,Keyword status,Campaign,Ad group,Keyword,Match Type,Default max. CPC
Add,Enabled,Shoe campaign,Running shoes,red running shoes,Exact match,0.75
```

Undo (template "Remove Keyword(s)"):

```csv
Action,Campaign,Ad group,Keyword,Match Type
Remove,Shoe campaign,Running shoes,red running shoes,Exact match
```

### Change keyword max CPC

Template: "Edit Keyword(s) Max CPC". Headers:

```text
Action
Customer ID
Campaign ID
Campaign
Ad group ID
Ad group
Keyword
Match Type
Default max. CPC
```

```csv
Action,Campaign,Ad group,Keyword,Match Type,Default max. CPC
Edit,Shoe campaign,Running shoes,red running shoes,Exact match,0.50
```

Undo: write the previous bid in `Default max. CPC`. If the keyword had no bid of its own and used the ad group bid, write `remove_value`.

`Match Type` here is the keyword's own match type. The search terms report shows the match type of the search term, so it cannot be copied across.

### Add a negative to a shared list

Template: "Add Negative Keyword(s) to Negative Keyword List(s)". Headers:

```text
Action
Customer ID
Negative keyword list name
Negative Keyword List ID
Negative keyword
Keyword or list
Match type
```

| Column | Required | Values |
| --- | --- | --- |
| `Action` | Yes | `Add` |
| `Negative keyword list name` or `Negative Keyword List ID` | Yes, use one | |
| `Negative keyword` | Yes | Plain text |
| `Keyword or list` | Yes | `Keyword` |
| `Match type` | Write it always | `Exact match`, `Phrase match`, `Broad match` |

```csv
Action,Negative keyword list name,Negative keyword,Keyword or list,Match type
Add,My Negative List,free,Keyword,Exact match
```

Undo: the same row with `Action` = `Remove`.

The header is `Match type` in this template and `Match Type` in the keyword templates.

### Attach a list to a campaign

Headers:

```text
Action
Customer ID
Negative keyword
Keyword or list
Campaign ID
Campaign
```

```csv
Action,Negative keyword,Keyword or list,Campaign
Add,My Negative List,List,Campaign 1
```

The list name goes in `Negative keyword`. Undo: the same row with `Action` = `Remove`.

### Undo button

Google Ads has its own Undo for an upload in Tools > Bulk actions > All bulk actions. It can be used once per upload. It restores the value from before that upload even if the value was changed again later.

## B2. Google Ads Editor CSV

Sources, confirmed by the platform:

- Columns: https://support.google.com/google-ads/editor/answer/57747
- Preparing the file: https://support.google.com/google-ads/editor/answer/56368
- Import steps: https://support.google.com/google-ads/editor/answer/30564
- Match type values: https://support.google.com/google-ads/editor/answer/47635
- Removing negatives: https://support.google.com/google-ads/editor/answer/30557

### General rules

- CSV only. XLS is not imported. For files edited in Excel, Google recommends Unicode Text (UTF-16).
- Headers must be in English. Capitals and spaces do not matter.
- Items are matched by name. There is no need for campaign or ad group IDs.
- An empty cell means no change. `[]` erases the current value.
- A keyword is identified by campaign, ad group, keyword text and match type. If all four match an existing item the row is an edit. Otherwise a new item is created.
- Imported rows are proposed changes. The user reviews them and then posts them.
- `Status` values: `Enabled`, `Paused`, `Removed`. A negative cannot be paused.

### Columns for keywords and negatives

```text
Campaign
Ad Group
Keyword
Criterion Type
Max CPC
Status
```

`Criterion Type` can also be written `Type`, `Match type` or `Keyword type`.

| `Criterion Type` | Meaning | Confidence |
| --- | --- | --- |
| `Exact`, `Phrase`, `Broad` | Keyword | Confirmed by the platform |
| `Negative Exact`, `Negative Phrase`, `Negative Broad` | Ad group negative | Confirmed by the platform |
| `Negative` | Negative item with no match type stated | Confirmed by the platform |
| `Campaign negative` | Campaign negative with no match type stated | Confirmed by the platform |
| `Campaign Negative Phrase`, `Campaign Negative Broad` | Campaign negative | Confirmed by third party |
| `Campaign Negative Exact` | Campaign negative | Confirmed by third party |

Google's column page explains `Campaign negative` but does not say how to add a match type to it. The combined values come from https://www.withparallel.ai/tools/negative-keyword-collision-checker (a sample export with `Campaign Negative Phrase` and `Campaign Negative Broad`) and from a public export writer on GitHub (it writes `Campaign Negative Exact`). A different tool refuses to export campaign negatives because the value is undocumented (https://digitalmarketingsupport.org/google-ads-editor-csv-builder/). Test one import in Editor before relying on it.

A negative without a match type defaults to broad. Never write plain `Negative` or `Campaign negative`.

Ad group negative:

```csv
Campaign,Ad Group,Keyword,Criterion Type,Status
Shoe campaign,Running shoes,free,Negative Exact,Enabled
```

Campaign negative (leave `Ad Group` empty):

```csv
Campaign,Ad Group,Keyword,Criterion Type,Status
Shoe campaign,,free,Campaign Negative Exact,Enabled
```

Exact keyword:

```csv
Campaign,Ad Group,Keyword,Criterion Type,Max CPC,Status
Shoe campaign,Running shoes,red running shoes,Exact,0.75,Enabled
```

Undo for each: the same row with `Status` = `Removed`. Google documents `removed` for negatives in the "Make multiple changes" grid and `Removed` for the `Status` column in CSV files.

Undo for a bid: the previous value in `Max CPC`, or `[]` if the keyword had no bid of its own.

The "Make multiple changes" grid cannot take ad group and campaign negatives in one paste. Google does not say whether the same limit applies to a CSV import. Writing two files avoids the question.

## Bids and automated bidding

- Keyword max CPC controls the bid only with Manual CPC. With automated strategies such as Maximize clicks, Maximize conversions, Target CPA and Target ROAS, Google sets the bids (https://support.google.com/google-ads/answer/2979071).
- Enhanced CPC ended for Search and Display in the week of 31 March 2025. Campaigns that were left on it now run as Manual CPC (same page).
- The search terms report does not show the bid strategy. Ask for it or require a keyword or campaign export before offering bid changes.
- No Google page was found that says whether an upload row with a max CPC is rejected or silently ignored under automated bidding.

## Limits

| Limit | Value | Source |
| --- | --- | --- |
| Keyword length | 80 characters | https://developers.google.com/google-ads/api/docs/best-practices/system-limits |
| Words per keyword | 10 | Third party only (Adobe keyword settings page for Google Ads, read as a search extract). The API has an error `KEYWORD_HAS_TOO_MANY_WORDS` and gives no number |
| Negatives per campaign | 10,000 | https://support.google.com/google-ads/answer/6372658 |
| Negative lists per account | 20 | Same |
| Negatives per list | 5,000 | Same |
| Account-level negatives | 1,000 | https://support.google.com/google-ads/answer/7102995 |
| Targeting items per ad group | 20,000 | https://support.google.com/google-ads/answer/6372658 |

Symbols (https://support.google.com/google-ads/answer/2453972):

- Rejected in negatives, with "some of the symbols" as Google's wording: comma, `!`, `@`, `%`, `^`, `(`, `)`, `=`, `{`, `}`, `;`, `~`, backtick, `<`, `>`, `?`, `\`, `|`
- Allowed in negatives: `&`, accents and `*`
- Ignored: periods, and usually `+`
- A word that starts with `-` is ignored in a negative

Negatives do not match close variants. A negative for `flowers` does not block `flower`. Casing and misspellings are covered. Words after the sixteenth in a search are not checked against negatives.

## Not confirmed

- The full default column set of a current download, and its order.
- The exact spelling of value columns such as `Conv. value / cost` and `Cost / conv.` in a file.
- The date range row when the user picks "All time" or a single day.
- Whether `Total: Other search terms` is written to the downloaded file.
- The `Added/Excluded` value for a term that is neither. Also whether a combined value exists.
- The match type label for Performance Max rows, and what the ad group cell holds in those rows.
- The tab separator in `Excel .csv`.
- Web bulk upload of negatives at ad group or campaign level. A row with `Negative keyword`, `Keyword or list` = `Keyword` and `Campaign` looks plausible from the list templates, but Google does not document it.
- Adding negatives to a shared list through an Editor CSV.
- Minimum and maximum max CPC per currency.
