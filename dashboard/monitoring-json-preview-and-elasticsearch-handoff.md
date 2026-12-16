# Monitoring Elasticsearch handoff

The browser requests the experiment list from `GET /api/monitoring/experiments` and reports from `GET /api/monitoring/counts`. Express reads the production CDN and Elasticsearch.

## Experiment settings and measured data

The CDN manifest lists active experiments and points to the versioned configs that define model weights and experiment placements. Express adds published experiment versions from Elasticsearch to the list. When a report is displayed, it uses that report’s saved metadata and baseline. A new CDN version does not change the interpretation of an older report.

## Run and verify monitoring

1. Set `MONITORING_ES_SEARCH_URL` in the appropriate server profile. See the [staging endpoint](monitoring-elasticsearch-deployment-plan.md#current-staging-endpoint) and [environment setup](README.md#monitoring-environments).
2. Start Express on a machine with private Elasticsearch connectivity. Open [Monitoring](http://127.0.0.1:3000/monitoring) and select dates with imported data. The dashboard supports up to 31 inclusive WIB days and returns available reports within the range.
3. Route the same-origin API through an authenticated backend when deploying the static frontend. Verify the WIB dates, model totals, placement filters, and daily/hourly CTR against the [Excel reconciliation reference](monitoring-excel-reconciliation.md).

The [CSV import workflow](monitoring-report-import.md) reads the CDN config and records the workbook baseline in each report.
