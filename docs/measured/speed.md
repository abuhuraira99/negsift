# Measured speed

Written by `npm run speed`. 500,000 report lines with about 107,000 different searches, on AMD Ryzen 5 PRO 4650U with Radeon Graphics with 16 GB of memory, Node 24.19.0.

## Reading and judging a file, without a database

| File | Size | Recognised in | Read and checked in | Judged in | Most extra memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| CSV | 55 MB | 0.1 s | 10.3 s | 3.4 s | 415 MB |
| Excel | 35 MB | 0.1 s | 20.1 s | 3.8 s | 408 MB |

## In a browser, with everything stored

Written by `node scripts/speed-browser.ts`. The page, the database and the import all run in one Chromium window.

| What | Measured |
| --- | ---: |
| Open the sample for the first time, from this computer | 8.1 s |
| Open it again | 2.4 s |
| A decision shows on screen, slowest of 20 | 32 ms |
| Read and store 500,000 lines | 26.7 s |
| Judge them and update the queue | 9.9 s |
| Longest moment the page did not respond during the import | 27 ms |
