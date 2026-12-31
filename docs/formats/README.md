# File formats

What each platform exports and accepts, with the source and the date it was checked. All four were checked on 27 December 2026.

- [Amazon Ads](amazon.md)
- [Walmart Connect](walmart.md)
- [Google Ads](google.md)
- [Microsoft Advertising](microsoft.md)

Each fact is marked as confirmed by the platform, confirmed by a third party, or not confirmed. Where the exact header row of a download isn't published, the import screen says so and asks the person to look over the columns.

The upload files follow the platforms' own documentation and templates. Upload a small file first.

The files for the checks, Performance Max and the Google Ads script are in [extras.md](extras.md).

## What is not offered, and why

| Platform | Left out | Reason |
| --- | --- | --- |
| Walmart | A file with negatives | Walmart publishes no format for one. The app gives lists to paste |
| Google | Campaign-level negatives in a file | Google doesn't document the value for their match type. Word blocks go to the ad groups instead |
| Amazon | Campaign-level negatives for Sponsored Brands | They don't exist |
| Amazon, Walmart | Any change without a bulk file | Both only accept their own IDs |
| Microsoft | Bid changes without a bulk download | The keyword's ID is required |
| All | Broad negatives | Not needed for what the engine suggests, and missing on three of the four |

## Undo

| Platform | Old bids | New negatives and keywords |
| --- | --- | --- |
| Amazon | In the undo file from the start | After you import a fresh bulk file, which has their IDs |
| Walmart | In the undo file from the start | New keywords can be disabled after a fresh bulk file. Negatives by hand |
| Google | In the undo file from the start | In the undo file from the start, because Google matches by name |
| Microsoft | In the undo file from the start | After you import a fresh bulk download |

A keyword that had no bid of its own followed its ad group. Google and Microsoft can clear the bid again. For Amazon and Walmart no file does this, so the app says to do it by hand.
