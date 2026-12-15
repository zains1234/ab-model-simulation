# Monitoring JSON preview and Elasticsearch handoff

## Open the workbook preview

From the dashboard directory, run:

```sh
npm start
```

Open [Monitoring](http://127.0.0.1:3000/monitoring). The workbook report is the default and shows one day. Use `/monitoring?source=mock` to see the mock data.

For a Vercel preview, set the root to `dashboard`, the build command to `npm run build`, and the output to `dist`. Vite copies the aggregate JSON into the output. Express and Vercel both serve it at `/monitoring-preview.json`. Access to the deployment also gives access to the aggregate JSON. Use a restricted deployment if the metrics are internal.

[monitoring-preview.json](monitoring-preview.json) contains the aggregated Rekomendasi report for 9 December 2026 WIB. It groups the full raw-data sheet by the configured model and experiment placement. The report contains experiment metadata, a source checksum, and the service's `MonitoringCounts` object. The raw sheet has no config version. The preview uses the repository's v1.3 configuration as an assumption pending confirmation for that date.

The scope includes `modelA` and `modelB` in `boxrekomendasi` and `beritarekomendasi`. It has 2,511,920 impressions and 97,685 clicks. The workbook Summary includes static placements and has 2,849,671 impressions and 99,520 clicks. The service derives CTR, lift, and allocation health from the scoped counts.

The JSON contains aggregate counts only. Keep the original workbook in approved private storage. Keep the workbook outside the deployment root and Git. Vite copies public assets into the build.

## Switch to Elasticsearch

1. Confirm the experiment version for the import date and reconcile the aggregate report. Set `importedAt` at publication time. Ask the data team for the staging endpoint, index mapping, read alias, and separate read and write credentials. See the [Elasticsearch deployment plan](monitoring-elasticsearch-plan.md).
2. Load the same report envelope into the staging index using a stable document ID derived from experiment ID, config version, scope, and window dates. Keep the credentials on the importer and backend. Verify the staged document and promote the read alias through the data team.
3. Implement authenticated same-origin endpoints in Express. `GET /api/monitoring/experiments` should return authorized experiment metadata and `availableDays`. `GET /api/monitoring/counts` should accept a validated experiment ID, config version, and published window and return its `counts` object. Start with the latest published window for each available duration. Return an empty result for missing data and surface backend errors separately.
4. Implement the existing `apiProvider` methods in [monitoringService.js](src/js/services/monitoringService.js) and select that provider through deployment configuration. The controller already reads `availableDays` from each experiment. Leave ES access and payload normalization in the backend and adapter.
5. Compare the API response and dashboard with the JSON preview, including the WIB date, model totals, placement filters, and daily/hourly CTR. Confirm authentication and permissions before enabling the live provider. Remove the static preview JSON from the build and the Express preview route when retiring the temporary provider.

Each new daily extract can be imported separately. For an exact seven-day exposed audience, count distinct visitors across the full seven-day window in the private aggregation step and publish the resulting aggregate. Daily distinct counts can overlap. Use summed impressions and clicks for period CTR.
