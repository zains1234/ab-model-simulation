# Import a daily monitoring report into Elasticsearch

Run the private importer from the dashboard directory using Node.js 22 or newer. The reporting dashboard continues to use read-only access. There is no browser upload route.

## Set up the import connection

Ask the data team for the approved concrete write index and read alias. Use a separate importer credential with read access to both search targets and create access to the write index. Add the following to a local `.env.import` file in the dashboard directory, or supply the same settings through your shell or secret store. Git ignores this file.

```dotenv
MONITORING_IMPORT_INDEX_URL=https://your-es-host/your-approved-write-index
MONITORING_IMPORT_SEARCH_TARGET_URL=https://your-es-host/ab-test-monitoring
MONITORING_IMPORT_API_KEY=your-import-key
```

Use index or alias URLs without a trailing `/_search`. The current local setup uses `http://10.250.1.170/ab-test-monitoring` as the import target. If the team moves the alias, confirm that it still routes writes to the approved index. Both URLs must use the same Elasticsearch origin. The search target is optional and defaults to the write index. If it differs, the importer checks both targets for duplicates. API keys require HTTPS. Confirm that the dashboard read alias includes the approved write index before expecting the new report to appear.

## Prepare and check a file

Each upload contains one WIB day in the experiment-placement scope and the experiment metadata that applies to its counts. Top-level and nested period dates must agree. Include daily, model and placement totals. Hourly data can be empty. If supplied, include all 24 hours. The importer validates the metadata and reconciles the totals before upload. Keep raw rows and visitor IDs out of the report.

```bash
npm run import:monitoring -- /path/to/daily-report.json
```

The dry run validates the file and searches for the exact experiment name, config version, scope, and dates. It prints the matching ID if the report already exists. If it prints `ready to create (dry run)`, run:

```bash
npm run import:monitoring -- /path/to/daily-report.json --apply
```

A new report receives a stable ID based on its experiment, version, scope, and dates. Elasticsearch creates that ID only if it is free. An existing report is skipped. Multiple matching documents cause the command to stop so the data team can reconcile them. The importer never replaces a report. To correct an existing report, use the data team's approved correction workflow. After the index refreshes, select the imported day in the dashboard to verify the report.

## Import all daily files in the inbox

Place one aggregate JSON report per WIB date in `dashboard/server/import/inbox/`. Use filenames such as `monitoring-2026-12-09.json`. The filename date must match both report dates and both dates in `counts.period`. The inbox ignores report files in Git.

Run these commands from `dashboard/`:

```bash
npm run import:monitoring:batch
npm run import:monitoring:batch -- --apply
```

The first command checks the files and Elasticsearch without writing. The second creates every valid missing report. The batch uses the same `.env.import`, validator, duplicate check, and stable document IDs as the single-file command. A file with an invalid name, mismatched dates, or an import error is reported while processing continues for other files. The final counts show how many reports were created, skipped, failed, or ready in a dry run. The command exits with an error status if any file failed. Leave the files in the inbox and rerun the batch whenever you add reports.

## Schedule one Raw Data CSV per day

Use the [Raw Data columns](monitoring-excel-reconciliation.md#raw-data) from the [daily BigQuery extraction](monitoring-bigquery-extraction.md#single-daily-extraction-query). Write one completed UTF-8 CSV for one experiment and one WIB day to a private path. Use the filename format `DD-MM-YYYY_ExperimentName_Raw-Data.csv`. For example, `10-12-2026_Rekomendasi_Raw-Data.csv` selects 10 December 2026 WIB and the exact CDN experiment name `Rekomendasi`. The rows' `event_date` must match that date. The command selects rows whose `experiment_id` matches the filename experiment name. Keep visitor IDs as text. The scheduler can use the previous completed WIB day once that day's data is ready.

From the dashboard directory, try a dry run first:

```bash
MONITORING_BASELINE_MODEL=modelA npm run import:monitoring:raw -- /private/10-12-2026_Rekomendasi_Raw-Data.csv
```

After the dry run, add `--apply` to publish:

```bash
MONITORING_BASELINE_MODEL=modelA npm run import:monitoring:raw -- /private/10-12-2026_Rekomendasi_Raw-Data.csv --apply
```

For a daily job, pass the folder once so the command processes each CSV in it:

```bash
MONITORING_BASELINE_MODEL=modelA npm run import:monitoring:raw -- /private/monitoring-csv --apply
```

Omit `--apply` for a dry run. The folder scan is nonrecursive. For each CSV, the command reads its experiment name and date from the filename and checks the approved Elasticsearch search and write targets. If a one-day report already exists for that name and date in the monitoring scope, the command skips the file before opening it or reading CDN metadata. The filename lookup accepts any config version because the filename does not contain one. Missing reports still use the importer’s exact-version duplicate check and create-only write. The command reports created, skipped, ready, and failed counts. Any failed file makes it exit with an error after checking the other files.

The command calculates the worksheet metrics in memory, writes aggregate JSON into `server/import/inbox/raw/experiment-Rekomendasi/version-1.3/monitoring-2026-12-10.json` for that example and version, and calls the single-report importer. The importer reads `.env.import` and skips reports already in Elasticsearch. If that JSON location already contains a different report, the command stops for review. The raw command imports its own output directly. The workbook batch command scans only the top level of the inbox. A dry run writes the local aggregate JSON and checks Elasticsearch without publishing.

The command uses the production CDN to map each placement and tracking code to a model. The filename supplies the exact experiment name. Use `MONITORING_CDN_EXPERIMENT_URL` when the day's effective version differs from the active CDN version. The raw CSV has no config version or baseline column. Supply the same `MONITORING_BASELINE_MODEL` used by other reports for that version if you want comparable CTR lift across dates. Leave it unset for versions without a baseline.

| Workbook section | How the raw workflow supplies it |
| --- | --- |
| Configuration | The CDN supplies the version, model weights and placement settings. The job can receive a baseline model for CTR lift. |
| Summary | Count distinct visitors with an impression. The dashboard uses configured-model event totals to calculate its overall CTR. |
| Modal Overview | Count each exposed visitor once per model, sum impressions and clicks, and derive CTR and baseline lift in the dashboard. |
| Bucketing & Config Health | Derive expected users from the audience and configured weight. Compare observed exposure share with that weight. |
| Daily Exposure Share | Keep overall and per-model distinct counts for the WIB day. |
| User Engagement & Media Impact | Count distinct visitors and sum events for each configured placement and model. |
| Daily & hourly Recommendation CTR | Keep daily placement totals and all 24 WIB hourly buckets. The dashboard divides clicks by impressions for the chosen scope. |

Eligible tagged impressions from the configured static and fallback placements can contribute to the overall exposed audience. The report keeps model and placement event totals scoped to configured models. Visitors with no impressions do not contribute to exposure. Click and impression totals still include rows with blank visitor IDs. Unknown placement/tracking pairs stop the run so they can be checked against the CDN. Since the extract is already grouped, deduplicate landing-table events upstream if required. Only the aggregate is sent to Elasticsearch.

## Convert daily CSV folders into inbox JSON

Create one folder per WIB day under the repository's `data/` directory. Name the folder `DD-MM-YYYY`. Export each calculated sheet as a UTF-8 CSV and prefix its name with the folder date and ` Raw Data - `. For example:

```text
data/09-12-2026/
├── 09-12-2026 Raw Data - Bucketing & Config Health.csv
├── 09-12-2026 Raw Data - Configuration.csv
├── 09-12-2026 Raw Data - Daily & hourly Recommendation CTR.csv
├── 09-12-2026 Raw Data - Daily Exposure Share.csv
├── 09-12-2026 Raw Data - Modal Overview.csv
├── 09-12-2026 Raw Data - Summary.csv
└── 09-12-2026 Raw Data - User Engagement & Media Impact.csv
```

Use the [workbook source map](monitoring-workbook-sources.md) for the column and scope definitions. The converter reads Summary, Daily Exposure Share, Modal Overview, and User Engagement & Media Impact. It also reads Daily & hourly Recommendation CTR when present. Configuration and Bucketing & Config Health exports are available for reconciliation. The current report still uses configured metadata and derives traffic split metrics. Recalculate formulas before exporting. `Raw Data` can stay in the source workbook.

From `dashboard/`, run:

```bash
npm run convert:monitoring
```

The converter uses Python 3 and reads the production CDN manifest and versioned experiment config. It defaults to `Rekomendasi`. Set `MONITORING_EXPERIMENT_NAME` to select another experiment. For historical exports, set `MONITORING_CDN_EXPERIMENT_URL` to the published versioned config that applied on the report date. Verify the version if the Configuration CSV has no Version value. The converter checks workbook model weights against the CDN and reads the baseline from Configuration.

It gets `counts.exposedUsers` from Summary and checks the date and audience against Daily Exposure Share. Model and placement counts come from their CSV exports. Summary audience and all-placement event totals include static placements. Dashboard impressions, clicks, and CTR still use the configured experiment placements. Hourly impressions and clicks come from the Daily & hourly Recommendation CTR CSV. The converter maps the `Placements` column to `eventKey` inside `counts.hourly[].placements` and reconciles hourly counts with the placement comparison export. These rows support the hourly chart for all experiment placements and for an individual placement. Older CSVs without the column still supply model totals for the all-placement chart. Hourly CTR does not require exposed-user counts. Daily records use a WIB calendar `date` and keep exposed-user and model audience counts. Hourly records use a UTC `bucketStart` timestamp. For single-day exports, the daily placement rows use the totals from User Engagement & Media Impact. Only aggregate JSON is written.

The December 9 folder produces `server/import/inbox/monitoring-2026-12-09.json`. Existing JSON files are skipped. Move an older JSON out of the inbox if you want to regenerate it. Directories outside the date naming pattern are ignored. The output checksum reflects the matching CSV files in the date folder.

Review the results and run `npm run import:monitoring:batch` for an Elasticsearch dry run. Add `-- --apply` to the batch command when ready to upload.
