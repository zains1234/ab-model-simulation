# Model Assignment Dashboard

The dashboard manages experiment configuration and provides a monitoring preview. It uses Express for local serving and vanilla JavaScript in the browser. See the [frontend and backend structure guide](frontend-backend-structure.md) for a walkthrough of the code.

## Run locally

See the [operations and deployment guide](../PROJECT-OPERATIONS.md) for end-to-end setup and release checks.

Use Node.js 22 or newer. Express loads the selected environment file from the dashboard directory.

```bash
npm install
npm run dev
```

Run these commands from this directory. Open http://localhost:3000. `npm start` starts Express without watch mode. `npm run build` generates the static Vite output under `dist/`. Vercel route rewrites are in [vercel.json](vercel.json).

## Monitoring environments

| Environment | Settings file | Command | Initial monitoring source |
|---|---|---|---|
| Local | `.env.local` | `npm start` | Elasticsearch |
| Development | `.env.development` | `npm run dev` or `npm run build:dev` | Mock |
| Production | `.env.production` | `npm run build` or `npm run start:prod` | Elasticsearch |

Open `/monitoring` in each environment. Set `MONITORING_SOURCE` to `es`, `json`, or `mock`, then restart Express or rebuild the static site. Process environment variables take precedence over files. Express also accepts `APP_ENV=local`, `development`, or `production` to select a profile. The existing `.env` file is supported as a local fallback.

The files are ignored by Git. For Git-based Vercel builds, set `MONITORING_SOURCE=es` in the Production environment and redeploy. The Preview environment can use `json` or `mock`. A static deployment using `es` requires same-origin monitoring API routes backed by an authenticated server with private Elasticsearch access. Keep `MONITORING_ES_SEARCH_URL` and `MONITORING_ES_API_KEY` in the backend environment.

The temporary production Express profile uses the same private Elasticsearch endpoint as local. With Elasticsearch enabled, Express binds to loopback and the monitoring API accepts local requests. A Vercel static build does not start this server.

## Routes

| Route | Purpose |
|---|---|
| `/` | List, filter, create, duplicate and export experiments |
| `/configuration/:name` | Edit an experiment or temporary draft by name |
| `/simulation/:name` | Inspect deterministic assignment, simulate distribution or check repeatability using the CDN SDK |
| `/monitoring` | Compare recommendation exposure and engagement using the workbook aggregate by default |

## Configuration lifecycle

See the [experiment configuration reference](experiment-config-schema-and-validation.md) for exported fields, types, uniqueness rules, and validation coverage.

1. The browser reads the CDN manifest and linked experiment JSON files.
2. The browser merges temporary changes and drafts from localStorage via `TempWorkspace`. Express serves the app and static assets. Saves persist in the current browser.
3. Edit or duplicate an experiment. The editor checks unsaved changes and can prompt before leaving.
4. Export downloads `event-config-production.zip` containing the manifest and active experiment configs. Publish the export to the CDN manually. See the [fallback fields in the configuration reference](experiment-config-schema-and-validation.md#models-and-events) for optional unassigned routes.

## Monitoring

The Date range filter offers 1, 7, and 31 days ending today in Jakarta time (WIB), including today. Custom dates allow up to 31 calendar days, counting both endpoints. Every range can be selected. If the data source has no report for the exact dates, the page shows an empty state with the selected range. Reports with measured zero counts remain visible.

To view the workbook preview, choose custom dates and set both dates to 9 December 2026 WIB. The mock source contains historical samples that end on 26 November 2026. The engagement tab has a placement selector and daily/hourly CTR in WIB. Trend charts use Chart.js and include a table of values.

| Tab | Metrics |
|---|---|
| Summary | Exposed visitors, impressions, clicks, CTR, model overview, exposure gap and CTR lift |
| Bucketing & Config Health | Configured weights versus observed exposure, expected exposed users and daily exposure share |
| User Engagement & Media Impact | Model comparison by placement and recommendation CTR trends |

[monitoringService.js](src/js/services/monitoringService.js) provides the workbook and mock reports. The Elasticsearch provider is available through the opt-in local Express adapter. [The query guide](monitoring-bigquery-extraction.md) maps the SQL to the tabs and documents offline validation in Excel. CDN publishing automation and live monitoring integration are future work.

For the workbook-backed preview and instructions for switching to Elasticsearch, see the [monitoring JSON handoff](monitoring-json-preview-and-elasticsearch-handoff.md).
