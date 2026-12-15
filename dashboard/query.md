# Dashboard Queries (`detik_impression_analytic.impression_raw`)

## Purpose
Stores SQL query specifications and BigQuery queries used to power metrics and experiment/variant comparisons in the Model Assignment Dashboard (`src/js/services/api-service.js` and `src/js/services/monitoringService.js`), aligned with the `impression_raw` schema and guardrails in root `AGENTS.md`.

## Rules for Dashboard Queries
- Always include a `window_start` partition filter (`require_partition_filter=true`), defaulting to `WHERE TIMESTAMP_TRUNC(window_start, HOUR) = TIMESTAMP("2026-12-03T16:00:00")` unless another range is specified.
- Unnest `events` (`CROSS JOIN UNNEST(events) AS e`) when reading `e.abtest.experiment_id`, `e.abtest.variant_id`, `e.doc_id`, `e.visibility`, or `e.event.*`, and use `COUNT(DISTINCT ...)` for visitor/message counts after unnesting.
- Deduplicate or note deduplication expectations when querying `impression_raw` directly.
- Normalize query outputs in `src/js/services/` so UI pages (`src/js/pages/*.js`) stay decoupled from raw SQL columns.

---

## Critical Guardrails & Performance Rules
1. **Mandatory Partition Filter (`require_partition_filter=true`):**
   - You **MUST** always include a filter on `window_start` in the `WHERE` clause (e.g., `WHERE TIMESTAMP_TRUNC(window_start, HOUR) = TIMESTAMP("2026-12-03T16:00:00")` or a `BETWEEN` timestamp range). Queries without a `window_start` filter will fail in BigQuery.
   - Unless the user specifies a different timestamp, default to `WHERE TIMESTAMP_TRUNC(window_start, HOUR) = TIMESTAMP("2026-12-03T16:00:00")` as a placeholder.
2. **Clustering Optimization:**
   - The table is clustered by `window_start, unique_visitor, message_id`. Prioritize filtering or grouping by `unique_visitor` and `message_id` when applicable to minimize slot usage and bytes scanned.
3. **Deduplication Awareness:**
   - According to the table metadata, `impression_raw` is an **append-only landing table** that may contain duplicate events.
   - Note that the production view `detikcom-179007.detik_impression_analytic.impression` handles deduplication. If querying `impression_raw` directly for exact counts, remind the user or deduplicate by `message_id` (or `unique_visitor` + `event_time` + event fields) if requested.
4. **Handling Nested Arrays (`UNNEST`):**
   - `events` is an `ARRAY<STRUCT<...>>`. Whenever filtering, grouping, or selecting fields inside `events` (such as `doc_id`, `visibility`, `spm`, `event.action`, or `abtest.variant_id`), you **MUST** use `CROSS JOIN UNNEST(events) AS e` (or `LEFT JOIN UNNEST(events) AS e` if keeping rows with empty event arrays).
   - Remember that `UNNEST(events)` multiplies top-level rows—use `COUNT(DISTINCT message_id)` or `COUNT(DISTINCT unique_visitor)` for top-level metrics after unnesting.
5. **Timezone Context:**
   - Data is for `detikcom` (Indonesia / WIB / `Asia/Jakarta`, UTC+7). If the user asks for daily or hourly breakdowns in Jakarta time, convert timestamps using `DATETIME(window_start, "Asia/Jakarta")` or `TIMESTAMP_TRUNC(..., HOUR, "Asia/Jakarta")`.

---

## Table DDL Schema

```sql
CREATE TABLE `detikcom-179007.detik_impression_analytic.impression_raw`
(
  dtkluc STRING,
  dtma STRING NOT NULL,
  environment STRING,
  event_time TIMESTAMP NOT NULL,
  events ARRAY<STRUCT<
    abtest STRUCT<experiment_id STRING, variant_id STRING>,
    doc_id INT64,
    event STRUCT<action STRING, category STRING, index INT64, label STRING, source STRING>,
    name STRING,
    spm STRING,
    to_id STRUCT<id INT64, url STRING, url_fragment STRING, url_query STRING>,
    visibility BOOL
  >>,
  from_doc_id INT64,
  from_id STRUCT<
    id INT64,
    kanal_name STRING NOT NULL,
    search_page STRING,
    search_query STRING,
    url STRING,
    url_fragment STRING,
    url_query STRING
  >,
  in_iframe BOOL NOT NULL,
  ip STRING,
  kanal STRUCT<id STRING, name STRING NOT NULL>,
  message_id STRING NOT NULL,
  parent_url STRING,
  parent_url_query STRING,
  parser_version STRING NOT NULL,
  publish_time TIMESTAMP NOT NULL,
  record_time TIMESTAMP NOT NULL,
  ref_url STRING,
  ref_url_query STRING,
  unique_visitor STRING NOT NULL,
  url STRING,
  url_query STRING,
  window_start TIMESTAMP NOT NULL
)
PARTITION BY TIMESTAMP_TRUNC(window_start, HOUR)
CLUSTER BY window_start, unique_visitor, message_id
OPTIONS(
  partition_expiration_days=180.0,
  require_partition_filter=true,
  description="Append-only landing table for the impression family. Written only by BigQuery load jobs over parser-produced Parquet; query the `impression` view instead, which deduplicates. Partitions expire after 120 days; older data is recoverable from the GCS backup. Schema source of truth: analytic/impression.v5.json (revision 0)."
);
```

---

## Field Reference & Common Patterns
- **Visitor & Session Identifiers:**
  - `unique_visitor`: Primary user/visitor ID.
  - `dtma` / `dtkluc`: Detik tracking/cookie identifiers.
  - `message_id`: Unique event payload identifier.
- **Page & Content Context (Top-Level):**
  - `kanal.id`, `kanal.name`: Current channel/category (e.g., `detikNews`, `detikFinance`).
  - `from_doc_id`: Source article/document ID.
  - `from_id.kanal_name`, `from_id.search_query`: Referrer channel or internal search query.
  - `url`, `ref_url`, `parent_url`: Page URL, referrer URL, and parent iframe URL.
- **Impression Items (`events` array):**
  - `e.doc_id`: Impressed article/document ID.
  - `e.visibility`: Boolean indicating whether the item was actually visible in the viewport.
  - `e.spm`: Super Position Model (tracking code for widget/slot placement).
  - `e.to_id.id`, `e.to_id.url`: Target destination ID and URL.
  - `e.event.category`, `e.event.action`, `e.event.label`, `e.event.index`: Event tracking taxonomy.
  - `e.abtest.experiment_id`, `e.abtest.variant_id`: A/B test experiment tracking.

---

## Output Format Expectation
When the user asks for a query:
1. Provide clean, well-formatted GoogleSQL inside a single ```sql``` code block.
2. Briefly note any assumptions made (e.g., whether `e.visibility = TRUE` was filtered, or how `UNNEST` was handled).
3. Keep explanations concise.

## Single Daily Extraction Query 
The idea is to group events by:
- Date and hour
- Unique visitor
- Experiment
- Model
- Placement
- Channel
Then calculate the number of impressions and clicks for each combination.

```sql
WITH event_data AS (
  SELECT
    DATETIME_TRUNC(
      DATETIME(r.window_start, 'Asia/Jakarta'),
      HOUR
    ) AS hour_wib,
    r.unique_visitor AS visitor_id,
    e.abtest.experiment_id AS experiment_id,
    e.abtest.variant_id AS variant_id,
    r.kanal.id AS channel_id,
    REGEXP_REPLACE(
      LOWER(SPLIT(e.spm, '$##$')[SAFE_OFFSET(2)]),
      r'_[0-9]+$',
      ''
    ) AS placement,
    LOWER(e.name) AS event_name
  FROM
    `detikcom-179007.detik_impression_analytic.impression_raw` AS r
  CROSS JOIN UNNEST(r.events) AS e
  WHERE r.window_start >= TIMESTAMP(
          '2026-12-03 00:00:00',
          'Asia/Jakarta'
        )
    AND r.window_start < TIMESTAMP(
          '2026-12-04 00:00:00',
          'Asia/Jakarta'
        )
    AND e.abtest.experiment_id IS NOT NULL
    AND e.abtest.variant_id IS NOT NULL
    AND LOWER(e.name) IN ('show', 'click')
)
SELECT
  DATE(hour_wib) AS event_date,
  EXTRACT(HOUR FROM hour_wib) AS event_hour,
  visitor_id,
  experiment_id,
  variant_id,
  channel_id,
  placement,
  COUNTIF(event_name = 'show') AS impressions,
  COUNTIF(event_name = 'click') AS click_events
FROM event_data
GROUP BY
  hour_wib,
  visitor_id,
  experiment_id,
  variant_id,
  channel_id,
  placement;
```