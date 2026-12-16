# Dashboard monitoring workbook sources

Each date folder contains CSV exports of the calculated worksheets for one calendar day in Jakarta time (WIB). This page records the intended source for each dashboard section. Use the [Excel reconciliation example](monitoring-excel-reconciliation.md) for worksheet columns and sample values, and the [import guide](monitoring-report-import.md) for the converter's current behavior.

| Dashboard section | Worksheet exported as CSV | Values to use |
|---|---|---|
| **Summary cards** | **Summary** | Exposed User, Total Impressions, Total Clicks, and CTR for the selected experiment. Preserve the Summary sheet's scope, including static placements when the sheet includes them. |
| **Model overview** | **Modal Overview** | Model, Exposed User, Impressions, Clicks, CTR, and CTR Lift. `Modal Overview` is the worksheet name. |
| **Traffic split health** | **Bucketing & Config Health** | Configured weight, expected users, observed share, exposed users, and percentage-point gap by model. Use the sheet's documented denominator when reconciling expected users and exposure shares. |
| **Daily exposure share** | **Daily Exposure Share** | Date, total exposed users, exposed users per model, and each model's daily share. |
| **Placement comparison** | **User Engagement & Media Impact** | Placement, model, exposed users, impressions, clicks, and CTR. Use this sheet for placement-level values. |
| **Daily CTR chart** | **Daily & hourly Recommendation CTR** | Sum the hourly impressions and clicks by model across the worksheet, then divide total clicks by total impressions. Every row belongs to the folder's day, so daily aggregation needs no additional date filter. |
| **Hourly CTR chart** | **Daily & hourly Recommendation CTR** | Date and hour in WIB, model, `Placements`, impressions, and clicks. Calculate CTR from the hourly counts. |
| **Experiment metadata** | **Configuration** and the [production manifest](../config/production/index.json) | Read the experiment name, model weights, and baseline from Configuration. In the manifest, match the experiment by `name` and read its `version`, `event_keys`, and `config_url`. |

## Scope and metric rules

- In JSON, daily records use a WIB calendar `date` and include the exposed-user counts for Daily Exposure Share. Hourly records use `bucketStart` timestamps.

- The manifest's `event_keys` includes both static and experiment events. When a view needs only experiment placements, follow `config_url` and keep events with `type: "experiment"`. For historical data, verify that the config version was effective on the workbook date.
- The CTR CSV now includes a `Placements` column. Its values map to `eventKey` so hourly CTR can be filtered by placement. Older exports without that column support hourly CTR across all experiment placements. For a single-day placement breakdown, use the **User Engagement & Media Impact** totals.
- Compute CTR from clicks divided by impressions when rolling up hours. Keep it unavailable when there are zero impressions. Period totals for distinct exposed visitors require a separately calculated distinct count across the full period.
- `Raw Data` feeds the workbook formulas. Export the calculated sheets only.

## Current implementation differences

The converter reads exposed users from **Summary** and uses experiment-placement totals for headline impressions, clicks, and CTR. It checks model weights against the versioned CDN config, reads the baseline from **Configuration**, and derives daily CTR from daily placement totals.
