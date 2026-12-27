# Measured accuracy

Written by `npm run accuracy`. 40 sample worlds (seeds 3001 to 3040), 520 ad accounts, eight weeks each. The seeds used while building the engine are not among them.

"Wrong" means the true, hidden order rate shows the suggestion was a mistake: a blocked search that would have paid for itself, or a bid moved the wrong way. It counts every suggestion, not only the planted ones.

| Planted problem | Planted | Found | Found, by spend | Suggested in all | Wrong |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search that never sells | 2880 | 66.4% | 81.5% | 2686 | 2.6% |
| Word that fails across small searches | 1440 | 47.8% | 58.7% | 770 | 0.4% |
| Winner hidden in broad or automatic | 2160 | 78.1% | 86.0% | 8873 | 4.0% |
| Same search, wrong campaign | 1440 | 75.4% | 85.3% | 1311 | 6.9% |
| Bid too high | 1440 | 60.3% | 68.1% | 1016 | 2.8% |
| Bid too low | 1440 | 86.7% | 89.9% | 3491 | 3.8% |
| Spend jump in the last week | 336 | 72.9% | 73.7% | 273 | 10.3% |

## Against a fixed click limit

The same accounts, looking only at searches to block.

| Method | Planted waste found | Searches it would block | Wrong |
| --- | ---: | ---: | ---: |
| Negsift | 66.4% | 2686 | 2.6% |
| 10 clicks and no order | 84.5% | 21911 | 31.9% |
| 20 clicks and no order | 84.5% | 8496 | 27.8% |

## Does "95% sure" mean 95%?

Searches with no orders that the engine suggests blocking, grouped by how sure it said it was.

| It said | Suggestions | Mistakes it expected | Mistakes it made |
| --- | ---: | ---: | ---: |
| 90% to 95% | 602 | 7.4% | 6.8% |
| 95% to 98% | 539 | 3.5% | 3.7% |
| 98% to 99% | 268 | 1.5% | 1.1% |
| 99% to 100% | 1077 | 0.3% | 0.3% |

## With less history

### 4 weeks, 260 accounts

| Planted problem | Planted | Found | Found, by spend | Suggested in all | Wrong |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search that never sells | 1440 | 31.0% | 53.5% | 552 | 4.3% |
| Word that fails across small searches | 720 | 16.9% | 26.9% | 143 | 0.7% |
| Winner hidden in broad or automatic | 1080 | 58.6% | 70.4% | 2908 | 4.8% |
| Same search, wrong campaign | 720 | 49.9% | 61.5% | 414 | 5.6% |
| Bid too high | 720 | 45.6% | 49.0% | 391 | 5.4% |
| Bid too low | 720 | 79.4% | 85.1% | 1537 | 5.7% |
| Spend jump in the last week | 167 | 68.9% | 74.5% | 129 | 10.9% |

### 2 weeks, 260 accounts

| Planted problem | Planted | Found | Found, by spend | Suggested in all | Wrong |
| --- | ---: | ---: | ---: | ---: | ---: |
| Search that never sells | 1440 | 5.0% | 14.5% | 90 | 6.7% |
| Word that fails across small searches | 720 | 1.1% | 3.1% | 11 | 0.0% |
| Winner hidden in broad or automatic | 1080 | 35.5% | 47.4% | 1665 | 5.6% |
| Same search, wrong campaign | 720 | 21.7% | 30.9% | 176 | 2.8% |
| Bid too high | 720 | 36.9% | 37.6% | 318 | 7.2% |
| Bid too low | 720 | 58.5% | 70.1% | 1205 | 6.9% |
| Spend jump in the last week | 167 | 0.0% | 0.0% | 0 | - |
