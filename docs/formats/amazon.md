# Amazon Ads file formats

Checked on 27 December 2026. This page covers the search term reports Amazon Ads exports and the bulksheets it accepts back.

Confidence labels:

- **Amazon**: stated on an Amazon page that was opened and read.
- **Real file**: seen in a file exported from an Amazon Ads account and published in a public repository.
- **Third party**: stated in another project's code or notes. The original file was not available.
- **Not confirmed**: no usable source.

Where a header has a trailing space, it is shown in quotes. Source links are listed at the end as [A1], [T1] and so on.

## 1. Dates that affect these formats

Source: [A1], page updated 22 December 2026. Confidence: Amazon.

| Date | What Amazon says |
|---|---|
| 8 June 2026 | "You can start manually moving saved reports and scheduled reports to the new reporting page." |
| 18 January 2027 | "On this date, net new report creation and editing will be disabled. Existing reports will remain available in read-only mode and will continue to deliver until shutdown." |
| 31 January 2027 | "The old report centers are permanently decommissioned. All remaining saved reports, schedules, and historical data are deleted. You will lose access immediately." |

Amazon adds: "These dates are subject to change."

Other dates in circulation come from earlier versions:

- 17 December 2026 as the read-only date was reported on 25 November 2026 [T1]. A later article (7 December 2026) says Amazon's page, updated 3 December, now lists 18 January 2027 [T2]. The live page agrees with 18 January.
- 31 December 2026 as the shutdown date is still on Amazon's June 2026 launch announcement [A2].

A user can hold legacy files after January 2027, so both report formats need to be read.

The Sponsored Products retailer dimension was not yet in unified reporting on 22 December 2026. Amazon lists it as coming before shutdown [A1].

## 2. Legacy Sponsored Products search term report

Console path: Measurement & Reporting, Sponsored ads reports, Sponsored Products, Search term. One sheet, no banner row.

### Header, seller account, summary time unit

Names: Amazon [A3] [A4], both partial. Order and full set: third party [T3] [T4]. Trailing spaces: third party, from several independent parsers [T5] [T6] [T7].

```text
Start Date
End Date
Portfolio name
Currency
Campaign Name
Ad Group Name
Targeting
Match Type
Customer Search Term
Impressions
Clicks
Click-Thru Rate (CTR)
Cost Per Click (CPC)
Spend
"7 Day Total Sales "
"Total Advertising Cost of Sales (ACOS) "
Total Return on Advertising Spend (ROAS)
7 Day Total Orders (#)
7 Day Total Units (#)
7 Day Conversion Rate
7 Day Advertised SKU Units (#)
7 Day Other SKU Units (#)
"7 Day Advertised SKU Sales "
"7 Day Other SKU Sales "
```

With the daily time unit, one `Date` column replaces `Start Date` and `End Date`. A saved console request for the daily report lists `Date` first and then the same columns in the same order [T4].

### Known header variants

| Variant | Confidence |
|---|---|
| `Retailer` and `Country` between `Ad Group Name` and `Targeting` | Third party [T3] |
| Trailing space present on some sales and ACOS headers and absent on others | Third party [T5] [T6] [T7]. A real targeting report has `"Total Advertising Cost of Sales (ACOS) "` [T8] |
| Currency symbol in the header: `7 Day Total Sales (₹)`, `7 Day Advertised SKU Sales (₹)`, `7 Day Other SKU Sales (₹)` | Real file, Indian account, targeting and impression share reports [T8]. `($)` appears only in third-party parsers |
| `ACoS` and `RoAS` capitalisation | Amazon [A4] and third party [T5] |
| Vendor account: `14 Day Total Sales `, `14 Day Total Orders (#)`, `14 Day Total Units (#)`, `14 Day Conversion Rate`, `14 Day Advertised ASIN Units (#)`, `14 Day Brand Halo ASIN Units (#)`, and the matching sales columns | Amazon for most names [A3]; order from a third party [T6] |
| New names: `Purchases`, `Sales`, `Units sold`, `Purchase rate`, `Sales (promoted)`, `Units sold (promoted)`, `Sales (halo)`, `Units sold (halo)` | Amazon lists these as column names on the report's help page, with "formerly known as" notes [A3]. Whether a downloaded legacy file uses them is not confirmed |

A parser should trim, collapse whitespace, ignore case, and drop a bracketed currency symbol before matching.

### Cell values

| Field | What to expect | Confidence |
|---|---|---|
| Dates, xlsx | Real Excel dates with format `MMM dd, yyyy` or `mmm d, yyyy` | Real file, sibling reports from the same page [T8] |
| Dates, csv | `Jul 11, 2026` | Third party. The sample had been anonymised [T9] |
| Dates, per Amazon help | `YYYY-MM-DD` | Amazon [A3]. This disagrees with the files above |
| Start and end date | They can differ from row to row within one report. Two rows of one summary file had 6 Feb to 15 Mar and 1 Feb to 14 Mar | Real file, targeting report [T8] |
| Money, xlsx | Usually a number with a currency cell format | Real file [T8] |
| Money, some files | Text with a symbol: `$1.10`, `Rs.8707.78` | CSV sample [T9] and a real impression share xlsx [T8] |
| Rates, xlsx | Fractions: `0.0256` means 2.56% | Real file [T8] |
| Rates, csv | Text such as `0.81%` | Third party [T9] |
| ACOS with no sales | Empty | Real file [T8] |
| `Portfolio name` with no portfolio | `No Portfolio` | Real file [T8] |
| `Match Type` | `BROAD`, `PHRASE`, `EXACT`, or `-` for automatic and product targets | Real file, sibling reports [T8] |
| `Targeting` | Keyword text, `asin="B0..."`, `category="..."`, `close-match`, `loose-match`, `substitutes`, `complements`. `*` was seen for automatic targeting in an older impression share report | Real file for `asin="..."` [T8]; third party for the rest [T10] |
| `Customer Search Term` | A phrase, a lower-case ASIN such as `b00ipgvvz4`, or `*` when a product page placement has no search keyword | Amazon [A3] [A5]. The `*` rule is stated for the API report |

### Meaning

- Seller accounts use a 7 day window after the click. Vendor accounts use 14 days. Confidence: Amazon [A3].
- The report goes back 65 days. Confidence: Amazon [A3].
- This report has no campaign, ad group or keyword IDs. It cannot be turned into an upload file without a bulksheet download for the same account.

## 3. Legacy Sponsored Brands search term report

Confidence: third party. No raw export was found, so treat the order as not confirmed. The names come from two independent mappings of the console report [T11] [T12].

```text
Date
Portfolio name
Currency
Campaign Name
Ad Group Name
Targeting
Match Type
Customer Search Term
Cost type
Impressions
Viewable Impressions
Clicks
Click-Thru Rate (CTR)
Spend
Cost Per Click (CPC)
Cost per 1,000 viewable impressions (VCPM)
Total Advertising Cost of Sales (ACOS)
Total Return on Advertising Spend (ROAS)
14 Day Total Sales
14 Day Total Orders (#)
14 Day Total Units (#)
14 Day Conversion Rate
Total Advertising Cost of Sales (ACOS) - (Click)
Total Return on Advertising Spend (ROAS) - (Click)
14 Day Total Sales - (Click)
14 Day Total Orders (#) - (Click)
14 Day Total Units (#) - (Click)
```

- One source writes `Cost Type` [T12].
- The summary version should have `Start Date` and `End Date` in place of `Date`, as the other Sponsored Brands reports do. Not confirmed for this report.
- A Sponsored Brands campaign report header in [T6] has a different dash before `(Click)` and `(₹)` after sales columns. Normalise dashes before matching.
- The window is 14 days for every account type. Confidence: Amazon [A4].
- There are two sets of conversion columns. The plain set includes conversions after a view on campaigns billed per 1,000 viewable impressions. The `(Click)` set counts clicks only.
- A separate Sponsored Brands Video search term export: Amazon's older API page mentions Sponsored Brands Video as an ad type for this report [A4]. A separate header for it is not confirmed.

## 4. Search term sheets inside a bulksheet download

These sheets carry the IDs that uploads need. They are read-only.

Sources: [A6] for descriptions, a real October 2026 export from a UK account [T13], and a header listing from a July 2026 Italian account in English [T14].

### Sheet `SP Search Term Report`

Confidence: real file. 27 columns.

```text
Product
Campaign ID
Ad group ID
Keyword ID
Product Targeting ID
Campaign name (Informational only)
Ad group name (Informational only)
Portfolio name (Informational only)
State
Campaign state (Informational only)
Bid
Keyword text
Match type
Product targeting expression
Resolved product targeting expression (Informational only)
Customer search term
Impressions
Clicks
Click-through rate
Spend
Sales
Orders
Units
Conversion rate
ACOS
CPC
ROAS
```

### Sheet `SB Search Term Report`

Confidence: third party, two listings agree [T3] [T14]. 25 columns. It has no portfolio column and no resolved expression column.

```text
Product
Campaign ID
Ad group ID
Keyword ID
Product Targeting ID
Campaign name (Informational only)
Ad group name (Informational only)
State
Campaign state (Informational only)
Bid
Keyword text
Match type
Product targeting expression
Customer search term
Impressions
Clicks
Click-through rate
Spend
Sales
Orders
Units
Conversion rate
ACOS
CPC
ROAS
```

### Header case

Header case changes between accounts. UK and Italian accounts in English show `Ad group ID`, `Keyword text`, `Match type` and `Bid optimisation` [T13] [T14]. Other listings show `Ad Group ID`, `Keyword Text`, `Match Type` and `Bid Optimization` [T3] [T6]. Amazon's own page writes `Campaign Id` and `Keyword Id (Read only)` [A6]. Match without case, and accept both `-isation` and `-ization`.

### Values

All from the real file [T13] unless marked.

| Field | Value |
|---|---|
| IDs | Stored as text. Up to 15 digits in this file |
| `Keyword ID` and `Product Targeting ID` | One is filled and the other is empty |
| `Match type` | `Broad`, `Exact` (and `Phrase`). Empty for automatic targets, where the legacy report has `-` |
| `Product targeting expression` | `close-match`, `loose-match` and so on. Empty for keyword rows |
| `State` | Lower case: `enabled`, `paused`. This is the state of the keyword or target |
| `Click-through rate`, `Conversion rate`, `ACOS` | Fractions with a percent cell format |
| `ACOS` with no sales | `0`, where the legacy report leaves it empty |
| Money | Plain numbers. No currency column |

Points to handle:

- The sheet has no date column. The file name usually holds the range: `bulk-<entity>-<YYYYMMDD>-<YYYYMMDD>-<epochms>.xlsx`. A file named `<uuid>-UnifiedWorkbook.xlsx` has also been seen. Confidence: third party [T15].
- Amazon says the selected date range "does not affect the search term report metrics, which will be a 7-day lookback window" [A6]. In the real file, clicks, spend, orders and sales on this sheet add up exactly to the campaign rows for all five campaigns that had clicks. The sheet therefore covered the same dates as the campaign sheet. Read the 7 days as the attribution window, for sellers and vendors alike. This rests on one file.
- Amazon's page describes click-through rate as impressions divided by clicks, and conversion rate as orders divided by sales [A6]. Both are wrong against the data. Recalculate them.
- A bulksheet download covers at most 60 days. Confidence: Amazon [A7].
- `Performance data` can be unticked when exporting, which removes the metrics. Confidence: Amazon [A8].

### Reading the workbook

- The worksheet `<dimension>` tag can be wrong. In the sample files it is `A1` or `A1:BB1` on sheets with hundreds of rows. A reader that trusts it returns the header only, with no error. Confidence: real file [T13] and third party [T15].
- The workbook has other sheets: `Portfolios`, brand assets, `Config`, and a small version sheet whose name varies (`Sheet3`, `Sheet9`). It is hidden in the sample. Confidence: real file.
- Recent exports may also have a sheet named `SP_COLUMN_IDS` that gives each column a fixed, language-neutral ID. Confidence: third party [T15].
- Extra columns have been added before the metrics. Find columns by name.
- A Sponsored Brands campaign can appear on both Sponsored Brands sheets. Count it once. Confidence: third party [T15].

## 5. Unified reporting export

Sources: Amazon's dictionaries [A9] [A10] [A11] [A12], a real CSV from a UK seller account covering 11 August to 13 September 2026 [T13], and a written profile of a 91 column, 20,687 row export [T16].

The user picks the columns, so there is no fixed header. Amazon requires one time dimension, one level of detail and one metric [A13].

### Header of a real search term export

Confidence: real file. CSV with a byte order mark and CRLF line endings.

```text
Budget currency
Date range
Advertiser account ID
Advertiser account name
Portfolio ID
Portfolio name
Campaign ID
Campaign name
Ad group ID
Ad group name
Search term
Impressions
Clicks
CTR
Total cost
Purchases
Sales
Units sold
Cost per purchase
Purchase rate
ROAS
Purchases (promoted)
Sales (promoted)
Units sold (promoted)
Cost per purchase (promoted)
Purchase rate (promoted)
ROAS (promoted)
Purchases (halo)
Sales (halo)
Units sold (halo)
Purchases (new to brand)
Sales (new to brand)
Units sold (new to brand)
Cost per purchase (new to brand)
Purchase rate (new to brand)
ROAS (new to brand)
Detail page views
Cost per detail page view
Detail page view rate
```

This export has no targeting, match type or ad product column. Users need to add `Ad product`, `Target ID`, `Targeting` and `Targeting match type` to their report.

### Column names

Labels and former names: Amazon [A9] [A10] [A11]. API field names: Amazon [A14]. "Seen" means the label appeared as a header in an export: "file" for the real CSV, "notes" for [T16] or its importer.

| Unified label | API field | Former sponsored ads name | Seen |
|---|---|---|---|
| Date range | `dateRange.value` | Start Date / End Date | file |
| Date | `date.value` | Date | no |
| Budget currency | `budgetCurrency.value` | not given | file |
| Ad product | `adProduct.value` | not given | notes |
| Portfolio ID | `portfolio.portfolioId` | not given | file |
| Portfolio name | `portfolio.name` | Portfolio name | file |
| Campaign ID | `campaign.id` | Campaign ID | file |
| Campaign name | `campaign.name` | Campaign name | file |
| Ad group ID | `adGroup.id` | Ad group ID | file |
| Ad group name | `adGroup.name` | Ad group name | file |
| Target ID | `adGroupTarget.id` | not given | notes |
| Targeting | `targeting.value` | Targeting | notes |
| Targeting match type | `targetingMatchType.value` | Match type | notes |
| Search term | `searchTerm.value` | Search term | file |
| Impressions | `metric.impressions` | Impressions | file |
| Clicks | `metric.clicks` | Clicks | file |
| CTR | `metric.ctr` | Clickthrough rate | file |
| CPC | `metric.cpc` | Cost-per-click | no |
| Total cost | `metric.totalCost` | Spend | file |
| Total cost (converted) | `metric.totalCostConverted` | not given | no |
| Purchases | `metric.purchases` | Orders, 7 or 14 day total orders | file |
| Sales | `metric.sales` | 7 or 14 day total sales | file |
| Units sold | `metric.unitsSold` | 14 day total units | file |
| ROAS | `metric.roas` | Return on advertising spend (ROAS) | file |
| Purchase rate | `metric.purchaseRate` | none | file |
| Purchase rate over clicks | `metric.purchaseRateOverClicks` | 14 day conversion rate | no |
| Purchases (promoted) | `metric.purchasesPromoted` | Advertised SKU or ASIN orders | file |
| Sales (promoted) | `metric.salesPromoted` | Advertised SKU or ASIN sales | file |
| Units sold (promoted) | `metric.unitsSoldPromoted` | Advertised SKU or ASIN units | file |
| Purchases (halo) | `metric.purchasesHalo` | Other SKU or brand halo orders | file |
| Sales (halo) | `metric.salesHalo` | Other SKU or brand halo sales | file |
| Units sold (halo) | `metric.unitsSoldHalo` | Other SKU or brand halo units | file |

Amazon's API migration page also uses `target.value` and `target.matchType` for targeting [A15]. The dimension pages use the names in the table. These are API names and should not be expected in a console export.

ACOS has no equivalent in unified reporting [A1]. Calculate it as `Total cost / Sales`.

`Purchase rate` is purchases divided by impressions [A11]. The real file agrees: 2 purchases on 3,363 impressions and 29 clicks shows `0.0595%`. Amazon's help page for the legacy report uses the same label for purchases divided by clicks [A3]. Never import it as a conversion rate. Use `Purchases / Clicks`.

### Values

| Field | Value | Confidence |
|---|---|---|
| IDs in CSV | Wrapped as a formula: `="97105648594138"`. In raw CSV this is `"=""97105648594138"""` | Real file |
| `Campaign ID`, `Ad group ID` | The same numeric IDs as in the bulksheet. IDs matched between the CSV and the bulksheet export of one account | Real file, one account |
| `Date range` | `Aug 25, 2026 - Sep 12, 2026`. One day is `Aug 21, 2026 - Aug 21, 2026` | Real file |
| `Date` format in a daily export | | Not confirmed |
| Rates | Text with four decimals: `4.0000%` | Real file |
| Money | Plain `1.42`. No symbol. The currency is in `Budget currency` | Real file |
| No portfolio | `Portfolio ID` is `-1` and `Portfolio name` is `No Portfolio` | Real file |
| No value | Empty cell. A measured zero is `0` | Amazon, for the API CSV [A16]. The real file agrees |
| `Targeting match type` | `BROAD`, `PHRASE`, `EXACT`, `TARGETING_EXPRESSION_PREDEFINED` (automatic), `TARGETING_EXPRESSION` (product) | Third party [T16] |

### Meaning

- `Date range` differs from row to row. It is the first and last day that row had activity. The report period is the earliest start to the latest end, which can still be shorter than the period requested.
- In the real CSV, each campaign, ad group and term appears once. Summing its rows gives the same clicks, spend and purchases per campaign as the bulksheet export. Rows of one file can be summed. Rows from two files with overlapping periods cannot.
- With more dimensions, Amazon can split one item into a traffic row and a separate conversion row with zero clicks. Sum rows with the same key. Do not remove them as duplicates. Confidence: third party [T16].
- `Sales`, `Purchases`, `Units sold` and `ROAS` follow the campaign default: 7 days for Sponsored Products sellers, 14 days for Sponsored Products vendors, 14 days for Sponsored Brands. Confidence: Amazon [A12].
- Conversions are counted on the date of the ad interaction. Confidence: Amazon [A12]. Totals for a Sponsored Brands period can differ from older reports that used the conversion date.
- Search terms are not available for legacy Sponsored Brands campaigns (campaigns without ad groups). Confidence: Amazon [A12].
- Maximum period in one report: 120 days with a daily breakdown and 6 years for a date range total. Confidence: Amazon, for the API [A17]. The console help gives 24 months of daily history [A12]. The console page with exact limits needs a sign-in.
- XLSX output from the console was not seen. Not confirmed.

## 6. Bulksheets upload format

Sources: [A7] [A18] [A19] [A20] [A21] [A22] [A23], and a real UK export with an upload error report [T13].

### File rules

| Rule | Confidence |
|---|---|
| Upload `.xlsx`. A 2020 Amazon guide also lists `.xls` [A24]. The upload control accepts `.xlsx` only [T15] | Amazon and third party |
| The first three headers on every sheet must be `Product`, `Entity`, `Operation` | Real error report [T13] |
| One sheet that breaks this rule fails the whole file with "no change was applied". The hidden version sheet from a downloaded export caused it. Write only the sheets that hold changes | Real error report [T13] |
| Two columns with the same header fail the file | Amazon [A20] |
| Rows with an empty `Operation` are ignored | Amazon [A19] |
| Informational and metric columns are ignored | Amazon [A21] |
| Each entity ID can appear on one row only. Put a bid change and a state change on the same row | Amazon [A20] |
| An error in one row can stop other rows with "This row was not processed due to errors from other rows" | Amazon [A20] |
| Numbers use a decimal point, no thousands separator and no currency symbol | Amazon [A22] |
| Bids are rounded to 2 decimals | Amazon [A22] |
| Dates are `YYYYMMDD` | Amazon [A22] |
| Up to five files in one upload action, each processed separately | Amazon [A8] |
| Maximum rows and maximum file size | Not confirmed. The 1,000 row limit in Amazon's docs is for Amazon DSP only |

### Sheet names

| Sheet | Confidence |
|---|---|
| `Sponsored Products Campaigns` | Real file |
| `SB Multi Ad Group Campaigns` (current Sponsored Brands) | Third party, two listings [T3] [T14]. Amazon's page calls it "SB multi-ad group campaigns" |
| `Sponsored Brands Campaigns`, also seen as `Sponsored Brands campaigns` (legacy Sponsored Brands) | Third party [T3] [T14] |

Sheet names are translated in other languages.

### Sponsored Products header, blank template

Confidence: Amazon [A18]. 31 columns.

```text
Product
Entity
Operation
Campaign ID
Ad Group ID
Portfolio ID
Ad ID
Keyword ID
Product Targeting ID
Campaign Name
Ad Group Name
Start Date
End Date
Targeting Type
State
Daily Budget
SKU
ASIN
Ad Group Default Bid
Bid
Keyword Text
Match Type
Bidding Strategy
Placement
Percentage
Product Targeting Expression
Audience ID
Shopper Cohort Percentage
Shopper Cohort Type
Sites
Off-Amazon ad serving
```

Real templates can also have `Native Language Keyword` and `Native Language Locale` before `Match Type`. US accounts may have video columns since 9 December 2026: `Video Asset ID`, `Video Headline`, `Video Description`, `Video Status`, `Video Optimized Text` [A23].

### Sponsored Products header, downloaded file

Confidence: real file, UK account, October 2026 [T13]. 54 columns.

```text
Product
Entity
Operation
Campaign ID
Ad group ID
Portfolio ID
Ad ID
Keyword ID
Product Targeting ID
Campaign name
Ad group name
Campaign name (Informational only)
Ad group name (Informational only)
Portfolio name (Informational only)
Start date
End date
Targeting type
State
Campaign state (Informational only)
Ad Group State (Informational only)
Daily budget
SKU
ASIN (Informational only)
Eligibility status (Informational only)
Reason for ineligibility (Informational only)
Ad Group Default Bid
Ad Group Default Bid (Informational only)
Bid
Keyword text
Native language keyword
Native language locale
Match type
Bidding strategy
Placement
Percentage
Product targeting expression
Resolved product targeting expression (Informational only)
Audience ID
Shopper Cohort Percentage
Shopper Cohort Type
Segment Name (Informational only)
Sites
Off-Amazon ad serving
Impressions
Clicks
Click-through rate
Spend
Sales
Orders
Units
Conversion rate
ACOS
CPC
ROAS
```

On child rows, the names are in the `(Informational only)` columns. `Campaign name` is filled only on campaign rows.

Whether the uploader checks header case is not confirmed. Amazon said in June 2023 that both old and new spellings of renamed headers keep working [A8]. The safest header row is the one copied from the user's own download.

### Sponsored Brands header, multi-ad group

Confidence: Amazon [A25]. 43 editable columns.

```text
Product
Entity
Operation
Campaign ID
Portfolio ID
Ad Group ID
Ad ID
Keyword ID
Product Targeting ID
Campaign Name
Ad Group Name
Ad Name
Start Date
End Date
State
Brand Entity ID
Budget Type
Budget
Bid Optimization
Product Location
Bid
Placement
Percentage
Keyword Text
Match Type
Native Language Keyword
Native Language Locale
Product Targeting Expression
Landing Page URL
Landing Page ASINs
Landing Page Type
Brand Name
Consent To Translate
Brand Logo Asset ID
Brand Logo Crop
Custom Images
Creative Headline
Creative ASINs
Video Asset IDs
Subpages
Product Exclusions
Ad Title
Sites
```

A downloaded sheet has about 75 columns, including informational and metric ones [T14]. `Ad Group ID` comes after `Portfolio ID` here and before it on the Sponsored Products sheet.

### Sponsored Brands header, legacy

Confidence: Amazon [A26]. 32 columns.

```text
Product
Entity
Operation
Campaign ID
Draft Campaign ID
Portfolio ID
Ad Group ID
Keyword ID
Product Targeting ID
Campaign Name
Start Date
End Date
State
Budget Type
Budget
Bid Optimization
Bid Multiplier
Bid
Keyword Text
Match Type
Product Targeting Expression
Ad Format
Landing Page URL
Landing Page ASINs
Brand Entity ID
Brand Name
Brand Logo Asset ID
Brand Logo URL
Creative Headline
Creative ASINs
Video Media IDs
Creative Type
```

Campaigns created before 15 November 2022 appear only on the legacy sheet. Confidence: Amazon [A27].

### Allowed values

| Column | Values |
|---|---|
| `Product` | `Sponsored Products`, `Sponsored Brands` |
| `Entity`, Sponsored Products | `Campaign`, `Ad group`, `Product ad`, `Keyword`, `Negative keyword`, `Bidding adjustment`, `Campaign negative keyword`, `Product targeting`, `Negative product targeting`, `Campaign negative product targeting`, `Video` |
| `Entity`, Sponsored Brands targeting | `Keyword`, `Negative keyword`, `Product targeting`, `Negative product targeting` |
| `Operation` | `Create`, `Update`, `Archive` |
| `State` | `enabled`, `paused`. Leave empty for `Archive`. `archived` is rejected on `Create` |
| `Match Type`, keyword | `exact`, `phrase`, `broad` |
| `Match Type`, negative | `negativeExact`, `negativePhrase` |

Notes on `Match Type`:

- Amazon's create guide gives `negativeExact` and `negativePhrase` [A18]. Its error guide gives **negative exact** and **negative phrase** and says values "are not case sensitive but must be spelled correctly" [A20]. A real export shows `Negative phrase` [T13]. The create guide's form is the documented one for creating.
- Amazon's help page of 9 December 2026 says to enter "exact," "broad," or "phrase" for negatives [A23]. The error guide lists that as a cause of rejection [A20]. Do not write those values on negative rows.
- There is no negative broad.

Language: downloads follow the user's profile language. Amazon says uploads can use any supported language [A28]. One project reports that translated match types were rejected and English was accepted [T15]. Write English values. German uses `Update`, and most other languages have their own word for each operation.

### Which IDs are needed

- Existing entities must be referred to by ID. A name in `Campaign ID` for an existing campaign fails with "can't be found in any parent entity row". Confidence: Amazon [A20].
- Text IDs work only for campaigns and ad groups created in the same file.
- IDs must come from a bulksheet. The IDs shown in the console usually start with `A` and are rejected. Confidence: Amazon [A20].
- Write IDs as text cells. Excel keeps 15 significant digits, and Amazon's examples include 16 digit IDs.
- `Archive` needs only the entity's own ID according to one Amazon page [A19]. Another says `Campaign ID` is required on every row [A20]. Fill the parent IDs as well.

### Rows per action, Sponsored Products

Columns not listed stay empty. Confidence: Amazon [A18] [A19] [A20]. The campaign negative product target row comes from [A39].

| Action | Entity | Operation | Campaign ID | Ad Group ID | Keyword ID | Product Targeting ID | State | Bid | Keyword Text | Match Type | Product Targeting Expression |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Add ad group negative | `Negative keyword` | `Create` | yes | yes | | | `enabled` | | yes | `negativeExact` or `negativePhrase` | |
| Add campaign negative | `Campaign negative keyword` | `Create` | yes | empty | | | `enabled` | | yes | `negativeExact` or `negativePhrase` | |
| Add ad group negative ASIN | `Negative product targeting` | `Create` | yes | yes | | | `enabled` | | | | `asin="B000000000"` |
| Add campaign negative ASIN | `Campaign negative product targeting` | `Create` | yes | empty | | | `enabled` | | | | `asin="B000000000"` |
| Change keyword bid | `Keyword` | `Update` | yes | yes | yes | | current state | new bid | | | |
| Change target bid | `Product targeting` | `Update` | yes | yes | | yes | current state | new bid | | | |
| Add exact keyword | `Keyword` | `Create` | yes | yes | | | `enabled` | optional | yes | `exact` | |
| Undo a keyword negative | same entity as created | `Archive` | yes | yes, if ad group level | yes | | empty | | | | |
| Undo an ASIN negative | same entity as created | `Archive` | yes | yes, if ad group level | | yes | empty | | | | |
| Undo a bid change | same as the change | `Update` | yes | yes | yes, or target ID | | current state | old bid | | | |
| Undo a new keyword | `Keyword` | `Archive` | yes | yes | yes | | empty | | | | |

`Product` is `Sponsored Products` on every row.

Details:

- Send the current `State` on bid updates. Amazon says the field "should almost always contain a value" [A19]. Copy it from the keyword or target row, so that a paused keyword stays paused.
- An empty `Bid` on a new keyword uses the ad group default bid.
- The ID of a new negative or keyword is unknown until the next download. An undo file for created items needs a fresh bulksheet export after the first upload. Match on campaign, ad group, text and match type.
- Archiving is permanent. The same keyword has to be created again to bring it back.
- Campaign negative keywords cannot be paused, only archived. Campaign negative product targets can be paused. Confidence: Amazon [A29].
- Whether an ad group `Negative keyword` can be paused is not confirmed.
- A downloaded bid can be empty if the keyword uses the ad group default. The undo value for that case is not confirmed: Amazon does not say whether an empty `Bid` on `Update` returns the keyword to the default.
- Automatic campaigns accept negatives but reject keywords. An exact keyword needs a manual campaign. An ad group cannot hold both keywords and product targets. Confidence: Amazon [A20] [A30].
- Keyword text plus match type must be unique in an ad group. Confidence: Amazon [A20].
- An ASIN in the search term column must become a product target. Upper-case it to match Amazon's examples.
- Amazon warns that updating a campaign row in a portfolio without `Portfolio ID` removes it from the portfolio. Targeting rows are not affected.

### Rows per action, Sponsored Brands

`Product` is `Sponsored Brands`.

| Action | Current sheet | Legacy sheet |
|---|---|---|
| Add negative keyword | `Negative keyword`, `Create`, Campaign ID, Ad Group ID, State, Keyword Text, `negativeExact` or `negativePhrase` | Same without Ad Group ID |
| Add negative ASIN | `Negative product targeting`, `Create`, Campaign ID, Ad Group ID, State, expression | Same without Ad Group ID |
| Change keyword bid | `Keyword`, `Update`, Campaign ID, Ad Group ID, Keyword ID, State, Bid | `Keyword`, `Update`, Campaign ID, Keyword ID, State, Bid |
| Add exact keyword | `Keyword`, `Create`, Campaign ID, Ad Group ID, State, Bid, Keyword Text, `exact`. Bid is required | Same without Ad Group ID |
| Undo a negative | `Archive` with Keyword ID or Product Targeting ID | Same |

- Sponsored Brands has no campaign level negatives: "For Sponsored Brands, there is no campaign-level negative targeting." Confidence: Amazon, API guide [A31]. Neither bulksheet page lists such an entity.
- The current sheet's page says negative keywords use "the same fields that you use for regular keyword targeting" [A27]. It does not print the negative match type values. The legacy page prints `negativeExact` and `negativePhrase` [A32]. Use those on both.
- The row must go to the sheet that holds the campaign.
- Creating a legacy campaign allows at most 100 keywords. Adding to an existing campaign has no stated limit. Confidence: Amazon [A29].

### Keyword limits

Confidence: Amazon [A33] [A34].

- Keyword text: 80 characters.
- Positive keyword: 10 words.
- Negative exact: 10 words. Negative phrase: 4 words.
- No leading or trailing spaces.
- A hyphen or plus sign must sit inside a word, with no spaces around it. A period must be in the middle.
- Double quotes must come in pairs. `40" screen` is invalid.
- Accepted symbols: `-`, `&`, `+`, `[`, `]`, `'`, `"` and the period. `%` is accepted only in AE, SA and EG. `100% cotton` is rejected elsewhere.
- Latin letters with common accents, Japanese and Chinese characters are accepted in all countries. Arabic is accepted only in AE, SA and EG. Hindi and Tamil are accepted outside those three.

Customer search terms often break these rules. Check each term before writing it as a keyword or a negative.

### Bid limits

Confidence: Amazon [A33]. Cost per click bids, in local currency.

| Country | Currency | Sponsored Products | Sponsored Brands image | Sponsored Brands video |
|---|---|---|---|---|
| US | USD | 0.02 to 1000 | 0.10 to 49 | 0.25 to 49 |
| CA | CAD | 0.02 to 1000 | 0.10 to 49 | 0.15 to 49 |
| MX | MXN | 0.1 to 20000 | 0.10 to 20000 | 0.15 to 20000 |
| BR | BRL | 0.07 to 3700 | 0.53 to 200 | 0.8 to 25000 |
| UK | GBP | 0.02 to 1000 | 0.10 to 31 | 0.15 to 31 |
| DE, FR, ES, IT, NL, BE, IE | EUR | 0.02 to 1000 | 0.10 to 39 | 0.15 to 39 |
| SE | SEK | 0.18 to 9300 | 0.90 to 500 | 1.30 to 500 |
| PL | PLN | 0.04 to 2000 | 0.2 to 200 | 0.3 to 200 |
| TR | TRY | 0.05 to 2500 | 0.2 to 200 | 0.3 to 200 |
| AE | AED | 0.24 to 184 | 0.40 to 184 | 0.6 to 184 |
| SA | SAR | 0.10 to 3670 | 0.40 to 184 | 0.60 to 184 |
| EG | EGP | 0.15 to 5.50 | 0.7 to 400 | 1 to 400 |
| IN | INR | 1 to 5000 | 1 to 500 | 1.5 to 500 |
| JP | JPY | 2 to 100000 | 10 to 7760 | 15 to 7760 |
| AU | AUD | 0.02 to 1410 | 0.10 to 70 | 0.15 to 70 |
| SG | SGD | 0.02 to 1100 | 0.14 to 100 | 0.2 to 1400 |
| ZA | ZAR | 1 to 7000 | 0.7 to 350 | 1.1 to 350 |

The Egyptian Sponsored Products maximum (5.50) and the Brazilian video maximum (25000) look odd next to their neighbours. They are copied as published.

## 7. Behaviour that affects correctness

- Clicked terms only. The help page says the report "includes only the search terms that resulted in at least 1 ad click" [A3]. The bulksheet page says the same [A6]. Two older API pages say the console report also includes terms without clicks [A4] [A35]. The real unified file has no row under 1 click. Accept zero-click rows without relying on them.
- Impressions in these reports are lower than campaign totals, because terms without clicks are missing. In the real bulksheet, clicks and spend matched the campaign totals.
- Data changes after the date. Click and impression counts can change for up to three days. Conversions are restated 1, 7 and 28 days after the conversion, so a report with a 14 day window can change for up to 42 days [A35]. Amazon also says to wait at least 5 days for accurate clicks, and that conversions can change for up to 60 days [A36].
- The last 7 days (sellers) or 14 days (vendors and Sponsored Brands) of any report still have open attribution windows. A term with clicks and no sales in that period may still get sales.
- Time zone. Downloaded reports show "the time zone under which the account is registered" [A37]. The unified API uses each campaign's time zone [A17].
- Negatives take effect with a delay of up to 72 hours for keywords and 96 hours for ASINs [A38].
- Both negative match types also block close variations [A34].

## 8. Translated headers

Headers in the legacy report and in bulksheets follow the user's language. Only these were found, all from third parties. German, French, Italian and Japanese headers were not confirmed.

| Field | Simplified Chinese, legacy report [T17] | Spanish, bulksheet [T18] |
|---|---|---|
| Date | 日期 | |
| Campaign name | 广告活动名称 | Nombre de la campaña (Solo informativo) |
| Ad group name | 广告组名称 | Nombre del grupo de anuncios (Solo informativo) |
| Targeting | 投放 | |
| Match type | 匹配类型 | Tipo de coincidencia |
| Search term | 客户搜索词 | Término de búsqueda de los clientes |
| Impressions | 展示量 | Impresiones |
| Clicks | 点击量 | Clics |
| Spend | 花费 | Inversión |
| Orders | 7天总订单数(#) | Pedidos |
| Sales | 7天总销售额 | Ventas |

Number format by language: a German bulksheet in the retired format had decimal commas as text (`0,50`) [T19]. Current downloads store numbers as Excel numbers, so this affects CSV files most. A decimal comma in a current CSV export is not confirmed.

## 9. Not confirmed

- Maximum file size and row count for a sponsored ads bulksheet upload.
- A complete raw header row of the legacy Sponsored Products search term report. The column set and order come from parsers, one saved console request and sibling reports.
- A raw file of the legacy Sponsored Brands search term report, and any separate video version.
- Header text of a unified export with `Date`, `CPC` or `Purchase rate over clicks` selected, and the unified XLSX layout.
- Whether a unified `Target ID` equals the bulksheet `Keyword ID` or `Product Targeting ID`. Campaign and ad group IDs do match.
- Whether the uploader checks header case.
- Whether every column of the template must be present. Amazon's error examples show sheets with a subset.
- Which spelling of the negative match type is safest in all accounts. No successful upload result was available to check.
- What an empty `Bid` does on an `Update` row.
- Whether an ad group negative keyword can be paused.
- Translated headers other than Chinese and Spanish.

No upload was tested. The upload rows follow Amazon's documentation and one real error report.

## Sources

### Amazon

Pages under `/API/docs` load their text with JavaScript.

- [A1] Migrate your scheduled reports to unified reporting, updated 22 Dec 2026: https://advertising.amazon.com/help/GK3JZZE5QLTF8U8A
- [A2] Launch announcement, June 2026: https://advertising.amazon.com/resources/whats-new/streamline-campaign-analysis-with-unified-reporting
- [A3] Search term report for Sponsored Products, updated 18 May 2026: https://advertising.amazon.com/help/G3HEFZYWZF84NPS9
- [A4] Advertising console vs. API reports: https://advertising.amazon.com/API/docs/en-us/guides/reporting/v2/advertising-console
- [A5] Search term reports, API version 3: https://advertising.amazon.com/API/docs/en-us/guides/reporting/v3/report-types/search-term
- [A6] Search term reports in bulksheets: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/bulksheets-search-term-report
- [A7] Get started with bulksheets, part 1: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/get-started-with-bulksheets-part1
- [A8] Bulksheets release notes: https://advertising.amazon.com/API/docs/en-us/release-notes/bulk-operations
- [A9] Dimensions, updated 17 Nov 2026: https://advertising.amazon.com/help/GPHPMF9H44F37HRJ
- [A10] Traffic metrics, updated 2 Nov 2026: https://advertising.amazon.com/help/GMCTGJGY2M438E2R
- [A11] Conversion metrics, updated 12 Oct 2026: https://advertising.amazon.com/help/G7FMJZAJLTR3DKK2
- [A12] Understand unified reporting, updated 22 Dec 2026: https://advertising.amazon.com/help/GMH8A8AJSH4ATV6T
- [A13] Create a report in unified reporting, updated 22 Dec 2026: https://advertising.amazon.com/help/GK3FG568T93VE2VL
- [A14] Reporting API v1 dimension and metric libraries: https://advertising.amazon.com/API/docs/en-us/guides/reporting/ads-v1/dimensions/library and https://advertising.amazon.com/API/docs/en-us/guides/reporting/ads-v1/metrics/library
- [A15] Migrating from spSearchTerm: https://advertising.amazon.com/API/docs/en-us/guides/reporting/ads-v1/report-types/sp-search-term
- [A16] Reporting v1 helpful concepts: https://advertising.amazon.com/API/docs/en-us/guides/reporting/ads-v1/helpful-concepts
- [A17] Dates and historical data retention: https://advertising.amazon.com/API/docs/en-us/guides/reporting/ads-v1/dates
- [A18] Create Sponsored Products campaigns: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/sp/sp-examples/create-sp-campaign
- [A19] Update Sponsored Products campaigns: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/sp/sp-examples/update-sp-campaigns and which fields can be updated: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/editable-non-editable-bulksheets-fields
- [A20] Bulksheets error messages: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/bulksheets-error-reports
- [A21] Overview, update campaigns: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/campaign-update-overview
- [A22] Bulksheets overview, formatting rules: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/overview-about-bulksheets
- [A23] Manage sponsored ads campaigns with bulksheets, updated 9 Dec 2026: https://advertising.amazon.com/help/GPVTCZRJ7G9HXHWB
- [A24] Bulk operations user guide, July 2020 (PDF): https://m.media-amazon.com/images/G/01/AmazonMarketingServices/PartnerOnboardingGuide/V2/AMZ_AdvUserGuide_BulkOp_SAZ_0720.pdf
- [A25] Update Sponsored Brands multi-ad group campaigns: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/sb/sb-examples/update-sb-campaigns and create: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/sb/sb-examples/create-sb-campaign
- [A26] Update legacy Sponsored Brands campaigns: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/sb-legacy/sb-examples/update-sb-campaigns
- [A27] Sponsored Brands multi-ad group overview: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/sb/overview
- [A28] Language guide: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/bulksheets-language-guide
- [A29] Migration guide, known issues: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/migration-guide
- [A30] Get started, Sponsored Products: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/sp/get-started
- [A31] Sponsored Brands negative keyword targeting: https://advertising.amazon.com/API/docs/en-us/guides/sponsored-brands/targeting/negative-keyword-targeting
- [A32] Create legacy Sponsored Brands campaigns: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/sb-legacy/sb-examples/create-sb-campaign
- [A33] Limits, constraints, and quotas: https://advertising.amazon.com/API/docs/en-us/reference/concepts/limits
- [A34] Understand keyword match types, updated 24 Dec 2026: https://advertising.amazon.com/help/GHTRFDZRJPW6764R
- [A35] Reporting FAQ, API version 3: https://advertising.amazon.com/API/docs/en-us/guides/reporting/v3/faq
- [A36] Amazon Ads reporting overview: https://advertising.amazon.com/API/docs/en-us/guides/reporting/overview
- [A37] Reports, updated 19 Aug 2026: https://advertising.amazon.com/help/GH4CM33BLUN3XUYL
- [A38] Add negative keywords or negative products, updated 30 Nov 2026: https://advertising.amazon.com/help/G8W49VU65XQ4T2NS
- [A39] Sponsored Products entities: https://advertising.amazon.com/API/docs/en-us/no-code-tools/bulksheets/sp/sp-entities/sp-entities

### Third parties

- [T1] PPC Land, 25 Nov 2026: https://ppc.land/amazons-reporting-guide-catches-up-with-its-january-31-2027-shutdown/
- [T2] BeBold Digital, 7 Dec 2026: https://www.bebolddigital.com/news/amazon-ads-legacy-report-deadlines
- [T3] Export schema notes: https://github.com/jeffdevbot/agency-os (`docs/archive/non_agencyclaw/21_adscope_schema.md`)
- [T4] Saved console report request with header names: https://github.com/ashyam-saras/rpa-data-validation (`AmazonSellerCentral/report_config/amazon_ads_report_config.yaml`)
- [T5] Search term importer: https://github.com/micwonder/amazon-ppc-sloth (`app/importers/search_term_report_importer.rb`)
- [T6] Expected headers, including vendor columns: https://github.com/arunpacepivot/az_app (`backend/new-thing/views.py`, `header.py`, `sb/expected_header.py`)
- [T7] Header alias list with trailing spaces: https://github.com/ranjandsgpt/adsgupta-main (`apps/main/frontend/src/utils/analysisEngineV2.js`)
- [T8] Real targeting and impression share exports, Indian account, March 2025: https://github.com/Alpha-Rp/Internship (`data/search_terms`)
- [T9] Anonymised daily search term CSV: https://github.com/WaytoAIC/ads-workbench
- [T10] Notes on console CSV files: https://github.com/gloriadscom/gloriads-mcp (`amazon-console-csv.md`), and notebook output showing `*` with `-`: https://github.com/jianxinanfa/-api
- [T11] Sponsored Brands search term mapping in a public export parser on GitHub
- [T12] API to console column map: https://github.com/lukepow/jagerita (`lambda_scripts/ads/save_reports/helpers.js`)
- [T13] Real bulksheet export, upload error report and unified CSV, UK account, October 2026: https://github.com/Dgr8cali/wholesale-scout (`docs/samples/ads`)
- [T14] Bulksheet header listing, Italian account, July 2026: https://github.com/awaissulhry/nexus-commerce (`docs/ads-amazon/AMAZON-BULKSHEET-GRAMMAR.md`)
- [T15] Bulksheet notes in a public seller tool on GitHub, December 2026
- [T16] Profile of a unified export, August 2026: https://github.com/awaissulhry/nexus-commerce (`docs/2026-08-04-ads-reporting-rpt.md` and `ads-console-import.service.ts`)
- [T17] Chinese header maps: https://github.com/dgerydp/amazon-ad-workbench and one other public parser
- [T18] Spanish bulksheet headers: https://github.com/jonathanlopez967-u/mis-webs (`bulk-ppc.html`)
- [T19] German bulksheet, retired format, April 2023: https://github.com/XiaoguangGuo/0-Python-- (`updated_bulk_files20230413`)
