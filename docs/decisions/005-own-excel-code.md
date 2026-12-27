# 5. Our own Excel reader and writer

27 December 2026

**Situation.** Reports can have half a million rows. The common libraries load the whole workbook into memory, and some real Amazon files state a wrong sheet size that makes readers stop after the header.

**Decision.** About 400 lines of our own code read one sheet as a stream and ignore the stated size. Writing covers only what an upload file needs. The tests check both against a separate library.

**What it costs.** It is code to maintain, and it reads values only. Formulas give their last saved result, and the old .xls format is refused.

**What it gives.** Memory stays low, unpacking has limits, and output is identical for identical input.
