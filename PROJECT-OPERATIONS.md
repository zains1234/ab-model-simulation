# Model Assignment Dashboard operations guide

Use this guide to set up the project, publish experiment configuration, and run monitoring on a server. For code changes, start with the [repository instructions](AGENTS.md) and [dashboard documentation index](dashboard/AGENTS.md#documentation).

## How the project works

### Experiment configuration and assignment

1. Open **Configuration** in the dashboard. Define an experiment name and ID, targeting, model weights, and the URL and tracking code for each placement.
2. **Save** writes a TEMP change to local browser storage. **Export** creates a ZIP with a schema v3 manifest and versioned schema v2 experiment files for active experiments. Publish that ZIP's contents to the approved CDN through the manual release process.
3. GTM initializes the SDK with a visitor ID and targeting context. The SDK uses the experiment ID and visitor ID to choose a deterministic bucket for matching experiments. Model order and weights determine which model owns the bucket.
4. The rendered recommendation carries the experiment name and tracking code. The impression tag reads those attributes and sends visible impressions to analytics. Confirm the production click payload uses the corresponding experiment, model, and placement tags.

See the [experiment schema and validation reference](dashboard/experiment-config-schema-and-validation.md) for editor checks and export fields.

### Monitoring data and dashboard

1. Extract a single calendar day in Jakarta time (WIB) using the [BigQuery extraction guide](dashboard/monitoring-bigquery-extraction.md). Keep any workbook with visitor identifiers in approved private storage.
2. Use the raw rows privately to calculate aggregate impressions, clicks, and distinct exposed users. Check the [Excel reconciliation reference](dashboard/monitoring-excel-reconciliation.md) for the first import. Resolve the config version and tracking mappings effective on the report date.
3. Publish only the aggregate report to Elasticsearch. Use the experiment name, reporting scope, and date range as the report key. Include the version in the key if the index stores multiple config versions for the same window. New reports use the top-level `experimentName` field. Exact-match queries use `experimentName.keyword`. The current index has no top-level `experimentId`.
4. The browser calls Express on the same origin. Express searches the private Elasticsearch endpoint and returns the report counts. The monitoring service uses those counts to render the three tabs and derive CTR, exposure share, and lift.

For a multi-day report, count distinct users over the full window. A visitor present on multiple days counts once in the period. Compute CTR from summed clicks and impressions. The [Elasticsearch deployment plan](dashboard/monitoring-elasticsearch-deployment-plan.md) covers mapping, import, and promotion.

## What to set up

| Item | Needed for |
|---|---|
| Node.js 22 or newer, npm, and repository access | Local development, Vite builds, and Express |
| Approved CDN publish access and GTM ownership | Releasing experiment configurations and verifying telemetry |
| BigQuery access and approved private import storage | Creating and reconciling aggregate monitoring reports |
| Elasticsearch endpoint or read alias and scoped read credentials | Express access to published reports. The importer uses a separate write identity. |
| An application host with private network access to Elasticsearch | Live monitoring. Verify connectivity from that host rather than from a developer laptop alone. |
| Company authentication, an HTTPS entry point, and a reverse proxy or equivalent | Restricting access to the deployed dashboard and monitoring API |
| Service supervision, logs, and an owner for rollback | Restarting after failures and responding to release issues |

Local, development and production use separate environment profiles. Process variables override profile files. Git ignores local environment files. On a managed host, set environment variables through the host or secret store. See the [environment table](dashboard/README.md#monitoring-environments).

## Run locally

From the dashboard directory:

```bash
npm ci
npm run dev
```

Open [Monitoring](http://localhost:3000/monitoring) to try mock data with the provided development settings. With a configured local profile and private network access, run `npm start` to test Elasticsearch instead. Use `npm run start:prod` to exercise the production profile. If that profile selects Elasticsearch, it needs a server-side `MONITORING_ES_SEARCH_URL`. Use `MONITORING_ES_API_KEY` only with an HTTPS Elasticsearch endpoint.

To test the live read path from the Express host, run:

```bash
curl --fail-with-body http://127.0.0.1:3000/api/monitoring/experiments
curl --fail-with-body 'http://127.0.0.1:3000/api/monitoring/counts?experimentName=Rekomendasi&version=1.3&startDate=2026-12-09&endDate=2026-12-09'
```

These commands assume the initial Rekomendasi v1.3 report remains available. For 9 December 2026 WIB, the accepted experiment-only totals are 232,825 exposed users, 2,511,920 impressions, and 97,685 clicks.

## Deploy

### Deploy live monitoring on a private server

1. Check out the release commit on an approved host that can reach Elasticsearch. In the dashboard directory, run `npm ci`.
2. Set `MONITORING_SOURCE=es`, an approved `MONITORING_ES_SEARCH_URL`, and any required `MONITORING_ES_API_KEY`. The temporary production profile uses the local staging endpoint. Replace it with the approved production connection when available. Keep credentials in the service manager or secret store.
3. Run `npm run start:prod` under your service supervisor. Express serves the source pages and assets and provides the two monitoring API routes. This hosting path does not require a Vite build. With Elasticsearch configured it listens on `127.0.0.1`, and the API accepts loopback hostnames.
4. Put the company-authenticated HTTPS proxy in front of Express. Forward the dashboard and `/api/monitoring/*` on the same origin. The proxy must reach the local listener and send a loopback upstream Host value, such as `127.0.0.1:3000`, for the existing API host check. Enforce user authorization at the authenticated boundary or backend. The current loopback check is a local guard and does not identify individual users.
5. Verify signed-in and signed-out access through the actual deployment. Confirm the API, page, date window, and breakdowns work from the intended user network before sharing the URL.

### Deploy a Vercel static preview

Use root directory `dashboard`, build command `npm run build`, and output directory `dist`. `dashboard/vercel.json` rewrites app routes to their HTML pages. For a standalone static preview set `MONITORING_SOURCE=mock` or, for an approved restricted preview, `json`. The build copies the workbook aggregate JSON into the output.

To use Elasticsearch on Vercel Production, set `MONITORING_SOURCE=es` and connect same-origin `/api/monitoring/*` routes to the authenticated backend described above. A Vite build does not start Express and the current rewrite file does not configure an API proxy. Verify that deployed routing and authentication work before enabling this mode. Set the source in Vercel's environment settings because the local profile files are ignored by Git. Keep the repo-root CDN deployment separate if it serves the SDK and configuration.

### Publish a configuration change

Review the editor output, export the ZIP, and validate the files before release. Upload the versioned experiment files before publishing the manifest that references them. Confirm the manifest opens, each referenced URL resolves, and the SDK assigns the expected model for a known test visitor and context. Confirm the rendered tracking attributes reach analytics. Keep the previous known-good manifest and versioned files available for rollback. Changing the ID, model order, or weights can change assignments.

## Security and release checklist

- [ ] Raw XLSX files, CSV extracts with visitor IDs, and local env files are outside Git, public assets, and deployed output. Check the actual artifact and verify the old workbook URL is inaccessible.
- [ ] Decide whether the static aggregate preview can be shared with the deployment's audience. Anyone with access to the static deployment can request its JSON directly. Restrict access or remove the preview artifact and route when retiring it.
- [ ] A signed-out request cannot retrieve monitoring data. A user without permission cannot obtain an experiment report by changing the URL or API parameters.
- [ ] Browser traffic uses HTTPS. Elasticsearch uses the approved network and a TLS endpoint with certificate verification for credentialed access. Keep Elasticsearch reachable only by authorized backend and import services.
- [ ] The API uses read-only Elasticsearch access. Separate importer and alias-promotion privileges. Rotate credentials and keep them out of frontend variables, build output, Git, and logs.
- [ ] Confirm the API rejects invalid experiment and window inputs, returns bounded responses, and handles unavailable Elasticsearch without silently showing mock numbers.
- [ ] Reconcile the scope, version, totals, time zone, and daily/hourly rollups against an accepted report. Check the Summary, placement filter, empty window behavior, and default data source on the deployed page.
- [ ] Confirm that configuration Save stays browser-local and that CDN publication requires the expected approval. Check for duplicate experiment IDs and active event-key conflicts before releasing the ZIP.
- [ ] Review dependency updates, proxy rate limits, and service timeouts. Watch startup failures, Elasticsearch errors, response times, and the latest available report date. Keep logs free of visitor identifiers and credentials.
- [ ] Record the release commit, manifest revision, and Elasticsearch alias target. Know how to restore the previous frontend/backend deployment, manifest, or aggregate index independently.

## Troubleshooting

| Symptom | First check |
|---|---|
| Express stops at startup | Check the selected profile, Node.js version, and Elasticsearch URL when the source is `es`. |
| Vercel Monitoring loads, but API requests return 404 | Confirm same-origin API routing to Express. Static HTML rewrites serve pages only. |
| Monitoring API returns 403 | Check authentication and the proxy's upstream Host value against the existing loopback host guard. |
| Monitoring API returns 502 | From the backend host, verify private connectivity, TLS, credentials, and the Elasticsearch response schema. |
| No windows are available | Check the configured experiment/version, scope, and published date windows in Elasticsearch. |
| Monitoring and Excel totals differ | Check whether the workbook includes static placements. Verify the date window and count distinct visitors over the intended scope. |
| An experiment edit appears only in one browser | Export and publish the approved config to the CDN. TEMP saves are browser-local. |
