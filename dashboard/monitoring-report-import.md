# Import a daily monitoring report into Elasticsearch

Run the private importer from the dashboard directory using Node.js 22 or newer. The reporting dashboard continues to use read-only access. There is no browser upload route.

## Set up the import connection

Ask the data team for the approved concrete write index and read alias. Use a separate importer credential with read access to both search targets and create access to the write index. Add the following to a local `.env.import` file in the dashboard directory, or supply the same settings through your shell or secret store. Git ignores this file.

```dotenv
MONITORING_IMPORT_INDEX_URL=https://your-es-host/your-approved-write-index
MONITORING_IMPORT_SEARCH_TARGET_URL=https://your-es-host/ab-test-monitoring
MONITORING_IMPORT_API_KEY=your-import-key
```

Use index or alias URLs without a trailing `/_search`. Both URLs must use the same Elasticsearch origin. The search target is optional and defaults to the write index. If it differs, the importer checks both targets for duplicates. API keys require HTTPS. Confirm that the dashboard read alias includes the approved write index before expecting the new report to appear.

## Prepare and check a file

Use [monitoring-preview.json](server/data/monitoring-preview.json) as the aggregate format. The importer currently supports one day of the configured Rekomendasi v1.3 experiment placement scope. Its canonical experiment metadata must match the dashboard configuration. Top-level and nested period dates must represent the same WIB day. Include the daily counts, 24 hourly buckets, and the model and placement totals. The importer checks that those totals reconcile. Keep raw rows and visitor IDs out of the report.

```bash
npm run import:monitoring -- /path/to/daily-report.json
```

The dry run validates the file and searches for the exact experiment name, config version, scope, and dates. It prints the matching ID if the report already exists. If it prints `ready to create (dry run)`, run:

```bash
npm run import:monitoring -- /path/to/daily-report.json --apply
```

A new report receives a stable ID based on its experiment, version, scope, and dates. Elasticsearch creates that ID only if it is free. An existing report is skipped. Multiple matching documents cause the command to stop so the data team can reconcile them. The importer never replaces a report. To correct an existing report, use the data team's approved correction workflow. After the index refreshes, select the imported day in the dashboard to verify the report.
