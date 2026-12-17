# Model Assignment Dashboard

The dashboard manages experiment configuration and provides a monitoring preview. It uses Express for local serving and vanilla JavaScript in the browser. See the [frontend and backend structure guide](frontend-backend-structure.md) for a walkthrough of the code.

Read the [dashboard flow and code reference](dashboard-flow-and-code-reference.md) to follow the application from setup through publishing and monitoring.

## Getting started

Run the commands in this guide from the `dashboard/` directory. Use Node.js 22 or newer with npm. The CSV converter also needs Python 3.

From the repository root, install the dependencies and start the development server:

```bash
cd dashboard
npm ci
npm run dev
```

`npm ci` installs the versions recorded in `package-lock.json`. Open [http://localhost:3000](http://localhost:3000) while the server is running. Press **Ctrl+C** in the terminal to stop it. See the [operations and deployment guide](../PROJECT-OPERATIONS.md) for server setup and release checks.

## npm commands

### Run the app

| Command | What it does | When to use it |
|---|---|---|
| `npm start` | Starts the Express server with the local profile and reads `.env.local`. The local profile also supports the older `.env` file. | Open the dashboard locally, including live Elasticsearch monitoring if configured. Restart after changing settings. |
| `npm run dev` | Starts Express with the development profile and restarts the server when watched server files change. | Work on the dashboard with the settings in `.env.development`. Refresh the browser to see changes to HTML or CSS. |
| `npm run start:prod` | Starts Express with the production profile. Express serves both the dashboard and the monitoring API when Elasticsearch is configured. | Test production settings locally or run Express on the backend host. If the source is `es`, provide a reachable Elasticsearch search URL. |

### Build and preview the static site

| Command | What it does | When to use it |
|---|---|---|
| `npm run build:dev` | Builds the static dashboard into `dist/` using development settings. | Check the build with the development data source. |
| `npm run build` | Builds the static dashboard into `dist/` using production settings. | Check the output before deployment. Vercel can run this same command when deploying the frontend. |
| `npm run preview` | Serves an existing `dist/` build locally. Open the URL printed in the terminal. | Check what the static build looks like. Build first. |

Vite preview serves static files. Monitoring requires same-origin Express API routes. Vercel page routes are defined in [vercel.json](vercel.json).

### Convert and import monitoring reports

| Command | What it does | When to use it |
|---|---|---|
| `npm run convert:monitoring` | Reads the per-sheet CSV exports in date folders under the repository's `data/` directory and writes aggregate JSON to the import inbox. It skips dates with existing JSON. | Prepare reports before checking Elasticsearch. Export the calculated sheets as CSV files. |
| `npm run import:monitoring -- <json-file> [--apply]` | Validates one named report and checks whether it already exists in Elasticsearch. With `--apply`, it creates the report if it is missing. | Check or import one report. Replace `<json-file>` with its path. |
| `npm run import:monitoring:batch -- [--apply]` | Checks all dated JSON files in the inbox. With `--apply`, it creates valid missing reports and skips existing ones. | Process several daily reports in one command. Read the final counts for successful, skipped, and failed files. |

The `--` tells npm to pass the remaining arguments to the project script. Brackets in the table mean the option is optional. Leave off `--apply` for a dry run that checks Elasticsearch without writing.

For example, save the daily CSV exports in `data/09-12-2026/` and configure `dashboard/.env.import` as described in the [import guide](monitoring-report-import.md). Then run:

```bash
npm run convert:monitoring
npm run import:monitoring:batch
npm run import:monitoring:batch -- --apply
```

The converter creates `server/import/inbox/monitoring-2026-12-09.json`. To work with just that file, use the single-report command:

```bash
npm run import:monitoring -- server/import/inbox/monitoring-2026-12-09.json
npm run import:monitoring -- server/import/inbox/monitoring-2026-12-09.json --apply
```

For a scheduler with one Raw Data CSV per day, use [the raw CSV import command](monitoring-report-import.md#schedule-one-raw-data-csv-per-day) to calculate and import the report directly.

## Monitoring environments

| Environment | Settings file | Command | Monitoring source |
|---|---|---|---|
| Local | `.env.local` | `npm start` | Elasticsearch |
| Development | `.env.development` | `npm run dev` or `npm run build:dev` | Elasticsearch |
| Production | `.env.production` | `npm run build` or `npm run start:prod` | Elasticsearch |

Open `/monitoring` in each environment. Set `MONITORING_ES_SEARCH_URL` for Express, then restart the server. Process environment variables take precedence over files. Set `APP_ENV` to `local`, `development`, or `production` to select a profile. The existing `.env` file is supported as a local fallback.

The environment files are ignored by Git. To serve monitoring on Vercel, route same-origin API requests through an authenticated backend with private Elasticsearch access. Keep `MONITORING_ES_SEARCH_URL` and `MONITORING_ES_API_KEY` in the backend environment.

The local, development, and temporary production Express profiles use the same private Elasticsearch endpoint. Express binds to loopback and the monitoring API accepts local requests. A Vercel static build does not start this server.

## Routes

| Route | Purpose |
|---|---|
| `/` | List, filter, create, duplicate and export experiments |
| `/configuration/:name` | Edit an experiment or temporary draft by name |
| `/simulation/:name` | Inspect deterministic assignment, simulate distribution or check repeatability using the CDN SDK |
| `/monitoring` | Compare recommendation exposure and engagement using Elasticsearch reports |

## Configuration lifecycle

See the [experiment configuration reference](experiment-config-schema-and-validation.md) for exported fields, types, uniqueness rules, and validation coverage.

1. The browser reads the CDN manifest and linked experiment JSON files.
2. The browser merges temporary changes and drafts from localStorage via `TempWorkspace`. Express serves the app and static assets. Saves persist in the current browser.
3. Edit or duplicate an experiment. The editor checks unsaved changes and can prompt before leaving.
4. Export downloads `event-config-production.zip` containing the manifest and active experiment configs. Publish the export to the CDN manually. See the [fallback fields in the configuration reference](experiment-config-schema-and-validation.md#models-and-events) for optional unassigned routes.

## Monitoring

The Date range filter offers 1, 7, and 31 days ending today in Jakarta time (WIB), including today. Custom dates allow up to 31 calendar days, counting both endpoints. Every range can be selected. The dashboard shows available reports fully inside the selected dates and displays coverage when some days are missing. With no reports, it shows an empty state. Elasticsearch combines nonoverlapping reports by summing impressions and clicks, then recalculating CTR. When it combines reports, it labels summed daily distinct audience counts as exposed visitor-days. Reports with measured zero counts remain visible.

To inspect the 9 December 2026 WIB report, import it into Elasticsearch if needed, then select that date. The engagement tab has a placement selector and daily/hourly CTR in WIB. Trend charts use Chart.js and include a table of values.

| Tab | Metrics |
|---|---|
| Summary | Exposed visitors, impressions, clicks, CTR, model overview, exposure gap and CTR lift |
| Bucketing & Config Health | Configured weights versus observed exposure, expected exposed users and daily exposure share |
| User Engagement & Media Impact | Model comparison by placement and recommendation CTR trends |

[monitoringService.js](src/js/services/monitoringService.js) reads the same-origin Express API. See the [BigQuery extraction guide](monitoring-bigquery-extraction.md) for source data and the [workbook source map](monitoring-workbook-sources.md) for the reporting fields.

See the [Elasticsearch handoff](monitoring-json-preview-and-elasticsearch-handoff.md) for CDN experiment discovery and historical report metadata.
