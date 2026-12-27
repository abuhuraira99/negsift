# Microsoft Advertising file formats

Checked: 27 December 2026.

Confidence labels used below:

- **Confirmed by the platform**: stated in Microsoft documentation.
- **Confirmed by third party**: seen outside Microsoft.
- **Not confirmed**: no source found. Do not hard-code it.

No Microsoft Advertising account was used for this research. Items that need a real export are listed under "Not confirmed".

## Summary of supported actions

| Action | Record type in the bulk file | What it needs | Undo in a file |
| --- | --- | --- | --- |
| Add campaign negative (exact, phrase) | `Campaign Negative Keyword` | Campaign ID or name | Only with the negative's `Id`, which exists after upload |
| Add ad group negative (exact, phrase) | `Ad Group Negative Keyword` | Ad group ID, or ad group and campaign name | Same |
| Add negative to a shared list | `Shared Negative Keyword` | List ID | Same |
| Add a keyword | `Keyword` | Ad group ID, or ad group and campaign name | Only with the keyword's `Id` |
| Change keyword bid | `Keyword` | Keyword `Id` | Yes, write the old bid |
| Broad match negative | None | Not supported | |

All rows above are confirmed by the platform.

**Danger.** A `Campaign Negative Keyword` or `Ad Group Negative Keyword` row with `Status` = `Deleted` and a `Parent Id` but no `Id` deletes every negative in that campaign or ad group. Never write a delete row without an `Id`.

## A. Search term report

Sources:

- File structure: https://learn.microsoft.com/en-us/advertising/guides/reports?view=bingads-13
- API columns: https://learn.microsoft.com/en-us/advertising/reporting-service/searchqueryperformancereportcolumn?view=bingads-13
- Web report: https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_conc_aboutsearchqueryreport
- Column glossary: https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_conc_reportfields
- Download formats: https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_proc_createreport

There are two exports in the web interface: Campaigns > Keywords > Search terms > Download, and Reporting > Templates > Performance > Search terms. A third version comes from the API. Their headers differ.

### File layout

Confirmed by the platform for API files. Microsoft's own example:

```csv
"Report Name: My Keyword Performance Report"
"Report Time: 2/7/2020"
"Time Zone: (GMT-08:00) Pacific Time (US & Canada); Tijuana"
"Last Completed Available Day: 2/8/2020 10:15:00 PM (GMT)"
"Last Completed Available Hour: 2/8/2020 10:15:00 PM (GMT)"
"Report Aggregation: Summary"
"Report Filter: "
"Potential Incomplete Data: true"
"Rows: 5"

"AccountId","CampaignId","Keyword","KeywordId","DeviceType","Clicks"
"YourAccountId","YourCampaignId","red shoes","123","Computer","35"

"@2020 Microsoft Corporation. All rights reserved. "
```

Blank lines around the table are described by Microsoft but are placed here by assumption. Skip blank lines wherever they are.

| Metadata line | Meaning |
| --- | --- |
| `Report Time` | One date, or start and end separated by a comma: `2/1/2020, 2/7/2020` |
| `Last Completed Available Day` | Time of the last finished processing, in UTC |
| `Potential Incomplete Data` | `true` means the last day may still change |
| `Rows` | Number of data rows. Compare it with the parsed count to find cut-off files |

- The metadata and the footer can be switched off, so the header row can be line 1.
- The footer year changes. Microsoft's example starts with `@`. Match on `Microsoft Corporation` and not on a copyright sign.
- Report headers are always in English in downloads from the Campaigns page tables, whatever the language of the data (https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_conc_downloadtableasreport).

### API headers

Confirmed by the platform. The header equals the requested column name and the order follows the request.

```text
AccountName
AccountNumber
AccountId
TimePeriod
CampaignName
CampaignId
AdGroupName
AdGroupId
AdId
AdType
DestinationUrl
BidMatchType
DeliveredMatchType
CampaignStatus
AdStatus
Impressions
Clicks
Ctr
AverageCpc
Spend
AveragePosition
SearchQuery
Keyword
AdGroupCriterionId
Conversions
ConversionRate
CostPerConversion
Language
KeywordId
Network
TopVsOther
DeviceType
DeviceOS
Assists
Revenue
ReturnOnAdSpend
CostPerAssist
RevenuePerConversion
RevenuePerAssist
AccountStatus
AdGroupStatus
KeywordStatus
CampaignType
CustomerId
CustomerName
AllConversions
AllRevenue
AllConversionRate
AllCostPerConversion
AllReturnOnAdSpend
AllRevenuePerConversion
Goal
GoalType
AbsoluteTopImpressionRatePercent
TopImpressionRatePercent
AverageCpm
ConversionsQualified
AllConversionsQualified
AssetGroupName
AssetGroupId
AssetGroupStatus
MarketingObjective
Channel
SubChannel
```

### Web headers

The exact header row of a web download is not confirmed. These names come from Microsoft's column glossary, which describes the columns as shown in the web interface:

```text
Account
Account ID
Account number
Campaign
Campaign ID
Ad group
Ad group ID
Keyword
Keyword ID
Search query
Bid match type
Delivered match type
Impressions
Clicks
Click-through rate (CTR)
Avg. CPC
Spend
Conversions
Conversion rate
Cost per acquisition (CPA)
Revenue
Return on ad spend (ROAS)
Currency
```

The glossary says `Search query`. The report itself is named "Search term". Accept both, and let the user map the rest. The glossary also states that some columns are renamed in the downloaded file, so on-screen names are no proof of file names.

| Column | Meaning |
| --- | --- |
| `Bid match type` | Match type of the keyword that was bid on |
| `Delivered match type` | Match type that was used to show the ad |
| `Spend` | Cost in the account currency |
| `Revenue` | Conversion value reported by the advertiser |
| ROAS | In the web glossary: revenue divided by spend as a percentage. In the API: a plain ratio. Recalculate it from revenue and spend |
| `Conversions` (API) | Returns 0 since 2022 according to Microsoft. Use `ConversionsQualified` |

A Conversions column that holds only zeros can mean "wrong column requested" in an API file. Warn before marking every term as wasted spend.

### Match type values

Confirmed by the platform.

`BidMatchType`:

```text
Broad
Exact
Phrase
Unknown
```

`DeliveredMatchType`:

```text
Broad
Exact
Exact (close variant)
Phrase
Phrase (close variant)
Unknown
```

`AIOptimized` is a delivered match value for AI Max traffic (https://learn.microsoft.com/en-us/advertising/bulk-service/keyword?view=bingads-13). `Predictive` is listed for the keyword report. The label used in web downloads is not confirmed for either.

### File types and number formats

- Web report download: `.zip (CSV)`, `.zip (TSV)` or `.xlsx`. The CSV arrives inside a ZIP.
- API: CSV, TSV or XML, also compressed.
- API format version 1.0 is the default. It writes thousands separators in `Revenue`, `AllRevenue`, `Assists` and `ExtendedCost` (`1,000.00`). Version 2.0 removes them (`1000.00`).
- Dates in the metadata lines are `M/D/YYYY`.
- Hourly periods are `3/15/2020 12:00:00 AM|7` in version 1.0 and `2020-03-15|7` in version 2.0.
- `ConversionsQualified` is a decimal number.
- Numbers can follow a European format when the account uses such a locale. Microsoft warns about this for file import (https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_proc_aboutcreatinganimportfile).
- ID columns in bulk downloads from the web are enclosed in brackets for CSV and Excel files, so that Excel does not round them (https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_conc_bulkdownload). Strip `[` and `]` from IDs. Keep IDs as text.

### Privacy, attribution and timing

| Topic | Fact | Confidence |
| --- | --- | --- |
| Hidden terms | Only terms with a significant number of clicks are listed. No number is published. API pages say "in the last 30 days", the web page says "in the specified time period" | Platform |
| Other terms | The Keywords > Search Terms view has an `Other search terms` row. The report download does not | Platform, https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_proc_searchterm |
| Retention | 36 months for daily to summary data, 1 month for hourly | Platform, https://learn.microsoft.com/en-us/advertising/guides/report-data-retention-time-periods?view=bingads-13 |
| Time zone | Web reports use the account time zone by default and it can be changed per report. API reports default to Pacific Time | Platform |
| Delay | Clicks take up to 2 hours and conversions up to 3 hours | Platform |
| Restatement | Invalid traffic corrections can take a week or more | Platform |

## B. Bulk upload

Sources, all confirmed by the platform:

- Web upload: https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_conc_bulkupload
- Editing rules: https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_conc_bulkediting
- Who has it: https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_conc_aboutbulk
- Schema: https://learn.microsoft.com/en-us/advertising/bulk-service/bulk-file-schema?view=bingads-13
- API upload: https://learn.microsoft.com/en-us/advertising/guides/bulk-download-upload?view=bingads-13

### Where the file can be used

| Route | Access | Accepts this schema |
| --- | --- | --- |
| Tools > Bulk actions > Bulk uploads > Uploads | Only customers with a Microsoft account manager | Yes, plus an `Account ID` column |
| Bulk API | Developer token | Yes |
| Import > Import from file | All accounts, as far as the help page says | Other headers: Microsoft Advertising format or Google Ads format, with a column matching step. The template sits behind a login |

The web upload shows a preview before anything changes. After "Apply changes" there is no automatic undo.

### Rules for the web upload

- Required columns in every file: `Type`, ID, Parent ID, Account ID and `Name`. Microsoft writes these as "ID", "Parent ID" and "Account ID" on the web help pages and as `Id` and `Parent Id` in the schema. Whether case matters is not confirmed. A file made for the Bulk API needs the Account ID column added.
- Keep the `Format Version` row. Its value goes in the `Name` column. The web help accepts `5` or `6`. The API accepts only `6.0`.
- Save as Unicode Text with a `.csv` name, says the web help. The API wants UTF-8 with a byte order mark.
- A ZIP may contain one file only.
- An empty cell is ignored. `delete_value` clears an optional field.
- Column order is free in the API. The web help asks users to keep the order of the download.
- Result file: the `Result` column has `#OK` or `#Error`, and added rows have `#ErrorDetail`.

### Columns

Header row that covers negatives, keywords and bid changes. It is Microsoft's example header for keywords cut to the needed columns, plus `Account ID`:

```text
Type
Status
Id
Parent Id
Account ID
Campaign
Ad Group
Client Id
Keyword
Match Type
Bid
Name
```

| Column | Meaning |
| --- | --- |
| `Type` | Record type |
| `Status` | `Active`, `Paused` (keywords only), `Deleted` |
| `Id` | ID of the keyword or negative. Empty when adding |
| `Parent Id` | Campaign ID for campaign negatives, ad group ID for keywords and ad group negatives, list ID for shared negatives |
| `Client Id` | Free text up to 100 characters. Microsoft copies it to the result file. Put the Negsift change ID here |
| `Match Type` | Negatives: `Exact`, `Phrase`. Keywords: `Exact`, `Phrase`, `Broad` |
| `Bid` | Number without a currency sign. Empty means the ad group bid |

### Add negatives

Reference pages: https://learn.microsoft.com/en-us/advertising/bulk-service/campaign-negative-keyword?view=bingads-13 and https://learn.microsoft.com/en-us/advertising/bulk-service/ad-group-negative-keyword?view=bingads-13 and https://learn.microsoft.com/en-us/advertising/bulk-service/shared-negative-keyword?view=bingads-13

```csv
Type,Status,Id,Parent Id,Account ID,Campaign,Ad Group,Client Id,Keyword,Match Type,Bid,Name
Format Version,,,,,,,,,,,6.0
Campaign Negative Keyword,Active,,111,999,Shoe campaign,,chg-1,free,Exact,,
Ad Group Negative Keyword,Active,,222,999,Shoe campaign,Running shoes,chg-2,repair,Phrase,,
Shared Negative Keyword,Active,,333,999,,,chg-3,jobs,Exact,,
```

- Campaign negative: `Parent Id` or `Campaign` is required.
- Ad group negative: `Parent Id` or `Ad Group` is required. Ad group names are unique only inside a campaign, so write `Campaign` as well when there is no ID.
- Shared negative: `Parent Id` (the list ID) is required. The search term report does not contain it.
- Negatives can be added and deleted. They cannot be edited.

Undo:

```csv
Type,Status,Id,Parent Id,Account ID,Campaign,Ad Group,Client Id,Keyword,Match Type,Bid,Name
Format Version,,,,,,,,,,,6.0
Campaign Negative Keyword,Deleted,444,111,999,,,chg-1,,,,
```

`Id` is required and is created by Microsoft at upload time. An undo file can be built only after the user brings back the upload result file or a new bulk download. The API result file contains new IDs when errors and results are both requested. For the web result file this is not confirmed.

### Add an exact keyword

Reference page: https://learn.microsoft.com/en-us/advertising/bulk-service/keyword?view=bingads-13

```csv
Type,Status,Id,Parent Id,Account ID,Campaign,Ad Group,Client Id,Keyword,Match Type,Bid,Name
Format Version,,,,,,,,,,,6.0
Keyword,Active,,222,999,Shoe campaign,Running shoes,chg-4,red running shoes,Exact,0.75,
```

Keywords can be added to Search campaigns only. Undo: `Status` = `Deleted` with the keyword's `Id`. A deleted item cannot be restored. An undo with `Status` = `Paused` also needs the `Id`.

### Change a keyword bid

```csv
Type,Status,Id,Parent Id,Account ID,Campaign,Ad Group,Client Id,Keyword,Match Type,Bid,Name
Format Version,,,,,,,,,,,6.0
Keyword,,555,222,999,,,chg-5,,,0.60,
```

- `Id` is required. The report must include the keyword ID column.
- `Parent Id` or `Ad Group` is required.
- Leave `Status` empty so that it does not change.
- Undo: the same row with the old bid, or `delete_value` if the keyword used the ad group bid.

### When a bid change has no effect

Source: https://learn.microsoft.com/en-us/advertising/guides/budget-bid-strategies?view=bingads-13 and https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_conc_bidstrategy

- Enhanced CPC uses keyword bids as its starting point. Bid changes work.
- Maximize conversions and Target CPA: keyword bids cannot be changed, according to the web help. Maximize clicks also sets bids by itself.
- Manual CPC is not available for ordinary Search campaigns. Setting it is ignored and the campaign becomes Enhanced CPC.
- The report has no bid strategy column. The bulk download has one on the campaign row and an `Inherited Bid Strategy Type` column on keyword rows.

## Limits

| Limit | Value |
| --- | --- |
| File size | 100 MB |
| Rows | 4,000,000 |
| Keyword and negative length | 100 characters |
| Keywords per ad group | 20,000 |
| Negatives per campaign and per ad group | 20,000 each |
| Negatives per account | 5,000,000 |
| Shared lists per account | 20 |
| Negatives per shared list | 5,000 |
| Account-level negatives | 1,000 |
| Bid in USD, EUR, GBP | 0.05 to 1,000.00 |
| Bid in CAD | 0.05 to 1,000.00 |
| Bid in AUD | 0.01 to 1,000.00 |

Sources: https://learn.microsoft.com/en-us/advertising/guides/entity-hierarchy-limits?view=bingads-13 and https://learn.microsoft.com/en-us/advertising/guides/currencies?view=bingads-13. The currency page has every currency and says the values can change. Shopping product bids have a lower minimum of 0.01 in most markets.

Negative keywords do not support these characters: `, . / ; ' [ ] = - \ < > ? : " | + _ ~ ! @ # $ % ^ & * ( ) { }` and the backtick. `'s` and `'t` are allowed. Unsupported characters are replaced, so `w-omens shoes` becomes `w omen's shoes` in Microsoft's example. Source: https://learn.microsoft.com/en-us/advertising/msa-help/hlp_ba_conc_aboutnegativekeywords

Plurals and misspellings are not covered by a negative. Each one needs its own entry.

## Not confirmed

- The exact header row, metadata lines and footer of a search term report downloaded from the web interface.
- Text encoding of web report downloads.
- Percent format in web downloads (`2.13%` or `2.13`).
- Whether a totals row is included in either web export, and its label.
- The placeholder for empty values.
- Whether the web bulk upload treats `Id` and `ID`, or `Account Id` and `Account ID`, as the same header.
- Whether the web result file lists the new IDs.
- The headers of the "Import from file" template. Whether negatives can be deleted through that route.
- A word limit per keyword.
- Microsoft's pages disagree on how many shared lists one campaign can use: one list in the negative keywords guide, any number in the limits page.
