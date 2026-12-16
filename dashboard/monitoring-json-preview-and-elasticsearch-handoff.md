# Monitoring JSON preview and Elasticsearch handoff

## Open the workbook preview

From the dashboard directory, run:

```sh
npm start
```

Open [Monitoring](http://127.0.0.1:3000/monitoring). The selected environment determines the data source. To view the workbook data, choose custom dates and set both dates to 9 December 2026 WIB. See [monitoring environments](README.md#monitoring-environments) for selecting the workbook, mock, or Elasticsearch provider.

For a Vercel preview, set the root to `dashboard`, the build command to `npm run build`, and the output to `dist`. Vite copies the aggregate JSON into the output. Express and Vercel both serve it at `/monitoring-preview.json`. Access to the deployment also gives access to the aggregate JSON. Use a restricted deployment if the metrics are internal.

[monitoring-preview.json](server/data/monitoring-preview.json) contains the aggregated Rekomendasi report for 9 December 2026 WIB. It groups the full raw-data sheet by the configured model and experiment placement. The report contains experiment metadata, a source checksum, and the service's `MonitoringCounts` object. The raw sheet has no config version. The preview uses the repository's v1.3 configuration as an assumption pending confirmation for that date.

The scope includes `modelA` and `modelB` in `boxrekomendasi` and `beritarekomendasi`. It has 2,511,920 impressions and 97,685 clicks. The workbook Summary includes static placements and has 2,849,671 impressions and 99,520 clicks. The service derives CTR, lift, and allocation health from the scoped counts.

The JSON contains aggregate counts only. Keep the original workbook in approved private storage. Keep the workbook outside the deployment root and Git. Vite copies public assets into the build.

## Switch to Elasticsearch

Elasticsearch now uses the top-level `experimentName` envelope. The local Express adapter looks up reports by `experimentName.keyword` and currently serves the configured Rekomendasi v1.3 scope. In the dashboard directory, set `MONITORING_SOURCE=es` and `MONITORING_ES_SEARCH_URL=http://10.250.1.170/ab-test-monitoring/_search` in `.env.local`. Git ignores the file. Then start Express with Node.js 22 or newer on a machine with private network access.

```sh
npm start
```

Open [Monitoring from Elasticsearch](http://127.0.0.1:3000/monitoring). With this setting, Express binds to loopback and defaults to Elasticsearch for `/monitoring`. Change `MONITORING_SOURCE` in the selected profile to switch providers. If the endpoint fails, the dashboard reports an error. Production uses Elasticsearch. Set `MONITORING_SOURCE=es` in Vercel Production and connect the same-origin API routes to an authenticated backend with private Elasticsearch connectivity. Vercel Preview can use the workbook JSON. See the [staging endpoint details](monitoring-elasticsearch-deployment-plan.md#current-staging-endpoint) and the [current mapping notes](monitoring-elasticsearch-deployment-plan.md#current-elasticsearch-mapping).

1. Confirm the experiment version for the import date and reconcile the aggregate report. The current strict mapping does not accept `importedAt`. Confirm the updated index mapping, read alias, TLS connection details, and separate read and write credentials with the data team. See the [Elasticsearch deployment plan](monitoring-elasticsearch-deployment-plan.md).
2. Use the preview as a sample for staging. Use the top-level `experimentName` with scope and window dates for the stable document ID. Use `experimentName.keyword` for an exact-match Elasticsearch query. Omit the old top-level `experimentId` from uploads. Include config version in the key if the index keeps separate reports for different versions of the same window. The nested `experiment.id` is assignment metadata. Monitoring lookups use the experiment name across all providers. Keep the credentials on the importer and backend. Verify the staged document and promote the read alias through the data team.
3. Put the same-origin API behind company authentication before remote deployment. The current Express adapter is for local verification. `GET /api/monitoring/experiments` returns the configured experiment even when Elasticsearch has no reports. `GET /api/monitoring/counts` uses `experimentName`, `version`, `startDate`, and `endDate`. Dates are inclusive WIB calendar dates with a 31-day limit. It returns counts for the exact window or JSON `null` when no matching report is available.
4. Configure the authenticated deployment to use the Elasticsearch provider in [monitoringService.js](src/js/services/monitoringService.js). The dashboard always offers the presets and custom dates. Keep Elasticsearch access and payload normalization in the backend and adapter.
5. Compare the API response and dashboard with the JSON preview, including the WIB date, model totals, placement filters, and daily/hourly CTR. Confirm authentication and permissions before enabling the live provider. Remove the static preview JSON from the build and the Express preview route when retiring the temporary provider.

Each new daily extract can be imported separately. For an exact seven-day exposed audience, count distinct visitors across the full seven-day window in the private aggregation step and publish the resulting aggregate. Daily distinct counts can overlap. Use summed impressions and clicks for period CTR.
