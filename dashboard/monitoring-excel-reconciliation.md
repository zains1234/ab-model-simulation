# Rekomendasi monitoring report — 9 December 2026

This Google Sheets snapshot preserves the supplied tab names and values. Raw data, daily exposure and hourly CTR show selected rows only. The [daily extraction query](monitoring-bigquery-extraction.md#single-daily-extraction-query) defines the raw columns and uses Jakarta time (WIB).

## Raw Data

This sheet feeds the workbook calculations. The [JSON converter](monitoring-report-import.md#convert-daily-csv-folders-into-inbox-json) reads CSV exports of the calculated sheets. For the scheduled path, [export Raw Data directly as CSV](monitoring-report-import.md#schedule-one-raw-data-csv-per-day).

Each row groups events by date, hour, visitor, experiment, variant, channel and placement. Keep `visitor_id` as text when importing the data.

| event_date | event_hour | visitor_id | experiment_id | variant_id | channel_id | placement | impressions | click_events |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-09 | 22 | 146380193.461656659.1788596319 | Rekomendasi | model | 2 | artikelrekomendasi | 25 | 3 |
| 2026-12-09 | 22 | 146380193.252984017.1794344473 | Rekomendasi | model | 2 | artikelrekomendasi | 5 | 1 |

## Configuration

| Model | Configured Weight | Baseline | Experiment ID |
| --- | --- | --- | --- |
| modelA | 0.6 | Yes | Rekomendasi |
| modelB | 0.4 | No | Rekomendasi |
| Total | 1 | | |

## Summary

| Experiment ID | Exposed User | Total Impressions | Total Clicks | CTR |
| --- | --- | --- | --- | --- |
| Rekomendasi | 235988 | 2849671 | 99520 | 3.492332975% |

## Modal Overview

CTR is total clicks divided by total impressions. CTR lift is the relative change from the baseline, calculated as `(modelB CTR / modelA CTR) - 1`.

| Model | Experiment ID | Exposed User | Impressions | Clicks | CTR | CTR Lift |
| --- | --- | --- | --- | --- | --- | --- |
| modelA | Rekomendasi | 139689 | 1506364 | 58177 | 3.862081144% | Baseline |
| modelB | Rekomendasi | 93166 | 1005556 | 39508 | 3.928970639% | 1.731954687% |

## Bucketing & Config Health

Observed share divides each model's exposed users by the experiment's 235,988 exposed users. The gap is observed share minus configured weight in percentage points (pp). The sheet displays the gap with a percent sign.

| Model | Experiment ID | Configured | Expected User | Observed Share | Exposed Users | Gap (pp) |
| --- | --- | --- | --- | --- | --- | --- |
| modelA | Rekomendasi | 60% | 159028 | 59.19326406% | 139689 | -0.8067359357% |
| modelB | Rekomendasi | 40% | 106018 | 39.47912606% | 93166 | -0.5208739427% |

## Daily Exposure Share

| Date | Experiment ID | Total Exposed User | modelA | modelB | modelA Share | modelB Share |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-09 | Rekomendasi | 235988 | 139689 | 93166 | 59.19326406% | 39.47912606% |

## User Engagement & Media Impact

| Placement | Experiment ID | Model | Exposed User | Impressions | Clicks | CTR |
| --- | --- | --- | --- | --- | --- | --- |
| artikelrekomendasi | Rekomendasi | model | 1134 | 21642 | 970 | 4.482025691% |
| beritarekomendasi | Rekomendasi | modelA | 50428 | 289903 | 8064 | 2.781620059% |
| beritarekomendasi | Rekomendasi | modelB | 33505 | 192956 | 5227 | 2.70890773% |
| boxrekomendasi | Rekomendasi | modelB | 70960 | 812600 | 34281 | 4.218680778% |
| boxrekomendasi | Rekomendasi | modelA | 106433 | 1216461 | 50113 | 4.119573089% |
| boxrekomendasisticky | Rekomendasi | model | 41716 | 316109 | 865 | 0.2736397888% |

## Daily & hourly Recommendation CTR

The current CSV export adds a `Placements` column. The converter uses it as `eventKey` to filter hourly CTR by placement. The historical sample below shows the earlier model-level rows. This tab displays CTR as a decimal. For example, 27 clicks from 2,564 impressions gives approximately 1.053%.

| Date & Time | Experiment ID | Model | Placement | Impressions | Clicks | CTR |
| --- | --- | --- | --- | --- | --- | --- |
| 12/9/2026 0:00:00 | Rekomendasi | model | artikelrekomendasi | 598 | 25 | 0.03544127867 |
| 12/9/2026 0:00:00 | Rekomendasi | modelB | beritarekomendasi | 3754 | 60 | 0.04913294798 |
| 12/9/2026 0:00:00 | Rekomendasi | modelA | beritarekomendasi | 5922 | 121 | 0.05191873589 |

## Reconciliation notes

- **Event totals match.** The two placements labeled `model` contribute 337,751 impressions and 1,835 clicks. Adding these to modelA and modelB reproduces the Summary totals. Confirm what `model` represents before attributing those events to a configured variant or fallback traffic.
- **Expected users need a denominator check.** The supplied counts total 265,046. Applying the 60/40 split to 235,988 exposed users instead gives 141,593 and 94,395 after rounding. Check which population the sheet uses before interpreting the difference.
- **Count visitors once per reporting group.** A visitor may appear in multiple placements or variants. Use distinct visitor IDs from the full raw data to verify exposure totals. The difference of 3,133 between the Summary and the sum of modelA and modelB user counts alone cannot establish how many visitors saw only `model`.
