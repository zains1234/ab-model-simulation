# Model Assignment Dashboard

The dashboard manages experiment configuration and provides a monitoring preview. It uses Express for local serving and vanilla JavaScript in the browser.

## Run locally

```bash
npm install
npm run dev
```

Run these commands from this directory. Open http://localhost:3000. `npm start` starts Express without watch mode. `npm run build` generates the static Vite output under `dist/`. Vercel route rewrites are in [vercel.json](vercel.json).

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

The experiment and date filters apply to the report. The workbook preview shows 9 December 2026 WIB. To view the 7-day or 14-day mock report, open `/monitoring?source=mock`. The engagement tab has a placement selector and daily/hourly CTR in WIB. Trend charts use Chart.js and include a table of values.

| Tab | Metrics |
|---|---|
| Summary | Exposed visitors, impressions, clicks, CTR, model overview, exposure gap and CTR lift |
| Bucketing & Config Health | Configured weights versus observed exposure, expected exposed users and daily exposure share |
| User Engagement & Media Impact | Model comparison by placement and recommendation CTR trends |

[monitoringService.js](src/js/services/monitoringService.js) provides the workbook and mock reports. The API provider is a stub. [The query guide](monitoring-bigquery-extraction.md) maps the SQL to the tabs and documents offline validation in Excel. CDN publishing automation and live monitoring integration are future work.

For the workbook-backed preview and instructions for switching to Elasticsearch, see the [monitoring JSON handoff](monitoring-json-preview-and-elasticsearch-handoff.md).
