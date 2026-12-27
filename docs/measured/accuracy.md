# Measured accuracy

Written by `npm run accuracy`. 40 sample worlds (seeds 1001 to 1040), 520 ad accounts, eight weeks each. The seeds used while building the engine are not among them.

"Wrong" means the true, hidden order rate shows the suggestion was a mistake: a blocked search that would have paid for itself, or a bid moved the wrong way. It counts every suggestion, not only the planted ones.

| Planted problem | Planted | Found | Found, by spend | Suggested in all | Wrong |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search that never sells | 2880 | 71.4% | 85.6% | 3423 | 3.4% |
| Word that fails across small searches | 1440 | 53.4% | 63.3% | 858 | 0.5% |
| Winner hidden in broad or automatic | 2160 | 79.7% | 87.6% | 9011 | 4.1% |
| Same search, wrong campaign | 1440 | 75.0% | 85.6% | 1322 | 6.4% |
| Bid too high | 1440 | 67.7% | 73.6% | 1163 | 4.4% |
| Bid too low | 1440 | 87.3% | 89.8% | 4020 | 4.5% |
| Spend jump in the last week | 351 | 75.5% | 76.7% | 293 | 9.6% |

## Against a fixed click limit

The same accounts, looking only at searches to block.

| Method | Planted waste found | Searches it would block | Wrong |
| --- | ---: | ---: | ---: |
| Negsift | 71.4% | 3423 | 3.4% |
| 10 clicks and no order | 85.2% | 21979 | 29.3% |
| 20 clicks and no order | 85.2% | 8572 | 24.4% |

## Does "95% sure" mean 95%?

Searches with no orders that the engine suggests blocking, grouped by how sure it said it was.

| It said | Suggestions | Mistakes it expected | Mistakes it made |
| --- | ---: | ---: | ---: |
| 90% to 95% | 774 | 7.5% | 10.2% |
| 95% to 98% | 601 | 3.3% | 3.3% |
| 98% to 99% | 334 | 1.5% | 2.4% |
| 99% to 100% | 1366 | 0.2% | 0.3% |

## With less history

### 4 weeks, 260 accounts

| Planted problem | Planted | Found | Found, by spend | Suggested in all | Wrong |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search that never sells | 1440 | 40.6% | 62.5% | 852 | 4.3% |
| Word that fails across small searches | 720 | 26.5% | 35.8% | 217 | 0.9% |
| Winner hidden in broad or automatic | 1080 | 60.2% | 71.2% | 2839 | 4.4% |
| Same search, wrong campaign | 720 | 54.4% | 66.4% | 448 | 4.7% |
| Bid too high | 720 | 60.1% | 66.0% | 541 | 7.0% |
| Bid too low | 720 | 79.0% | 82.1% | 1686 | 4.7% |
| Spend jump in the last week | 176 | 71.0% | 75.1% | 140 | 10.7% |

### 2 weeks, 260 accounts

| Planted problem | Planted | Found | Found, by spend | Suggested in all | Wrong |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search that never sells | 1440 | 14.9% | 28.4% | 305 | 7.9% |
| Word that fails across small searches | 720 | 6.4% | 11.5% | 66 | 9.1% |
| Winner hidden in broad or automatic | 1080 | 36.9% | 47.9% | 1595 | 4.5% |
| Same search, wrong campaign | 720 | 28.2% | 38.8% | 225 | 3.6% |
| Bid too high | 720 | 52.6% | 59.7% | 507 | 11.0% |
| Bid too low | 720 | 56.9% | 68.6% | 1200 | 7.4% |
| Spend jump in the last week | 176 | 0.0% | 0.0% | 0 | - |
