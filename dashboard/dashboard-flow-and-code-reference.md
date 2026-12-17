# Dashboard flow and code reference

This guide follows the work from opening a page to publishing configuration or viewing a monitoring report. The [dashboard README](README.md) lists commands, the [file map](frontend-backend-structure.md) explains ownership, and the [schema reference](experiment-config-schema-and-validation.md) documents field types and uniqueness rules.

- [Follow the project flows](#start-with-the-three-kinds-of-data)
- [Find the main files and state](#code-ownership-and-important-state)
- [Review the security fixes](#security-and-maintenance-review)
- [Look up a function](#function-reference)
- [Look up a variable or parameter](#variable-and-parameter-index)

## Start with the three kinds of data

| Data | Where it lives | How it gets there |
| --- | --- | --- |
| Published experiment settings | Production CDN manifest and versioned config files | An operator exports a ZIP from the dashboard and publishes it |
| Temporary edits and drafts | Browser localStorage for the current origin | Creating a draft or saving from Configuration |
| Monitoring reports | Private Elasticsearch index or alias | BigQuery extraction, workbook calculations, CSV conversion, and an explicit aggregate import |

Express serves dashboard pages and exposes two same-origin monitoring endpoints. Browser controllers render the pages. The monitoring service converts the API response into the values used by the tabs. Vite builds browser assets for static hosting. A static dashboard still needs a route to the Express backend for monitoring.

## Flow 1 — Configure and publish an experiment

1. Open Home. The page calls `loadCdnExperiments`, which is the public browser name for `loadConfiguration`. It loads the CDN manifest and follows each `config_url` to the versioned settings.
2. `TempWorkspace.merge` applies the browser's saved TEMP edits over the published list. The table can filter by status, archive visibility, project, and search text. Clicking an action passes the experiment name to the relevant controller.
3. Open Configuration. The route contains the experiment name. The page resolves a draft or a merged experiment and initializes the form with targeting, ordered model weights, and placement settings.
4. Edit the form. A placement can be static or choose a URL and tracking value per assigned model. An optional unassigned configuration can serve uncovered buckets. The validator checks names, targeting, models, percentages and event settings. It checks active placement conflicts in overlapping audiences.
5. Save. The controller records the settings in the browser with the appropriate version and shows the TEMP status. The unsaved-change guard compares the current form to the saved snapshot and protects navigation.
6. Export. `exportAll` validates the export candidates, writes a schema v3 manifest and schema v2 experiment files, and downloads a ZIP. An operator publishes the versioned files and then the manifest. Production GTM and the assignment SDK can consume the published version after deployment.

### Flow 2 — Simulate assignment

Open Simulation for a named experiment. The browser resolves its CDN or TEMP settings and builds a request context from the form. **Distribution** illustrates the configured split over simulated visitors. **Inspect** checks targeting, then reports the hash, bucket, and selected model for one ID. **Consistency** repeats the same hash and bucket inputs. These tests run in the browser and are separate from the monitoring reports.

### Flow 3 — Convert measured results and publish to Elasticsearch

1. Extract a calendar day of analytics in WIB using the [BigQuery guide](monitoring-bigquery-extraction.md). Keep visitor-level inputs in approved private storage.
2. Calculate report sheets and export the daily CSV files. The converter reads the aggregate exports, resolves the applicable versioned CDN config, and checks the workbook's model weights and baseline. Use a versioned CDN URL for a historical export when the current manifest points at a newer config.
3. The converter writes one aggregate JSON file per WIB day into the private import inbox. It skips existing outputs. The report contains the experiment name and version, metadata, date window, and counts. No visitor IDs are needed by the dashboard.
4. Run the importer in dry-run mode. It checks the report structure and count reconciliation and looks up the date window and experiment version in Elasticsearch. Apply mode uses a create-only request with a stable document ID. Batch mode validates dates from filenames and reports created, skipped, ready, and failed counts.

For a scheduled job, the [raw CSV command](monitoring-report-import.md#schedule-one-raw-data-csv-per-day) calculates the aggregate directly and calls the same importer.

### Flow 4 — Read and display monitoring

1. `GET /api/monitoring/experiments` combines active experiment versions from the CDN and published versions from Elasticsearch. The list can include an active version that has no report for the selected dates.
2. `GET /api/monitoring/counts` receives the experiment name, config version, and inclusive WIB start and end dates. The limit is 31 calendar days. The backend retrieves reports contained in that window and selects nonoverlapping periods that cover the most days.
3. With one report, use its stored period audience. When combining reports, sum impressions and clicks and count daily distinct audiences as exposed visitor-days. A returning visitor can count once on each day. The UI shows coverage when some requested days are missing. An empty match produces `null`.
4. The monitoring service calculates rates from counts, retaining numerators and denominators. It uses the saved report metadata so older results keep their original weights and baseline.
5. The page renders **Summary**, **Bucketing & Config Health**, and **User Engagement & Media Impact**. The placement selector and daily/hourly CTR control reuse the loaded report. The page destroys Chart.js instances when changing views and mounts charts for the visible tab.

| UI value | Calculation |
| --- | --- |
| Recommendation CTR | Click events divided by impressions. Recalculate from totals across dates or models. |
| Model CTR lift | Model CTR divided by baseline CTR, minus one. Requires a usable baseline. |
| Observed exposure share | Model exposed audience divided by overall report audience. |
| Expected exposed audience | Overall reported audience times configured model weight, rounded for display. |
| Exposure gap | Observed exposure share minus configured weight, in percentage points. |
| Coverage | Number of available report days shown within the selected range. |

## Code ownership and important state

| File or layer | Responsibility | State to recognize |
| --- | --- | --- |
| [Express entry point](server.js) | Load settings, mount static routes, register API, and listen on loopback | `settings`, `PORT`, `monitoringEndpoint`, `app` |
| [Configuration and simulation core](src/js/legacy-core.js) | Shared rendering, validation, export and SDK simulation | `experiments` is the current page's list. `editingId` identifies the selected experiment by name in the editor. `homeStatus`, `currentPage`, `pageSize`, and `selectedPreviewName` control the Home view. |
| [Configuration controller](src/js/pages/configuration.js) | Load one experiment or draft, implement TEMP save and navigation guard | The saved form signature tracks edits. `pendingNavigation` is the destination held by the unsaved dialog. |
| [TEMP workspace](src/js/services/temp-workspace-service.js) | Persist temporary records and drafts in browser storage | `STORAGE_KEY` and `DRAFTS_KEY` are scoped by browser origin. `__workspaceSource`, `__workspaceBaseName`, and `__workspaceKind` describe how to merge edits and are removed before export. |
| [Monitoring page](src/js/pages/monitoring.js) | Handle filters, tab state, coverage and charts | `request` prevents an old response from replacing a newer selection. `currentReport` is reused for placement and granularity changes. `trendConfigs` and chart instances track chart lifecycle. |
| [Monitoring browser service](src/js/services/monitoringService.js) | Fetch API data and build view models | `experimentRequest` memoizes the experiment list for the page lifetime and clears on rejection. `counts` is the backend response. `summary`, `bucketing`, and `engagement` are view models. |
| [Monitoring CDN adapter](server/monitoring-cdn.js) | Discover active published experiments and validate the metadata shape | `MANIFEST_URL`, `eventKeys`, `models`, `baseline`. The CDN's `percentage` becomes monitoring's `weight`. |
| [Monitoring Elasticsearch adapter](server/monitoring-elasticsearch.js) | Discover historical versions, query matching windows and aggregate | `reportFilters` constrains schema and scope. `MAX_DAYS` limits selection size. `best` stores the best nonoverlapping selection from each day forward. |
| [CSV converter](server/import/convert-monitoring-csv.py) | Turn workbook aggregate exports into validated daily JSON | `DATA` is the CSV root, `INBOX` the output, `day` is the WIB folder date, and `sourceChecksum` identifies the export inputs. |
| [Report importer](server/import/import-monitoring-report.js) | Check presence and create one aggregate report | `apply` controls writes. `id` comes from the experiment name, version, scope and dates. Write credentials belong only to the import process. |

## Security and maintenance review

- Experiment and model names flow from CDN or browser-local data into the UI. Keep them as data. The Home and model-row controls now bind JavaScript handlers directly and pass names as strings. HTML escaping still protects names rendered into text and attributes.
- The Home archive visibility check now lives in one predicate. Status filtering, archive visibility, search, and project filtering still combine before pagination. The target-row helper now accepts only the flag it uses to distinguish required rows.
- Express binds to loopback and checks the Host for monitoring requests. That check does not authenticate dashboard users. Use the company-authenticated HTTPS boundary and same-origin API routing described in the [operations guide](../PROJECT-OPERATIONS.md).
- Separate the backend Elasticsearch read credentials from the import writer. CDN and Elasticsearch requests carry timeouts. Confirm deployed connectivity, authentication, and the real report totals as part of release verification.

## Function reference

The following tables group named functions and named methods by file. The variable index afterward includes short-lived local declarations and parameters, with source links for the exact assignment and scope. Generated `dist` files, dependencies, and anonymous callback names are represented by their owning source and call sites.

### [server/import/convert-monitoring-csv.py](server/import/convert-monitoring-csv.py)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [csv_path](server/import/convert-monitoring-csv.py#L27) | `directory, sheet` | Build the expected export path for one date folder and sheet name. |
| [matching_rows](server/import/convert-monitoring-csv.py#L31) | `directory, sheet, fields, name, optional` | Validate CSV headers and yield stripped rows for the selected experiment. |
| [redirect_request](server/import/convert-monitoring-csv.py#L49) | `self, req, fp, code, msg, headers, newurl` | Decline redirects on requests for production CDN configuration. |
| [cdn_json](server/import/convert-monitoring-csv.py#L53) | `url` | Fetch and decode a CDN JSON document with a timeout. |
| [load_experiment](server/import/convert-monitoring-csv.py#L58) | `name` | Resolve the selected active manifest entry or an explicit versioned CDN URL and extract experiment settings. |
| [apply_workbook_configuration](server/import/convert-monitoring-csv.py#L88) | `directory, experiment` | Check the CSV's model names, weights and any version, then attach its baseline. |
| [whole_number](server/import/convert-monitoring-csv.py#L117) | `value` | Parse a nonnegative integral count within JavaScript's safe integer range. |
| [row_date](server/import/convert-monitoring-csv.py#L126) | `value` | Parse a date from accepted Daily Exposure Share formats. |
| [source_checksum](server/import/convert-monitoring-csv.py#L135) | `paths` | Hash ordered export filenames and file content digests. |
| [exactly_one](server/import/convert-monitoring-csv.py#L146) | `rows, label` | Require a single matching row and return it. |
| [event_counts](server/import/convert-monitoring-csv.py#L153) | `row` | Read the Impressions and Clicks columns into the report's count names. |
| [hourly_counts](server/import/convert-monitoring-csv.py#L157) | `directory, name, day, model_totals, placements` | Read hourly CSV rows, reconcile totals and build 24 UTC timestamps for the WIB day. |
| [convert](server/import/convert-monitoring-csv.py#L209) | `directory, day, experiment` | Join one date folder's aggregate sheets into one import-ready report. |
| [main](server/import/convert-monitoring-csv.py#L396) | None | Read command arguments or input folders, run the command and report its outcome. |
| [convert_raw](server/import/convert-monitoring-csv.py#L265) | `path, day, experiment, events` | Aggregate one documented raw CSV into distinct audience counts and placement-level hourly event totals. |
| [raw_main](server/import/convert-monitoring-csv.py#L360) | `args` | Prepare and atomically publish the local aggregate file, then run the existing single-report importer. |


### [server/import/import-monitoring-batch.js](server/import/import-monitoring-batch.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [importBatch](server/import/import-monitoring-batch.js#L11) | `{ directory = INBOX, env, apply = false, request, log = console.log }` | Read date-named inbox files, validate period consistency, run the importer and summarize outcomes. |
| [main](server/import/import-monitoring-batch.js#L46) | `args` | Read command arguments or input folders, run the command and report its outcome. |

### [server/import/import-monitoring-report.js](server/import/import-monitoring-report.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [importSettings](server/import/import-monitoring-report.js#L13) | None | Read settings used by the private report import command. |
| [targetUrl](server/import/import-monitoring-report.js#L23) | `value, label` | Validate an Elasticsearch endpoint URL before using it for an import request. |
| [importReport](server/import/import-monitoring-report.js#L37) | `input, { env, apply = false, request = fetch }` | Validate a report, look up an existing document and optionally create it with a stable identifier. |
| [send](server/import/import-monitoring-report.js#L51) | `url, method, body` | Send one import API request with the scoped write credentials, timeout and JSON body. |
| [readReportFile](server/import/import-monitoring-report.js#L83) | `file` | Read and parse a bounded aggregate report JSON file. |
| [main](server/import/import-monitoring-report.js#L94) | `args` | Read command arguments or input folders, run the command and report its outcome. |

### [server/import/validate-monitoring-report.js](server/import/validate-monitoring-report.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [validateReport](server/import/validate-monitoring-report.js#L11) | `report` | Validate the import envelope and reconcile daily, hourly, model and placement counts. |
| [eventTotalsMatch](server/import/validate-monitoring-report.js#L45) | `row, rows` | Check that summed impressions and clicks match a reference row. |
| [samePlacement](server/import/validate-monitoring-report.js#L49) | `{ eventKey, model }` | Identify rows with the same event key and model. |

### [server/monitoring-cdn.js](server/monitoring-cdn.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [metadataText](server/monitoring-cdn.js#L4) | `value` | Check whether a metadata value is nonblank text. |
| [normalizeExperiment](server/monitoring-cdn.js#L6) | `experiment` | Validate experiment identity, target, model weights, placements and optional baseline, then copy supported fields. |
| [fetchCdnExperiments](server/monitoring-cdn.js#L29) | None | Read the CDN manifest, follow active config links, and derive monitoring models and experiment placements. |
| [getJson](server/monitoring-cdn.js#L30) | `url` | Fetch CDN JSON with a timeout and reject unsuccessful responses. |

### [server/monitoring-elasticsearch.js](server/monitoring-elasticsearch.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [periodLength](server/monitoring-elasticsearch.js#L12) | `start, end` | Validate ISO calendar dates and return the inclusive day count or zero. |
| [normalizeCounts](server/monitoring-elasticsearch.js#L23) | `counts, entry, experiment` | Validate the period, counts, model and placement coverage, and daily and hourly bucket order. |
| [number](server/monitoring-elasticsearch.js#L25) | `value` | Require a nonnegative safe integer before using a count. |
| [models](server/monitoring-elasticsearch.js#L29) | `rows, withEvents` | Validate model rows and include event totals when the caller requests them. |
| [placements](server/monitoring-elasticsearch.js#L38) | `rows, withAudience` | Validate one row per expected event key and model and include audience counts when requested. |
| [hourlyRows](server/monitoring-elasticsearch.js#L53) | `rows` | Accept complete placement buckets or the supported older model-only hourly shape. |
| [groupBy](server/monitoring-elasticsearch.js#L90) | `rows, keyFor` | Collect rows into a Map using a key supplied by the caller. |
| [combineReports](server/monitoring-elasticsearch.js#L100) | `reports, period` | Choose nonoverlapping report windows, then combine audience-day counts and event totals when needed. |
| [sum](server/monitoring-elasticsearch.js#L126) | `rows, key` | Add the specified numeric field across a collection of rows. |
| [rollup](server/monitoring-elasticsearch.js#L127) | `rows, audienceRows, keyFor` | Combine event totals and sum daily audience counts within each model or model-placement group. |
| [registerMonitoringRoutes](server/monitoring-elasticsearch.js#L148) | `app, endpoint, apiKey` | Validate the Elasticsearch connection settings and install the two monitoring read routes. |
| [search](server/monitoring-elasticsearch.js#L156) | `body` | Send a bounded Elasticsearch search with the backend credential when configured. |
| [experimentKey](server/monitoring-elasticsearch.js#L172) | `{ name, version }` | Encode the name and version together for catalog matching. |
| [listPublishedExperiments](server/monitoring-elasticsearch.js#L174) | None | Page through the Elasticsearch catalog grouped by experiment name and version. |
| [findReports](server/monitoring-elasticsearch.js#L200) | `{ experimentName, version, startDate, endDate }` | Query the requested version and contained dates, then validate windows and stored metadata. |
| [localRoute](server/monitoring-elasticsearch.js#L235) | `handler` | Apply no-store caching, check the loopback hostname and translate backend failures into HTTP responses. |

### [server/monitoring-environment.js](server/monitoring-environment.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [monitoringEnvironment](server/monitoring-environment.js#L9) | `profile, env = process.env` | Merge the chosen environment file and process settings, with process values taking priority. |
| [readSettings](server/monitoring-environment.js#L12) | `filename` | Read and parse one env file, treating a missing file as empty. |

### [src/js/legacy-core.js](src/js/legacy-core.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [loadConfiguration](src/js/legacy-core.js#L9) | None | Read published CDN settings for the configuration, Home and simulation flows. |
| [migrateExperiment](src/js/legacy-core.js#L32) | `exp_item` | Normalize older experiment model and event forms into the current editor format. |
| [escapeHtml](src/js/legacy-core.js#L73) | `x` | Encode characters for insertion into HTML text and quoted attributes. |
| [save](src/js/legacy-core.js#L86) | None | Persist a TEMP record in the workspace or re-render the list when invoked as the page-level wrapper. |
| [render](src/js/legacy-core.js#L89) | None | Filter, paginate and display the current workspace list and its preview cards. |
| [setHomeStatus](src/js/legacy-core.js#L163) | `status` | Set the Home status filter and return to the first page. |
| [changePage](src/js/legacy-core.js#L164) | `direction` | Move the experiment table page and redraw. |
| [selectPreview](src/js/legacy-core.js#L165) | `name, checked` | Set or clear the selected experiment preview. |
| [renderCurrentConfigurations](src/js/legacy-core.js#L166) | `list=experiments` | Draw configuration summary cards for all visible experiments or a selected experiment. |
| [newExperiment](src/js/legacy-core.js#L202) | None | Start an experiment draft using default targets and model weights. |
| [editExperiment](src/js/legacy-core.js#L220) | `experiment_name` | Populate the editor form from a selected experiment. |
| [closeExperiment](src/js/legacy-core.js#L234) | None | Return to Home using the current navigation handler. |
| [renderExpTarget](src/js/legacy-core.js#L235) | `exp_target` | Draw required and custom targeting rows from an experiment. |
| [addExpTarget](src/js/legacy-core.js#L240) | `key = "", value = "", isDefault = false` | Append a target field row with the correct required or removable controls. |
| [currentModels](src/js/legacy-core.js#L245) | None | Collect model names and percentages from the editor. |
| [allocationTotal](src/js/legacy-core.js#L256) | `models` | Sum configured model weights. |
| [hasUnassignedBuckets](src/js/legacy-core.js#L260) | `models, total = allocationTotal(models)` | Check whether the configured model weights leave buckets uncovered. |
| [currentEvents](src/js/legacy-core.js#L266) | `includeHiddenUnassigned = false` | Collect event settings, model values and applicable fallback settings from the editor. |
| [renderExpModels](src/js/legacy-core.js#L349) | `models, recs` | Populate model rows and synchronize placement fields. |
| [addModel](src/js/legacy-core.js#L356) | `name, percentage, rerender = true` | Add another model to the editor and update dependent placement fields. |
| [removeModel](src/js/legacy-core.js#L369) | `name` | Remove a model and reconcile its dependent placement configuration. |
| [renameModel](src/js/legacy-core.js#L396) | `oldName, newName, models` | Rename a model while keeping its placement configuration associated with it. |
| [bindModelRows](src/js/legacy-core.js#L460) | None | Attach model rename and weight change handlers to current controls. |
| [renderModelRow](src/js/legacy-core.js#L477) | `model_item` | Build a single form row and its remove action. |
| [updateModelTotalPercentage](src/js/legacy-core.js#L493) | None | Refresh the model weight total and show applicable unassigned settings. |
| [syncEvents](src/js/legacy-core.js#L513) | `recs` | Rebuild the placement editor from its saved field values. |
| [toggleVariantJson](src/js/legacy-core.js#L521) | None | Open or close the raw variant configuration editor. |
| [cancelVariantJson](src/js/legacy-core.js#L532) | None | Exit the raw editor without applying the text. |
| [normalizeUnassigned](src/js/legacy-core.js#L541) | `eventKey, eventConfig` | Validate and normalize one optional fallback configuration. |
| [validateVariantJson](src/js/legacy-core.js#L560) | `data` | Check manually edited event JSON before applying it. |
| [applyVariantJson](src/js/legacy-core.js#L593) | None | Parse event JSON and replace the placement editor on successful validation. |
| [addRec](src/js/legacy-core.js#L619) | `key = "event", value = null, rerender = true` | Append a placement editor card and initialize its event-specific controls. |
| [renderEventFields](src/js/legacy-core.js#L714) | `event_section, event_type, models, value = null` | Render the static settings or model rows for a placement. |
| [collectExpData](src/js/legacy-core.js#L840) | None | Assemble the current experiment object from the editor form. |
| [findDuplicateExperimentName](src/js/legacy-core.js#L857) | `exp_data, ignore_item = null` | Search the loaded workspace for a duplicate name, excluding the current entry when supplied. |
| [findActiveEventConflicts](src/js/legacy-core.js#L872) | `exp_data, ignore_name = null` | Detect overlapping active experiments that reuse event keys. |
| [showValidationAlert](src/js/legacy-core.js#L912) | `errors, success = false` | Present validation feedback in the editor. |
| [closeValidationAlert](src/js/legacy-core.js#L940) | None | Dismiss the editor's validation feedback. |
| [validate](src/js/legacy-core.js#L944) | `exp_data` | Check experiment identity, status, targeting, model weights, placements and active conflicts. |
| [saveExperiment](src/js/legacy-core.js#L1212) | None | Validate and save the experiment through the current editor's save workflow. |
| [setExperimentStatus](src/js/legacy-core.js#L1236) | `experiment_name, status, statusSelect` | Apply a status change, enforce the page's transition rules and update the workspace. |
| [restoreStatusSelect](src/js/legacy-core.js#L1244) | None | Restore the previous status after a rejected or canceled change. |
| [duplicateExperiment](src/js/legacy-core.js#L1311) | `experiment_name` | Build an editable copy of an experiment with a new identity and draft status. |
| [preventWhitespace](src/js/legacy-core.js#L1322) | `input` | Remove whitespace from the event-key input as the user types. |
| [toFolderName](src/js/legacy-core.js#L1325) | `input` | Hash an experiment name to produce its deterministic export folder. |
| [exportAll](src/js/legacy-core.js#L1335) | None | Validate export candidates, create versioned config files and the manifest, and download the ZIP. |
| [normalizeVersion](src/js/legacy-core.js#L1434) | `value` | Normalize a displayed or entered experiment version for editor use. |
| [showHome](src/js/legacy-core.js#L1435) | None | Navigate back to the dashboard home view from the active page. |
| [showDetailTab](src/js/legacy-core.js#L1436) | `tab` | Open or switch the selected configuration or simulation view. |
| [openExperiment](src/js/legacy-core.js#L1437) | `name, tab="configuration"` | Open the configuration or simulation route for the selected experiment. |
| [toggleContextJson](src/js/legacy-core.js#L1439) | None | Open or close the simulation request-context JSON editor. |
| [cancelContextJson](src/js/legacy-core.js#L1459) | None | Close the JSON editor without applying changes. |
| [applyContextJson](src/js/legacy-core.js#L1467) | None | Parse and validate the simulated context, then update its form fields. |
| [renderSimulationContext](src/js/legacy-core.js#L1491) | `contextValues` | Build default and custom simulation context inputs. |
| [simulationCustomRow](src/js/legacy-core.js#L1507) | `key="", value=""` | Return markup for a custom simulation target row. |
| [addSimulationTarget](src/js/legacy-core.js#L1510) | None | Append a custom context field and synchronize the request. |
| [removeSimulationTarget](src/js/legacy-core.js#L1518) | `button` | Remove the selected custom context field and synchronize the request. |
| [syncSimulationContext](src/js/legacy-core.js#L1522) | None | Collect model-request context fields and display audience eligibility. |
| [runSimulationTest](src/js/legacy-core.js#L1539) | `type` | Set the active simulation action and call its test function. |
| [renderSimulationVisual](src/js/legacy-core.js#L1540) | `type, data` | Show the distribution, single-user inspection or consistency result. |
| [updateAllocationVisual](src/js/legacy-core.js#L1541) | None | Redraw the configured model allocation bar and legend. |
| [hash](src/js/legacy-core.js#L1559) | `s` | Hash the simulation's experiment-and-user key using the SDK-compatible digest. |
| [distribution](src/js/legacy-core.js#L1565) | None | Simulate visitors and count how many land in each model or remain unassigned. |
| [inspect](src/js/legacy-core.js#L1624) | None | Check one visitor's targeting, hash, bucket and assigned model. |
| [consistency](src/js/legacy-core.js#L1658) | None | Repeat a fixed input and verify that the hash and bucket remain stable. |

### [src/js/pages/configuration.js](src/js/pages/configuration.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [currentData](src/js/pages/configuration.js#L10) | None | Read and normalize the current configuration form for comparison with the saved snapshot. |
| [isDirty](src/js/pages/configuration.js#L35) | None | Compare the form to its saved snapshot. |
| [updateUnloadGuard](src/js/pages/configuration.js#L41) | None | Enable or remove the browser warning for unsaved changes. |
| [showUnsavedModal](src/js/pages/configuration.js#L49) | `destination` | Display save/discard choices and remember the requested destination. |
| [continueNavigation](src/js/pages/configuration.js#L55) | None | Close the unsaved dialog and continue to its saved destination. |
| [initGuard](src/js/pages/configuration.js#L61) | None | Install form input and navigation listeners for unsaved changes. |
| [showExperimentStatus](src/js/pages/configuration.js#L81) | `data, isTemp` | Set the detail status and TEMP indicators. |
| [showHome](src/js/pages/configuration.js#L88) | None | Navigate back to the dashboard home view from the active page. |
| [showDetailTab](src/js/pages/configuration.js#L93) | `tab` | Open or switch the selected configuration or simulation view. |
| [saveExperiment](src/js/pages/configuration.js#L100) | None | Validate and save the experiment through the current editor's save workflow. |
| [boot](src/js/pages/configuration.js#L131) | None | Resolve the route experiment, load the relevant form or simulation view and surface errors. |

### [src/js/pages/main.js](src/js/pages/main.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [loadSavedExperiments](src/js/pages/main.js#L4) | None | Fetch the CDN list, merge TEMP records and render Home with error feedback. |
| [makeUniqueName](src/js/pages/main.js#L30) | `prefix` | Generate a short unused name for a new or duplicate draft. |
| [newExperiment](src/js/pages/main.js#L41) | None | Start an experiment draft using default targets and model weights. |
| [duplicateExperiment](src/js/pages/main.js#L57) | `experimentName` | Build an editable copy of an experiment with a new identity and draft status. |
| [openExperiment](src/js/pages/main.js#L70) | `name, tab` | Open the configuration or simulation route for the selected experiment. |
| [setExperimentStatus](src/js/pages/main.js#L76) | `experimentName, status, statusSelect` | Apply a status change, enforce the page's transition rules and update the workspace. |
| [clearTempChanges](src/js/pages/main.js#L103) | None | Confirm, clear browser-local edits and reload the published configuration list. |
| [save](src/js/pages/main.js#L114) | None | Persist a TEMP record in the workspace or re-render the list when invoked as the page-level wrapper. |

### [src/js/pages/monitoring.js](src/js/pages/monitoring.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [element](src/js/pages/monitoring.js#L7) | `id` | Find a monitoring element by its HTML ID. |
| [percent](src/js/pages/monitoring.js#L17) | `value` | Format a rate with two decimal places and show a dash for an unavailable rate. |
| [signed](src/js/pages/monitoring.js#L18) | `value, unit` | Format a signed difference or lift with the requested unit. |
| [escape](src/js/pages/monitoring.js#L19) | `value` | Encode report labels for use in browser markup. |
| [modelLabel](src/js/pages/monitoring.js#L28) | `model` | Create an escaped model label with its chart color. |
| [renderAllocation](src/js/pages/monitoring.js#L32) | `rows, label` | Draw the allocation pairs and table from the bucketing view model. |
| [destroyTrend](src/js/pages/monitoring.js#L45) | None | Destroy the current Chart.js instance before switching or rerendering. |
| [mountVisibleTrend](src/js/pages/monitoring.js#L50) | None | Create the chart for the visible dashboard panel. |
| [renderTrend](src/js/pages/monitoring.js#L73) | `id, labels, variants, series, { showTargets = false, hourly = false } = {}` | Prepare a chart configuration, chart accessibility and fallback value table. |
| [callback](src/js/pages/monitoring.js#L112) | `value` | Decide whether a navigation event needs the unsaved-change guard. |
| [filter](src/js/pages/monitoring.js#L116) | `item` | Build the search conditions used to detect an existing aggregate report. |
| [filter](src/js/pages/monitoring.js#L118) | `item` | Build the search conditions used to detect an existing aggregate report. |
| [label](src/js/pages/monitoring.js#L119) | `item` | Find the display settings associated with a model name. |
| [renderSummary](src/js/pages/monitoring.js#L134) | `summary, baseline, label` | Populate KPI cards, exposure and lift text, and the model overview. |
| [trendSeries](src/js/pages/monitoring.js#L162) | `days, variants` | Read one metric per model per bucket, preserving missing values. |
| [renderPlacements](src/js/pages/monitoring.js#L167) | `engagement, label` | Display the placement comparison rows for the current placement. |
| [renderCtrTrend](src/js/pages/monitoring.js#L177) | `engagement, variants` | Choose the current placement and granularity and draw the CTR series. |
| [renderReport](src/js/pages/monitoring.js#L194) | `report, variants, label` | Render the monitoring view models, source text, and experiment context. |
| [setState](src/js/pages/monitoring.js#L211) | `state, message = "", period = null` | Show loading, empty, error or ready state and the selected calendar period. |
| [refresh](src/js/pages/monitoring.js#L226) | None | Fetch the selected report and disregard a response superseded by a newer request. |
| [label](src/js/pages/monitoring.js#L248) | `name` | Find the display settings associated with a model name. |
| [selectTab](src/js/pages/monitoring.js#L267) | `selected` | Update tab state, panel visibility, focus behavior and the chart lifecycle. |
| [presetPeriod](src/js/pages/monitoring.js#L294) | `days` | Compute a range ending today in WIB. |
| [selectedPeriod](src/js/pages/monitoring.js#L301) | None | Read the active preset or valid custom dates. |
| [updateRangeInputs](src/js/pages/monitoring.js#L311) | None | Show or hide the custom date controls for the selected range mode. |
| [init](src/js/pages/monitoring.js#L321) | None | Load experiment choices, initialize controls and render the first monitoring query. |
| [refreshCtrTrend](src/js/pages/monitoring.js#L352) | None | Update the placement table or CTR chart with the current report. |

### [src/js/pages/simulation.js](src/js/pages/simulation.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [boot](src/js/pages/simulation.js#L3) | None | Resolve the route experiment, load the relevant form or simulation view and surface errors. |

### [src/js/services/monitoringService.js](src/js/services/monitoringService.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [sum](src/js/services/monitoringService.js#L4) | `rows, key` | Add the specified numeric field across a collection of rows. |
| [isValidPeriod](src/js/services/monitoringService.js#L7) | `{ startDate, endDate }` | Check the browser's date input format and inclusive date limit. |
| [fetchMonitoring](src/js/services/monitoringService.js#L17) | `path` | Request JSON from the same-origin monitoring API. |
| [listExperiments](src/js/services/monitoringService.js#L27) | None | Return the available monitoring experiment versions. The API wrapper caches its lookup for the page. |
| [getCounts](src/js/services/monitoringService.js#L34) | `{ experimentName, version, startDate, endDate }` | Send the selected experiment and dates to the monitoring counts endpoint. |
| [listExperiments](src/js/services/monitoringService.js#L106) | None | Return the available monitoring experiment versions. The API wrapper caches its lookup for the page. |
| [rate](src/js/services/monitoringService.js#L110) | `numerator, denominator` | Keep numerator and denominator alongside the calculated percentage. |
| [lift](src/js/services/monitoringService.js#L114) | `metric, baseline` | Calculate relative percentage change against a usable baseline rate. |
| [summarize](src/js/services/monitoringService.js#L118) | `experiment, counts, allocation` | Build the overall KPI, model rows, strongest split gap and CTR leaders. |
| [getBucketing](src/js/services/monitoringService.js#L135) | `experiment, counts` | Calculate expected and observed exposure, percentage-point gaps and daily shares. |
| [ctrPoints](src/js/services/monitoringService.js#L153) | `buckets, eventKey, models` | Convert time bucket counts into per-model CTR points for a placement scope. |
| [getEngagement](src/js/services/monitoringService.js#L163) | `experiment, counts` | Build placement comparison rows and daily and hourly CTR series. |
| [getMonitoring](src/js/services/monitoringService.js#L185) | `query` | Validate a query and convert the selected published counts into a report for the page. |

### [src/js/services/temp-workspace-service.js](src/js/services/temp-workspace-service.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [readStore](src/js/services/temp-workspace-service.js#L8) | None | Read persisted TEMP records and surface malformed storage. |
| [writeStore](src/js/services/temp-workspace-service.js#L20) | `records` | Persist TEMP records with the current storage version and timestamp. |
| [readDrafts](src/js/services/temp-workspace-service.js#L35) | None | Read browser-local drafts and return an empty list if unavailable. |
| [writeDrafts](src/js/services/temp-workspace-service.js#L44) | `drafts` | Save the draft list in localStorage. |
| [normalizeName](src/js/services/temp-workspace-service.js#L48) | `name` | Trim and lowercase a name for workspace matching. |
| [cleanForExport](src/js/services/temp-workspace-service.js#L52) | `experiment` | Copy an experiment and remove browser workspace metadata. |
| [markTemp](src/js/services/temp-workspace-service.js#L60) | `data, baseName, kind` | Copy an experiment and add its TEMP origin and operation metadata. |
| [merge](src/js/services/temp-workspace-service.js#L68) | `cdnExperiments` | Overlay TEMP update, create and delete records onto the CDN list. |
| [findRecord](src/js/services/temp-workspace-service.js#L100) | `records, baseName, dataName, kind` | Locate the stored record to replace by its base or draft name. |
| [isTemp](src/js/services/temp-workspace-service.js#L117) | `experiment` | Check whether an experiment came from the TEMP workspace. |
| [save](src/js/services/temp-workspace-service.js#L120) | `experiment, kind, baseName` | Persist a TEMP record in the workspace or re-render the list when invoked as the page-level wrapper. |
| [saveDraft](src/js/services/temp-workspace-service.js#L141) | `draft` | Insert or replace an unsaved draft by normalized name. |
| [getDraft](src/js/services/temp-workspace-service.js#L149) | `name` | Return the matching draft if present. |
| [removeDraft](src/js/services/temp-workspace-service.js#L153) | `name` | Remove the matching draft from localStorage. |
| [clear](src/js/services/temp-workspace-service.js#L157) | None | Clear this dashboard's TEMP records and drafts from localStorage. |
| [count](src/js/services/temp-workspace-service.js#L161) | None | Return the count of saved TEMP records. |
| [draftCount](src/js/services/temp-workspace-service.js#L164) | None | Return the count of unsaved drafts. |

### [src/js/shared/utils.js](src/js/shared/utils.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [cloneData](src/js/shared/utils.js#L3) | `value` | Clone JSON-compatible data so browser edits do not mutate the original object. |
| [stableStringify](src/js/shared/utils.js#L6) | `value` | Serialize sorted object keys for a consistent dirty-state comparison. |
| [notify](src/js/shared/utils.js#L13) | `message, type` | Show a notification and reset the timer that hides it. |
| [getRouteName](src/js/shared/utils.js#L21) | None | Decode the experiment name from the browser route. |

### [vite.config.js](vite.config.js)

| Function | Parameters | Purpose |
| --- | --- | --- |
| [getFiles](vite.config.js#L11) | `directory` | Walk an asset directory recursively and return file paths. |
| [copyAndMinify](vite.config.js#L31) | `sourceDir, destinationDir, type` | Copy assets to the output tree and minify JavaScript or CSS according to the requested type. |
| [minifyStaticFiles](vite.config.js#L71) | None | Create the Vite plugin that prepares assets referenced by the HTML pages. |
| [writeBundle](vite.config.js#L75) | `{ dir }` | Run the asset copy and minification after Vite writes the bundle. |

## Variable and parameter index

Each source link points to the declaration. The snippet shows the initializer where available. Repeated names are listed under their function or callback because their meaning is local to that scope. JavaScript functions passed inline to another function are labeled by line. Python comprehension bindings appear under the owning function.

### [server.js](server.js)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [express](server.js#L3) (const) | Imported dependency or value from this module. `require('express')` |
| [path](server.js#L4) (const) | Imported dependency or value from this module. `require('path')` |
| [monitoringEnvironment](server.js#L5) (const) | Imported dependency or value from this module. `require('./server/monitoring-environment')` |
| [ROOT](server.js#L7) (const) | `__dirname` |
| [settings](server.js#L8) (const) | Resolved server configuration. `monitoringEnvironment(process.env.APP_ENV &#124;&#124; process.argv[2] &#124;&#124; 'local')` |
| [app](server.js#L9) (const) | Express application used to register routes. `express()` |
| [PORT](server.js#L10) (const) | `Number(settings.PORT) &#124;&#124; 3000` |
| [monitoringEndpoint](server.js#L11) (const) | `settings.MONITORING_ES_SEARCH_URL` |
| [registerMonitoringRoutes](server.js#L27) (const) | Imported dependency or value from this module. `require('./server/monitoring-elasticsearch')` |

#### Callback at line 23 in File or module

| Binding | How it gets its value |
| --- | --- |
| [req](server.js#L23) (Parameter) | Input supplied by the caller. `req` |
| [res](server.js#L23) (Parameter) | Input supplied by the caller. `res` |

#### Callback at line 24 in File or module

| Binding | How it gets its value |
| --- | --- |
| [req](server.js#L24) (Parameter) | Input supplied by the caller. `req` |
| [res](server.js#L24) (Parameter) | Input supplied by the caller. `res` |

#### Callback at line 25 in File or module

| Binding | How it gets its value |
| --- | --- |
| [req](server.js#L25) (Parameter) | Input supplied by the caller. `req` |
| [res](server.js#L25) (Parameter) | Input supplied by the caller. `res` |

#### Callback at line 30 in File or module

| Binding | How it gets its value |
| --- | --- |
| [req](server.js#L30) (Parameter) | Input supplied by the caller. `req` |
| [res](server.js#L30) (Parameter) | Input supplied by the caller. `res` |

#### Callback at line 34 in File or module

| Binding | How it gets its value |
| --- | --- |
| [req](server.js#L34) (Parameter) | Input supplied by the caller. `req` |
| [res](server.js#L34) (Parameter) | Input supplied by the caller. `res` |

### [server/import/convert-monitoring-csv.py](server/import/convert-monitoring-csv.py)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [csv](server/import/convert-monitoring-csv.py#L4) (Import) | `import csv` |
| [datetime](server/import/convert-monitoring-csv.py#L6) (Import) | `from datetime import datetime, timedelta` |
| [timedelta](server/import/convert-monitoring-csv.py#L6) (Import) | `from datetime import datetime, timedelta` |
| [Decimal](server/import/convert-monitoring-csv.py#L7) (Import) | `from decimal import Decimal, InvalidOperation` |
| [InvalidOperation](server/import/convert-monitoring-csv.py#L7) (Import) | `from decimal import Decimal, InvalidOperation` |
| [hashlib](server/import/convert-monitoring-csv.py#L8) (Import) | `import hashlib` |
| [json](server/import/convert-monitoring-csv.py#L9) (Import) | `import json` |
| [os](server/import/convert-monitoring-csv.py#L10) (Import) | `import os` |
| [Path](server/import/convert-monitoring-csv.py#L11) (Import) | `from pathlib import Path` |
| [re](server/import/convert-monitoring-csv.py#L12) (Import) | `import re` |
| [sys](server/import/convert-monitoring-csv.py#L14) (Import) | `import sys` |
| [urljoin](server/import/convert-monitoring-csv.py#L16) (Import) | `from urllib.parse import urljoin, urlsplit` |
| [urlsplit](server/import/convert-monitoring-csv.py#L16) (Import) | `from urllib.parse import urljoin, urlsplit` |
| [HTTPRedirectHandler](server/import/convert-monitoring-csv.py#L17) (Import) | `from urllib.request import HTTPRedirectHandler, build_opener` |
| [build_opener](server/import/convert-monitoring-csv.py#L17) (Import) | `from urllib.request import HTTPRedirectHandler, build_opener` |
| [IMPORT](server/import/convert-monitoring-csv.py#L20) (Assignment) | `Path(__file__).resolve().parent` |
| [DATA](server/import/convert-monitoring-csv.py#L21) (Assignment) | `IMPORT.parents[2] / "data"` |
| [INBOX](server/import/convert-monitoring-csv.py#L22) (Assignment) | `IMPORT / "inbox"` |
| [MANIFEST_URL](server/import/convert-monitoring-csv.py#L23) (Assignment) | `"https://cdn.detik.net.id/analytic-model/config/production/index.json"` |
| [DATE_FOLDER](server/import/convert-monitoring-csv.py#L24) (Assignment) | `re.compile(r"\d{2}-\d{2}-\d{4}")` |

#### csv_path

| Binding | How it gets its value |
| --- | --- |
| [directory](server/import/convert-monitoring-csv.py#L27) (Parameter) | Directory to inspect, convert or import. |
| [sheet](server/import/convert-monitoring-csv.py#L27) (Parameter) | Input supplied by the caller. |

#### matching_rows

| Binding | How it gets its value |
| --- | --- |
| [directory](server/import/convert-monitoring-csv.py#L31) (Parameter) | Directory to inspect, convert or import. |
| [sheet](server/import/convert-monitoring-csv.py#L31) (Parameter) | Input supplied by the caller. |
| [fields](server/import/convert-monitoring-csv.py#L31) (Parameter) | Input supplied by the caller. |
| [name](server/import/convert-monitoring-csv.py#L31) (Parameter) | Name used for the current lookup or label. |
| [optional](server/import/convert-monitoring-csv.py#L31) (Parameter) | Input supplied by the caller. |
| [path](server/import/convert-monitoring-csv.py#L32) (Assignment) | `csv_path(directory, sheet)` |
| [stream](server/import/convert-monitoring-csv.py#L33) (Context value) | `path.open(encoding="utf-8-sig", newline="") as stream:` |
| [reader](server/import/convert-monitoring-csv.py#L34) (Assignment) | `csv.DictReader(stream, strict=True)` |
| [columns](server/import/convert-monitoring-csv.py#L35) (Assignment) | `{header.strip().casefold(): header for header in (reader.fieldnames or [])}` |
| [header](server/import/convert-monitoring-csv.py#L35) (Loop value) | `reader.fieldnames or [])}` |
| [missing](server/import/convert-monitoring-csv.py#L36) (Assignment) | `field for field in fields if field.casefold() not in columns]` |
| [field](server/import/convert-monitoring-csv.py#L36) (Loop value) | `fields if field.casefold() not in columns]` |
| [selected](server/import/convert-monitoring-csv.py#L39) (Assignment) | `*fields, *(field for field in optional if field.casefold() in columns))` |
| [field](server/import/convert-monitoring-csv.py#L39) (Loop value) | `optional if field.casefold() in columns))` |
| [raw](server/import/convert-monitoring-csv.py#L40) (Loop value) | `reader:` |
| [value](server/import/convert-monitoring-csv.py#L41) (Loop value) | Value being validated, displayed, or transformed. `raw.values()):` |
| [row](server/import/convert-monitoring-csv.py#L43) (Assignment) | Current record being validated or rendered. `{field: raw[columns[field.casefold()]].strip() for field in selected}` |
| [field](server/import/convert-monitoring-csv.py#L43) (Loop value) | `selected}` |

#### redirect_request

| Binding | How it gets its value |
| --- | --- |
| [self](server/import/convert-monitoring-csv.py#L49) (Parameter) | Input supplied by the caller. |
| [req](server/import/convert-monitoring-csv.py#L49) (Parameter) | Input supplied by the caller. |
| [fp](server/import/convert-monitoring-csv.py#L49) (Parameter) | Input supplied by the caller. |
| [code](server/import/convert-monitoring-csv.py#L49) (Parameter) | Input supplied by the caller. |
| [msg](server/import/convert-monitoring-csv.py#L49) (Parameter) | Input supplied by the caller. |
| [headers](server/import/convert-monitoring-csv.py#L49) (Parameter) | Input supplied by the caller. |
| [newurl](server/import/convert-monitoring-csv.py#L49) (Parameter) | Input supplied by the caller. |

#### cdn_json

| Binding | How it gets its value |
| --- | --- |
| [url](server/import/convert-monitoring-csv.py#L53) (Parameter) | Input supplied by the caller. |
| [response](server/import/convert-monitoring-csv.py#L54) (Context value) | HTTP response returned by the server. `build_opener(NoRedirect()).open(url, timeout=5) as response:` |

#### load_experiment

| Binding | How it gets its value |
| --- | --- |
| [name](server/import/convert-monitoring-csv.py#L58) (Parameter) | Name used for the current lookup or label. |
| [override](server/import/convert-monitoring-csv.py#L59) (Assignment) | `os.environ.get("MONITORING_CDN_EXPERIMENT_URL")` |
| [entry](server/import/convert-monitoring-csv.py#L60) (Assignment) | `None` |
| [url](server/import/convert-monitoring-csv.py#L62) (Assignment) | `override` |
| [manifest](server/import/convert-monitoring-csv.py#L64) (Assignment) | Result of the indicated request. `cdn_json(MANIFEST_URL)` |
| [entry](server/import/convert-monitoring-csv.py#L67) (Assignment) | `exactly_one((row for row in manifest["experiments"]` |
| [row](server/import/convert-monitoring-csv.py#L67) (Loop value) | Current record being validated or rendered. `manifest["experiments"]` |
| [url](server/import/convert-monitoring-csv.py#L69) (Assignment) | `urljoin(MANIFEST_URL, entry["config_url"])` |
| [location](server/import/convert-monitoring-csv.py#L71) (Assignment) | `urlsplit(url)` |
| [config](server/import/convert-monitoring-csv.py#L76) (Assignment) | Result of the indicated request. `cdn_json(url)` |
| [experiment](server/import/convert-monitoring-csv.py#L80) (Assignment) | Experiment configuration or report metadata. `{key: config[key] for key in ("id", "name", "version", "status", "target")}` |
| [key](server/import/convert-monitoring-csv.py#L80) (Loop value) | `"id", "name", "version", "status", "target")}` |
| [row](server/import/convert-monitoring-csv.py#L81) (Loop value) | Current record being validated or rendered. `config["models"]]` |
| [key](server/import/convert-monitoring-csv.py#L82) (Loop value) | `config["events"].items() if value["type"] == "experiment"]` |
| [value](server/import/convert-monitoring-csv.py#L82) (Loop value) | Value being validated, displayed, or transformed. `config["events"].items() if value["type"] == "experiment"]` |

#### apply_workbook_configuration

| Binding | How it gets its value |
| --- | --- |
| [directory](server/import/convert-monitoring-csv.py#L88) (Parameter) | Directory to inspect, convert or import. |
| [experiment](server/import/convert-monitoring-csv.py#L88) (Parameter) | Experiment configuration or report metadata. |
| [name](server/import/convert-monitoring-csv.py#L89) (Assignment) | Name used for the current lookup or label. `experiment["name"]` |
| [configuration](server/import/convert-monitoring-csv.py#L90) (Assignment) | `list(matching_rows(directory, "Configuration",` |
| [by_model](server/import/convert-monitoring-csv.py#L92) (Assignment) | `{row["Model"]: row for row in configuration}` |
| [row](server/import/convert-monitoring-csv.py#L92) (Loop value) | Current record being validated or rendered. `configuration}` |
| [expected](server/import/convert-monitoring-csv.py#L93) (Assignment) | `{model["name"] for model in experiment["models"]}` |
| [model](server/import/convert-monitoring-csv.py#L93) (Loop value) | Model name or model row. `experiment["models"]}` |
| [baselines](server/import/convert-monitoring-csv.py#L96) (Assignment) | `[]` |
| [model](server/import/convert-monitoring-csv.py#L97) (Loop value) | Model name or model row. `experiment["models"]:` |
| [row](server/import/convert-monitoring-csv.py#L98) (Assignment) | Current record being validated or rendered. `by_model[model["name"]]` |
| [weight](server/import/convert-monitoring-csv.py#L101) (Assignment) | `row["Configured Weight"]` |
| [percent](server/import/convert-monitoring-csv.py#L103) (Assignment) | `Decimal(weight.rstrip("%")) * (1 if weight.endswith("%") else 100)` |

#### whole_number

| Binding | How it gets its value |
| --- | --- |
| [value](server/import/convert-monitoring-csv.py#L117) (Parameter) | Value being validated, displayed, or transformed. |
| [number](server/import/convert-monitoring-csv.py#L120) (Assignment) | `int(value.partition(".")[0])` |

#### row_date

| Binding | How it gets its value |
| --- | --- |
| [value](server/import/convert-monitoring-csv.py#L126) (Parameter) | Value being validated, displayed, or transformed. |
| [pattern](server/import/convert-monitoring-csv.py#L127) (Loop value) | `"%Y-%m-%d", "%d/%m/%Y"):` |

#### source_checksum

| Binding | How it gets its value |
| --- | --- |
| [paths](server/import/convert-monitoring-csv.py#L135) (Parameter) | Input supplied by the caller. |
| [digest](server/import/convert-monitoring-csv.py#L136) (Assignment) | `hashlib.sha256()` |
| [path](server/import/convert-monitoring-csv.py#L137) (Loop value) | `sorted(paths):` |
| [stream](server/import/convert-monitoring-csv.py#L138) (Context value) | `path.open("rb") as stream:` |
| [file_digest](server/import/convert-monitoring-csv.py#L139) (Assignment) | `hashlib.sha256(stream.read())` |

#### exactly_one

| Binding | How it gets its value |
| --- | --- |
| [rows](server/import/convert-monitoring-csv.py#L146) (Parameter) | Input supplied by the caller. |
| [label](server/import/convert-monitoring-csv.py#L146) (Parameter) | Input supplied by the caller. |
| [rows](server/import/convert-monitoring-csv.py#L147) (Assignment) | `list(rows)` |

#### event_counts

| Binding | How it gets its value |
| --- | --- |
| [row](server/import/convert-monitoring-csv.py#L153) (Parameter) | Current record being validated or rendered. |

#### hourly_counts

| Binding | How it gets its value |
| --- | --- |
| [directory](server/import/convert-monitoring-csv.py#L157) (Parameter) | Directory to inspect, convert or import. |
| [name](server/import/convert-monitoring-csv.py#L157) (Parameter) | Name used for the current lookup or label. |
| [day](server/import/convert-monitoring-csv.py#L157) (Parameter) | Input supplied by the caller. |
| [model_totals](server/import/convert-monitoring-csv.py#L157) (Parameter) | Input supplied by the caller. |
| [placements](server/import/convert-monitoring-csv.py#L157) (Parameter) | Placement rows for the current model or period. |
| [sheet](server/import/convert-monitoring-csv.py#L158) (Assignment) | `"Daily & hourly Recommendation CTR"` |
| [models](server/import/convert-monitoring-csv.py#L161) (Assignment) | `{row["name"] for row in model_totals}` |
| [row](server/import/convert-monitoring-csv.py#L161) (Loop value) | Current record being validated or rendered. `model_totals}` |
| [placement_pairs](server/import/convert-monitoring-csv.py#L162) (Assignment) | `{(row["eventKey"], row["model"]) for row in placements}` |
| [row](server/import/convert-monitoring-csv.py#L162) (Loop value) | Current record being validated or rendered. `placements}` |
| [counts](server/import/convert-monitoring-csv.py#L163) (Assignment) | Count object or count formatter in this scope. `{}` |
| [by_placement](server/import/convert-monitoring-csv.py#L164) (Assignment) | `False` |
| [rows](server/import/convert-monitoring-csv.py#L165) (Assignment) | `matching_rows(directory, sheet, ("Date & Time", "Experiment ID", "Model", "Impressions", "Clicks"),` |
| [row](server/import/convert-monitoring-csv.py#L167) (Loop value) | Current record being validated or rendered. `rows:` |
| [model](server/import/convert-monitoring-csv.py#L168) (Assignment) | Model name or model row. `row["Model"]` |
| [by_placement](server/import/convert-monitoring-csv.py#L171) (Assignment) | `"Placements" in row` |
| [placement](server/import/convert-monitoring-csv.py#L172) (Assignment) | `row.get("Placements")` |
| [value](server/import/convert-monitoring-csv.py#L175) (Assignment) | Value being validated, displayed, or transformed. `row["Date & Time"]` |
| [timestamp](server/import/convert-monitoring-csv.py#L177) (Assignment) | `datetime.strptime(value, "%m/%d/%Y %H:%M:%S")` |
| [timestamp](server/import/convert-monitoring-csv.py#L179) (Assignment) | `datetime.strptime(value.replace("T", " "), "%Y-%m-%d %H:%M:%S")` |
| [key](server/import/convert-monitoring-csv.py#L180) (Assignment) | `timestamp.hour, placement, model)` |
| [expected](server/import/convert-monitoring-csv.py#L186) (Assignment) | `placements if by_placement else model_totals` |
| [row](server/import/convert-monitoring-csv.py#L187) (Loop value) | Current record being validated or rendered. `expected:` |
| [placement](server/import/convert-monitoring-csv.py#L188) (Assignment) | `row.get("eventKey")` |
| [model](server/import/convert-monitoring-csv.py#L189) (Assignment) | Model name or model row. `row["model"] if by_placement else row["name"]` |
| [metric](server/import/convert-monitoring-csv.py#L190) (Loop value) | `"impressions", "clicks"):` |
| [total](server/import/convert-monitoring-csv.py#L191) (Assignment) | `sum(values[metric] for (_, key, variant), values in counts.items()` |
| [_](server/import/convert-monitoring-csv.py#L191) (Loop value) | `counts.items()` |
| [key](server/import/convert-monitoring-csv.py#L191) (Loop value) | `counts.items()` |
| [variant](server/import/convert-monitoring-csv.py#L191) (Loop value) | Model shown in the current chart. `counts.items()` |
| [values](server/import/convert-monitoring-csv.py#L191) (Loop value) | `counts.items()` |
| [midnight_utc](server/import/convert-monitoring-csv.py#L196) (Assignment) | `datetime.combine(day, datetime.min.time()) - timedelta(hours=7)` |
| [placement](server/import/convert-monitoring-csv.py#L201) (Loop value) | `(row["eventKey"], row["model"]) if by_placement else (None, row["name"])` |
| [model](server/import/convert-monitoring-csv.py#L201) (Loop value) | Model name or model row. `(row["eventKey"], row["model"]) if by_placement else (None, row["name"])` |
| [row](server/import/convert-monitoring-csv.py#L203) (Loop value) | Current record being validated or rendered. `expected` |
| [hour](server/import/convert-monitoring-csv.py#L205) (Loop value) | `range(24)` |

#### convert

| Binding | How it gets its value |
| --- | --- |
| [directory](server/import/convert-monitoring-csv.py#L209) (Parameter) | Directory to inspect, convert or import. |
| [day](server/import/convert-monitoring-csv.py#L209) (Parameter) | Input supplied by the caller. |
| [experiment](server/import/convert-monitoring-csv.py#L209) (Parameter) | Experiment configuration or report metadata. |
| [experiment](server/import/convert-monitoring-csv.py#L210) (Assignment) | Experiment configuration or report metadata. `apply_workbook_configuration(directory, experiment)` |
| [name](server/import/convert-monitoring-csv.py#L211) (Assignment) | Name used for the current lookup or label. `experiment["name"]` |
| [models](server/import/convert-monitoring-csv.py#L212) (Assignment) | `model["name"] for model in experiment["models"]]` |
| [model](server/import/convert-monitoring-csv.py#L212) (Loop value) | Model name or model row. `experiment["models"]]` |
| [pairs](server/import/convert-monitoring-csv.py#L213) (Assignment) | `(key, model) for key in experiment["eventKeys"] for model in models]` |
| [key](server/import/convert-monitoring-csv.py#L213) (Loop value) | `experiment["eventKeys"] for model in models]` |
| [model](server/import/convert-monitoring-csv.py#L213) (Loop value) | Model name or model row. `models]` |
| [summary](server/import/convert-monitoring-csv.py#L214) (Assignment) | Dashboard KPI values or an import summary in this scope. `exactly_one(matching_rows(directory, "Summary",` |
| [exposed_users](server/import/convert-monitoring-csv.py#L216) (Assignment) | `whole_number(summary["Exposed User"])` |
| [daily](server/import/convert-monitoring-csv.py#L217) (Assignment) | `exactly_one(matching_rows(directory, "Daily Exposure Share",` |
| [overview](server/import/convert-monitoring-csv.py#L224) (Assignment) | `list(matching_rows(directory, "Modal Overview",` |
| [comparison](server/import/convert-monitoring-csv.py#L226) (Assignment) | `list(matching_rows(directory, "User Engagement & Media Impact",` |
| [model_totals](server/import/convert-monitoring-csv.py#L228) (Assignment) | `[]` |
| [model](server/import/convert-monitoring-csv.py#L229) (Loop value) | Model name or model row. `models:` |
| [row](server/import/convert-monitoring-csv.py#L230) (Assignment) | Current record being validated or rendered. `exactly_one((item for item in overview if item["Model"] == model), model)` |
| [item](server/import/convert-monitoring-csv.py#L230) (Loop value) | `overview if item["Model"] == model), model)` |
| [users](server/import/convert-monitoring-csv.py#L231) (Assignment) | `whole_number(row["Exposed User"])` |
| [placements](server/import/convert-monitoring-csv.py#L236) (Assignment) | Placement rows for the current model or period. `[]` |
| [key](server/import/convert-monitoring-csv.py#L237) (Loop value) | `pairs:` |
| [model](server/import/convert-monitoring-csv.py#L237) (Loop value) | Model name or model row. `pairs:` |
| [row](server/import/convert-monitoring-csv.py#L238) (Assignment) | Current record being validated or rendered. `exactly_one((item for item in comparison if` |
| [item](server/import/convert-monitoring-csv.py#L238) (Loop value) | `comparison if` |
| [model](server/import/convert-monitoring-csv.py#L242) (Loop value) | Model name or model row. `model_totals:` |
| [metric](server/import/convert-monitoring-csv.py#L243) (Loop value) | `"impressions", "clicks"):` |
| [row](server/import/convert-monitoring-csv.py#L244) (Loop value) | Current record being validated or rendered. `placements if row["model"] == model["name"]):` |
| [summary_key](server/import/convert-monitoring-csv.py#L246) (Loop value) | `("Total Impressions", "impressions"), ("Total Clicks", "clicks")):` |
| [metric](server/import/convert-monitoring-csv.py#L246) (Loop value) | `("Total Impressions", "impressions"), ("Total Clicks", "clicks")):` |
| [row](server/import/convert-monitoring-csv.py#L247) (Loop value) | Current record being validated or rendered. `comparison):` |
| [hourly](server/import/convert-monitoring-csv.py#L249) (Assignment) | `hourly_counts(directory, name, day, model_totals, placements)` |
| [day_string](server/import/convert-monitoring-csv.py#L251) (Assignment) | `day.isoformat()` |
| [model](server/import/convert-monitoring-csv.py#L260) (Loop value) | Model name or model row. `model_totals])],` |

#### main

| Binding | How it gets its value |
| --- | --- |
| [experiment](server/import/convert-monitoring-csv.py#L397) (Assignment) | Experiment configuration or report metadata. `None` |
| [summary](server/import/convert-monitoring-csv.py#L399) (Assignment) | Dashboard KPI values or an import summary in this scope. `dict(converted=0, skipped=0, failed=0)` |
| [folders](server/import/convert-monitoring-csv.py#L400) (Assignment) | `path for path in DATA.iterdir() if path.is_dir() and DATE_FOLDER.fullmatch(path.name))` |
| [path](server/import/convert-monitoring-csv.py#L400) (Loop value) | `DATA.iterdir() if path.is_dir() and DATE_FOLDER.fullmatch(path.name))` |
| [source](server/import/convert-monitoring-csv.py#L401) (Loop value) | `sorted(folders):` |
| [day](server/import/convert-monitoring-csv.py#L403) (Assignment) | `datetime.strptime(source.name, "%d-%m-%Y").date()` |
| [output](server/import/convert-monitoring-csv.py#L404) (Assignment) | `INBOX / ("monitoring-{}.json".format(day.isoformat()))` |
| [experiment](server/import/convert-monitoring-csv.py#L410) (Assignment) | Experiment configuration or report metadata. `load_experiment(os.environ.get("MONITORING_EXPERIMENT_NAME", "Rekomendasi"))` |
| [report](server/import/convert-monitoring-csv.py#L411) (Assignment) | Published aggregate data or the browser view model. `convert(source, day, experiment)` |
| [payload](server/import/convert-monitoring-csv.py#L412) (Assignment) | `json.dumps(report, ensure_ascii=False, indent=2) + "\n"` |
| [stream](server/import/convert-monitoring-csv.py#L413) (Context value) | `output.open("x", encoding="utf-8") as stream:` |
| [error](server/import/convert-monitoring-csv.py#L420) (Caught error) | Error caught by the surrounding handler. |

### [server/import/import-monitoring-batch.js](server/import/import-monitoring-batch.js)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [readdirSync](server/import/import-monitoring-batch.js#L3) (const) | Imported dependency or value from this module. `require('node:fs')` |
| [join](server/import/import-monitoring-batch.js#L4) (const) | Imported dependency or value from this module. `require('node:path')` |
| [importReport](server/import/import-monitoring-batch.js#L5) (const) | Imported dependency or value from this module. `require('./import-monitoring-report')` |
| [importSettings](server/import/import-monitoring-batch.js#L5) (const) | Imported dependency or value from this module. `require('./import-monitoring-report')` |
| [readReportFile](server/import/import-monitoring-batch.js#L5) (const) | Imported dependency or value from this module. `require('./import-monitoring-report')` |
| [INBOX](server/import/import-monitoring-batch.js#L7) (const) | `join(__dirname, 'inbox')` |
| [FILENAME](server/import/import-monitoring-batch.js#L8) (const) | `/^monitoring-(\d{4}-\d{2}-\d{2})\.json$/` |
| [USAGE](server/import/import-monitoring-batch.js#L9) (const) | `'Usage: npm run import:monitoring:batch -- [--apply]'` |

#### importBatch

| Binding | How it gets its value |
| --- | --- |
| [directory](server/import/import-monitoring-batch.js#L11) (Parameter) | Directory to inspect, convert or import. `{ directory = INBOX, env, apply = false, request, log = console.log }` |
| [env](server/import/import-monitoring-batch.js#L11) (Parameter) | Environment settings passed to the operation. `{ directory = INBOX, env, apply = false, request, log = console.log }` |
| [apply](server/import/import-monitoring-batch.js#L11) (Parameter) | Input supplied by the caller. `{ directory = INBOX, env, apply = false, request, log = console.log }` |
| [request](server/import/import-monitoring-batch.js#L11) (Parameter) | Request implementation or current refresh counter in this scope. `{ directory = INBOX, env, apply = false, request, log = console.log }` |
| [log](server/import/import-monitoring-batch.js#L11) (Parameter) | Input supplied by the caller. `{ directory = INBOX, env, apply = false, request, log = console.log }` |
| [files](server/import/import-monitoring-batch.js#L12) (const) | Items that match the shown filter. `readdirSync(directory, { withFileTypes: true }) .filter(entry => entry.isFile() && /\.json$/i.test(entry.name)) .ma…` |
| [summary](server/import/import-monitoring-batch.js#L16) (const) | Dashboard KPI values or an import summary in this scope. `{ created: 0, skipped: 0, failed: 0, ready: 0 }` |
| [file](server/import/import-monitoring-batch.js#L18) (const) | Value assigned later by the surrounding control flow. |
| [match](server/import/import-monitoring-batch.js#L20) (const) | `FILENAME.exec(file)` |
| [date](server/import/import-monitoring-batch.js#L23) (const) | Calendar date for the current row or report. `match` |
| [report](server/import/import-monitoring-batch.js#L24) (const) | Published aggregate data or the browser view model. `readReportFile(join(directory, file))` |
| [period](server/import/import-monitoring-batch.js#L25) (const) | Inclusive report date bounds. `report?.counts?.period` |
| [result](server/import/import-monitoring-batch.js#L31) (const) | `await importReport(report, { env, apply, request })` |
| [error](server/import/import-monitoring-batch.js#L36) (Caught error) | Error caught by the surrounding handler. |

#### Callback at line 13 in importBatch

| Binding | How it gets its value |
| --- | --- |
| [entry](server/import/import-monitoring-batch.js#L13) (Parameter) | Input supplied by the caller. `entry` |

#### Callback at line 14 in importBatch

| Binding | How it gets its value |
| --- | --- |
| [entry](server/import/import-monitoring-batch.js#L14) (Parameter) | Input supplied by the caller. `entry` |

#### main

| Binding | How it gets its value |
| --- | --- |
| [args](server/import/import-monitoring-batch.js#L46) (Parameter) | Input supplied by the caller. `args` |
| [summary](server/import/import-monitoring-batch.js#L52) (const) | Dashboard KPI values or an import summary in this scope. `await importBatch({ env: importSettings(), apply: args[0] === '--apply' })` |

#### Callback at line 57 in File or module

| Binding | How it gets its value |
| --- | --- |
| [error](server/import/import-monitoring-batch.js#L57) (Parameter) | Error caught by the surrounding handler. `error` |

### [server/import/import-monitoring-report.js](server/import/import-monitoring-report.js)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [createHash](server/import/import-monitoring-report.js#L3) (const) | Imported dependency or value from this module. `require('node:crypto')` |
| [readFileSync](server/import/import-monitoring-report.js#L4) (const) | Imported dependency or value from this module. `require('node:fs')` |
| [statSync](server/import/import-monitoring-report.js#L4) (const) | Imported dependency or value from this module. `require('node:fs')` |
| [resolve](server/import/import-monitoring-report.js#L5) (const) | Imported dependency or value from this module. `require('node:path')` |
| [parseEnv](server/import/import-monitoring-report.js#L6) (const) | Imported dependency or value from this module. `require('node:util')` |
| [validateReport](server/import/import-monitoring-report.js#L7) (const) | Imported dependency or value from this module. `require('./validate-monitoring-report')` |
| [USAGE](server/import/import-monitoring-report.js#L9) (const) | `'Usage: npm run import:monitoring -- /path/to/report.json [--apply]'` |
| [DASHBOARD_ENV](server/import/import-monitoring-report.js#L10) (const) | `resolve(__dirname, '../../.env.import')` |
| [MAX_REPORT_BYTES](server/import/import-monitoring-report.js#L11) (const) | `1024 * 1024` |

#### importSettings

| Binding | How it gets its value |
| --- | --- |
| [local](server/import/import-monitoring-report.js#L14) (let) | `{}` |
| [error](server/import/import-monitoring-report.js#L17) (Caught error) | Error caught by the surrounding handler. |

#### targetUrl

| Binding | How it gets its value |
| --- | --- |
| [value](server/import/import-monitoring-report.js#L23) (Parameter) | Value being validated, displayed, or transformed. `value` |
| [label](server/import/import-monitoring-report.js#L23) (Parameter) | Input supplied by the caller. `label` |
| [url](server/import/import-monitoring-report.js#L24) (let) | Value assigned later by the surrounding control flow. |

#### importReport

| Binding | How it gets its value |
| --- | --- |
| [input](server/import/import-monitoring-report.js#L37) (Parameter) | Input supplied by the caller. `input` |
| [env](server/import/import-monitoring-report.js#L37) (Parameter) | Environment settings passed to the operation. `{ env, apply = false, request = fetch }` |
| [apply](server/import/import-monitoring-report.js#L37) (Parameter) | Input supplied by the caller. `{ env, apply = false, request = fetch }` |
| [request](server/import/import-monitoring-report.js#L37) (Parameter) | Request implementation or current refresh counter in this scope. `{ env, apply = false, request = fetch }` |
| [report](server/import/import-monitoring-report.js#L38) (const) | Published aggregate data or the browser view model. `validateReport(input)` |
| [write](server/import/import-monitoring-report.js#L39) (const) | `targetUrl(env.MONITORING_IMPORT_INDEX_URL, 'MONITORING_IMPORT_INDEX_URL')` |
| [read](server/import/import-monitoring-report.js#L40) (const) | `env.MONITORING_IMPORT_SEARCH_TARGET_URL ? targetUrl(env.MONITORING_IMPORT_SEARCH_TARGET_URL, 'MONITORING_IMPORT_SEA…` |
| [headers](server/import/import-monitoring-report.js#L46) (const) | `{ 'Content-Type': 'application/json' }` |
| [send](server/import/import-monitoring-report.js#L51) (const) | Send one import API request with the scoped write credentials, timeout and JSON body. `(url, method, body) => request(url, { method, headers, body: JSON.stringify(body), redirect: 'error', signal: Abort…` |
| [experimentName](server/import/import-monitoring-report.js#L55) (const) | `report` |
| [configVersion](server/import/import-monitoring-report.js#L55) (const) | `report` |
| [scope](server/import/import-monitoring-report.js#L55) (const) | Analytics reporting scope. `report` |
| [startDate](server/import/import-monitoring-report.js#L55) (const) | `report` |
| [endDate](server/import/import-monitoring-report.js#L55) (const) | `report` |
| [key](server/import/import-monitoring-report.js#L56) (const) | `[experimentName, configVersion, scope, startDate, endDate]` |
| [id](server/import/import-monitoring-report.js#L57) (const) | Stable identifier or DOM element identifier in this scope. `createHash('sha256').update(JSON.stringify(key)).digest('hex')` |
| [filter](server/import/import-monitoring-report.js#L58) (const) | Items transformed by the shown mapping. `Object.entries({ 'experimentName.keyword': experimentName, configVersion, scope, startDate, endDate }) .map(([field…` |
| [hits](server/import/import-monitoring-report.js#L61) (const) | `new Map()` |
| [target](server/import/import-monitoring-report.js#L62) (const) | Value assigned later by the surrounding control flow. |
| [response](server/import/import-monitoring-report.js#L63) (const) | HTTP response returned by the server. `await send(&#96;${target}/_search&#96;, 'POST', { size: 2, _source: false, track_total_hits: false, query: { bool: …` |
| [result](server/import/import-monitoring-report.js#L67) (const) | `await response.json()` |
| [hit](server/import/import-monitoring-report.js#L71) (const) | Value assigned later by the surrounding control flow. |
| [created](server/import/import-monitoring-report.js#L77) (const) | `await send(&#96;${write}/_create/${id}&#96;, 'PUT', report)` |

#### send

| Binding | How it gets its value |
| --- | --- |
| [url](server/import/import-monitoring-report.js#L51) (Parameter) | Input supplied by the caller. `url` |
| [method](server/import/import-monitoring-report.js#L51) (Parameter) | Input supplied by the caller. `method` |
| [body](server/import/import-monitoring-report.js#L51) (Parameter) | Input supplied by the caller. `body` |

#### Callback at line 59 in importReport

| Binding | How it gets its value |
| --- | --- |
| [field](server/import/import-monitoring-report.js#L59) (Parameter) | Input supplied by the caller. `[field, value]` |
| [value](server/import/import-monitoring-report.js#L59) (Parameter) | Value being validated, displayed, or transformed. `[field, value]` |

#### readReportFile

| Binding | How it gets its value |
| --- | --- |
| [file](server/import/import-monitoring-report.js#L83) (Parameter) | Input supplied by the caller. `file` |
| [stat](server/import/import-monitoring-report.js#L84) (const) | `statSync(file)` |
| [error](server/import/import-monitoring-report.js#L88) (Caught error) | Error caught by the surrounding handler. |

#### main

| Binding | How it gets its value |
| --- | --- |
| [args](server/import/import-monitoring-report.js#L94) (Parameter) | Input supplied by the caller. `args` |
| [file](server/import/import-monitoring-report.js#L99) (const) | `args` |
| [option](server/import/import-monitoring-report.js#L99) (const) | `args` |
| [report](server/import/import-monitoring-report.js#L103) (const) | Published aggregate data or the browser view model. `readReportFile(file)` |
| [result](server/import/import-monitoring-report.js#L104) (const) | `await importReport(report, { env: importSettings(), apply: option === '--apply' })` |

#### Callback at line 109 in File or module

| Binding | How it gets its value |
| --- | --- |
| [error](server/import/import-monitoring-report.js#L109) (Parameter) | Error caught by the surrounding handler. `error` |

### [server/import/validate-monitoring-report.js](server/import/validate-monitoring-report.js)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [isDeepStrictEqual](server/import/validate-monitoring-report.js#L3) (const) | Imported dependency or value from this module. `require('node:util')` |
| [normalizeCounts](server/import/validate-monitoring-report.js#L4) (const) | Imported dependency or value from this module. `require('../monitoring-elasticsearch')` |
| [periodLength](server/import/validate-monitoring-report.js#L4) (const) | Imported dependency or value from this module. `require('../monitoring-elasticsearch')` |
| [schemaVersion](server/import/validate-monitoring-report.js#L4) (const) | Monitoring report schema revision. `require('../monitoring-elasticsearch')` |
| [reportScope](server/import/validate-monitoring-report.js#L4) (const) | Imported dependency or value from this module. `require('../monitoring-elasticsearch')` |
| [normalizeExperiment](server/import/validate-monitoring-report.js#L5) (const) | Imported dependency or value from this module. `require('../monitoring-cdn')` |
| [reportFields](server/import/validate-monitoring-report.js#L6) (const) | `new Set([ 'schemaVersion', 'experimentName', 'configVersion', 'scope', 'startDate', 'endDate', 'sourceChecksum', 'e…` |

#### validateReport

| Binding | How it gets its value |
| --- | --- |
| [report](server/import/validate-monitoring-report.js#L11) (Parameter) | Published aggregate data or the browser view model. `report` |
| [experimentName](server/import/validate-monitoring-report.js#L16) (const) | `report` |
| [configVersion](server/import/validate-monitoring-report.js#L16) (const) | `report` |
| [scope](server/import/validate-monitoring-report.js#L16) (const) | Analytics reporting scope. `report` |
| [startDate](server/import/validate-monitoring-report.js#L16) (const) | `report` |
| [endDate](server/import/validate-monitoring-report.js#L16) (const) | `report` |
| [experiment](server/import/validate-monitoring-report.js#L16) (const) | Experiment configuration or report metadata. `report` |
| [counts](server/import/validate-monitoring-report.js#L16) (const) | Count object or count formatter in this scope. `report` |
| [sourceChecksum](server/import/validate-monitoring-report.js#L16) (const) | `report` |
| [metadata](server/import/validate-monitoring-report.js#L17) (const) | `normalizeExperiment(experiment)` |
| [normalized](server/import/validate-monitoring-report.js#L32) (const) | `normalizeCounts(counts, { startDate, endDate, days: 1 }, metadata)` |
| [canonicalInput](server/import/validate-monitoring-report.js#L35) (const) | Items transformed by the shown mapping. `{ ...counts, hourly: counts.hourly.map((hour, i) => ({ ...hour, bucketStart: normalized.hourly[i].bucketStart })) }` |
| [day](server/import/validate-monitoring-report.js#L43) (const) | `counts.daily` |
| [eventTotalsMatch](server/import/validate-monitoring-report.js#L45) (const) | Check that summed impressions and clicks match a reference row. `(row, rows) => ['impressions', 'clicks'].every(key => rows.reduce((total, value) => total + value[key], 0) === row[…` |
| [modelOnlyHours](server/import/validate-monitoring-report.js#L47) (const) | `counts.hourly[0]?.placements.every(row => row.eventKey === undefined)` |
| [row](server/import/validate-monitoring-report.js#L48) (const) | Current record being validated or rendered. |
| [samePlacement](server/import/validate-monitoring-report.js#L49) (const) | Identify rows with the same event key and model. `({ eventKey, model }) => eventKey === row.eventKey && model === row.model` |
| [dailyRow](server/import/validate-monitoring-report.js#L50) (const) | First matching item from the indicated collection. `day.placements.find(samePlacement)` |
| [hourlyRows](server/import/validate-monitoring-report.js#L51) (const) | Items that match the shown filter. `counts.hourly.flatMap(hour => hour.placements.filter(samePlacement))` |
| [row](server/import/validate-monitoring-report.js#L56) (const) | Current record being validated or rendered. |
| [placements](server/import/validate-monitoring-report.js#L57) (const) | Placement rows for the current model or period. `counts.placements.filter(placement => placement.model === row.name)` |

#### Callback at line 13 in validateReport

| Binding | How it gets its value |
| --- | --- |
| [key](server/import/validate-monitoring-report.js#L13) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 37 in validateReport

| Binding | How it gets its value |
| --- | --- |
| [hour](server/import/validate-monitoring-report.js#L37) (Parameter) | Input supplied by the caller. `hour` |
| [i](server/import/validate-monitoring-report.js#L37) (Parameter) | Input supplied by the caller. `i` |

#### eventTotalsMatch

| Binding | How it gets its value |
| --- | --- |
| [row](server/import/validate-monitoring-report.js#L45) (Parameter) | Current record being validated or rendered. `row` |
| [rows](server/import/validate-monitoring-report.js#L45) (Parameter) | Input supplied by the caller. `rows` |

#### Callback at line 45 in eventTotalsMatch

| Binding | How it gets its value |
| --- | --- |
| [key](server/import/validate-monitoring-report.js#L45) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 46 in Callback at line 45 in eventTotalsMatch

| Binding | How it gets its value |
| --- | --- |
| [total](server/import/validate-monitoring-report.js#L46) (Parameter) | Input supplied by the caller. `total` |
| [value](server/import/validate-monitoring-report.js#L46) (Parameter) | Value being validated, displayed, or transformed. `value` |

#### Callback at line 47 in validateReport

| Binding | How it gets its value |
| --- | --- |
| [row](server/import/validate-monitoring-report.js#L47) (Parameter) | Current record being validated or rendered. `row` |

#### samePlacement

| Binding | How it gets its value |
| --- | --- |
| [eventKey](server/import/validate-monitoring-report.js#L49) (Parameter) | Placement key. `{ eventKey, model }` |
| [model](server/import/validate-monitoring-report.js#L49) (Parameter) | Model name or model row. `{ eventKey, model }` |

#### Callback at line 51 in validateReport

| Binding | How it gets its value |
| --- | --- |
| [hour](server/import/validate-monitoring-report.js#L51) (Parameter) | Input supplied by the caller. `hour` |

#### Callback at line 57 in validateReport

| Binding | How it gets its value |
| --- | --- |
| [placement](server/import/validate-monitoring-report.js#L57) (Parameter) | Input supplied by the caller. `placement` |

#### Callback at line 58 in validateReport

| Binding | How it gets its value |
| --- | --- |
| [model](server/import/validate-monitoring-report.js#L58) (Parameter) | Model name or model row. `model` |

#### Callback at line 60 in validateReport

| Binding | How it gets its value |
| --- | --- |
| [hour](server/import/validate-monitoring-report.js#L60) (Parameter) | Input supplied by the caller. `hour` |

#### Callback at line 61 in Callback at line 60 in validateReport

| Binding | How it gets its value |
| --- | --- |
| [value](server/import/validate-monitoring-report.js#L61) (Parameter) | Value being validated, displayed, or transformed. `value` |

### [server/monitoring-cdn.js](server/monitoring-cdn.js)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [MANIFEST_URL](server/monitoring-cdn.js#L3) (const) | `'https://cdn.detik.net.id/analytic-model/config/production/index.json'` |
| [metadataText](server/monitoring-cdn.js#L4) (const) | Check whether a metadata value is nonblank text. `value => typeof value === 'string' && value.trim().length > 0` |

#### metadataText

| Binding | How it gets its value |
| --- | --- |
| [value](server/monitoring-cdn.js#L4) (Parameter) | Value being validated, displayed, or transformed. `value` |

#### normalizeExperiment

| Binding | How it gets its value |
| --- | --- |
| [experiment](server/monitoring-cdn.js#L6) (Parameter) | Experiment configuration or report metadata. `experiment` |
| [id](server/monitoring-cdn.js#L7) (const) | Stable identifier or DOM element identifier in this scope. `experiment ?? {}` |
| [name](server/monitoring-cdn.js#L7) (const) | Name used for the current lookup or label. `experiment ?? {}` |
| [version](server/monitoring-cdn.js#L7) (const) | `experiment ?? {}` |
| [status](server/monitoring-cdn.js#L7) (const) | `experiment ?? {}` |
| [target](server/monitoring-cdn.js#L7) (const) | `experiment ?? {}` |
| [models](server/monitoring-cdn.js#L7) (const) | `experiment ?? {}` |
| [eventKeys](server/monitoring-cdn.js#L7) (const) | `experiment ?? {}` |
| [baseline](server/monitoring-cdn.js#L7) (const) | Comparison model metadata or its rate. `experiment ?? {}` |
| [targetKeys](server/monitoring-cdn.js#L8) (const) | `['project', 'environment', 'platform', 'feature']` |

#### Callback at line 10 in normalizeExperiment

| Binding | How it gets its value |
| --- | --- |
| [key](server/monitoring-cdn.js#L10) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 12 in normalizeExperiment

| Binding | How it gets its value |
| --- | --- |
| [row](server/monitoring-cdn.js#L12) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 13 in normalizeExperiment

| Binding | How it gets its value |
| --- | --- |
| [row](server/monitoring-cdn.js#L13) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 14 in normalizeExperiment

| Binding | How it gets its value |
| --- | --- |
| [total](server/monitoring-cdn.js#L14) (Parameter) | Input supplied by the caller. `total` |
| [row](server/monitoring-cdn.js#L14) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 17 in normalizeExperiment

| Binding | How it gets its value |
| --- | --- |
| [row](server/monitoring-cdn.js#L17) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 22 in normalizeExperiment

| Binding | How it gets its value |
| --- | --- |
| [key](server/monitoring-cdn.js#L22) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 23 in normalizeExperiment

| Binding | How it gets its value |
| --- | --- |
| [name](server/monitoring-cdn.js#L23) (Parameter) | Name used for the current lookup or label. `{ name, weight }` |
| [weight](server/monitoring-cdn.js#L23) (Parameter) | Input supplied by the caller. `{ name, weight }` |

#### getJson

| Binding | How it gets its value |
| --- | --- |
| [url](server/monitoring-cdn.js#L30) (Parameter) | Input supplied by the caller. `url` |
| [response](server/monitoring-cdn.js#L31) (const) | HTTP response returned by the server. `await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' })` |

#### fetchCdnExperiments

| Binding | How it gets its value |
| --- | --- |
| [index](server/monitoring-cdn.js#L35) (const) | `await getJson(MANIFEST_URL)` |
| [base](server/monitoring-cdn.js#L39) (const) | `new URL('.', MANIFEST_URL)` |
| [active](server/monitoring-cdn.js#L40) (const) | Items that match the shown filter. `index.experiments.filter(entry => entry.status === 'active')` |

#### Callback at line 40 in fetchCdnExperiments

| Binding | How it gets its value |
| --- | --- |
| [entry](server/monitoring-cdn.js#L40) (Parameter) | Input supplied by the caller. `entry` |

#### Callback at line 41 in fetchCdnExperiments

| Binding | How it gets its value |
| --- | --- |
| [entry](server/monitoring-cdn.js#L41) (Parameter) | Input supplied by the caller. `entry` |
| [url](server/monitoring-cdn.js#L42) (const) | `new URL(entry.config_url, base)` |
| [config](server/monitoring-cdn.js#L47) (const) | `await getJson(url)` |
| [eventKeys](server/monitoring-cdn.js#L52) (const) | Items that match the shown filter. `Object.keys(config.events).filter(key => config.events[key].type === 'experiment')` |

#### Callback at line 52 in Callback at line 41 in fetchCdnExperiments

| Binding | How it gets its value |
| --- | --- |
| [key](server/monitoring-cdn.js#L52) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 56 in Callback at line 41 in fetchCdnExperiments

| Binding | How it gets its value |
| --- | --- |
| [name](server/monitoring-cdn.js#L56) (Parameter) | Name used for the current lookup or label. `{ name, percentage }` |
| [percentage](server/monitoring-cdn.js#L56) (Parameter) | Input supplied by the caller. `{ name, percentage }` |

### [server/monitoring-elasticsearch.js](server/monitoring-elasticsearch.js)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [isDeepStrictEqual](server/monitoring-elasticsearch.js#L3) (const) | Imported dependency or value from this module. `require('node:util')` |
| [fetchCdnExperiments](server/monitoring-elasticsearch.js#L4) (const) | Imported dependency or value from this module. `require('./monitoring-cdn')` |
| [normalizeExperiment](server/monitoring-elasticsearch.js#L4) (const) | Imported dependency or value from this module. `require('./monitoring-cdn')` |
| [metadataText](server/monitoring-elasticsearch.js#L4) (const) | Imported dependency or value from this module. `require('./monitoring-cdn')` |
| [DAY_MS](server/monitoring-elasticsearch.js#L6) (const) | `86400000` |
| [MAX_DAYS](server/monitoring-elasticsearch.js#L7) (const) | `31` |
| [MAX_WINDOWS](server/monitoring-elasticsearch.js#L8) (const) | `MAX_DAYS * (MAX_DAYS + 1) / 2` |
| [schemaVersion](server/monitoring-elasticsearch.js#L9) (const) | Monitoring report schema revision. `1` |
| [scope](server/monitoring-elasticsearch.js#L10) (const) | Analytics reporting scope. `'experiment_placements'` |

#### periodLength

| Binding | How it gets its value |
| --- | --- |
| [start](server/monitoring-elasticsearch.js#L12) (Parameter) | Input supplied by the caller. `start` |
| [end](server/monitoring-elasticsearch.js#L12) (Parameter) | Input supplied by the caller. `end` |
| [startMs](server/monitoring-elasticsearch.js#L14) (const) | `Date.parse(start)` |
| [endMs](server/monitoring-elasticsearch.js#L15) (const) | `Date.parse(end)` |
| [days](server/monitoring-elasticsearch.js#L19) (const) | `(endMs - startMs) / DAY_MS + 1` |

#### Callback at line 13 in periodLength

| Binding | How it gets its value |
| --- | --- |
| [value](server/monitoring-elasticsearch.js#L13) (Parameter) | Value being validated, displayed, or transformed. `value` |

#### normalizeCounts

| Binding | How it gets its value |
| --- | --- |
| [counts](server/monitoring-elasticsearch.js#L23) (Parameter) | Count object or count formatter in this scope. `counts` |
| [entry](server/monitoring-elasticsearch.js#L23) (Parameter) | Input supplied by the caller. `entry` |
| [experiment](server/monitoring-elasticsearch.js#L23) (Parameter) | Experiment configuration or report metadata. `experiment` |
| [modelNames](server/monitoring-elasticsearch.js#L24) (const) | Items transformed by the shown mapping. `new Set(experiment.models.map(model => model.name))` |
| [modelOnlyHours](server/monitoring-elasticsearch.js#L50) (const) | `Array.isArray(counts?.hourly) && counts.hourly.length > 0 && Array.isArray(counts.hourly[0]?.placements) && counts.…` |
| [midnight](server/monitoring-elasticsearch.js#L69) (const) | `Date.parse(&#96;${entry.startDate}T00:00:00+07:00&#96;)` |

#### Callback at line 24 in normalizeCounts

| Binding | How it gets its value |
| --- | --- |
| [model](server/monitoring-elasticsearch.js#L24) (Parameter) | Model name or model row. `model` |

#### number

| Binding | How it gets its value |
| --- | --- |
| [value](server/monitoring-elasticsearch.js#L25) (Parameter) | Value being validated, displayed, or transformed. `value` |

#### models

| Binding | How it gets its value |
| --- | --- |
| [rows](server/monitoring-elasticsearch.js#L29) (Parameter) | Input supplied by the caller. `rows` |
| [withEvents](server/monitoring-elasticsearch.js#L29) (Parameter) | Input supplied by the caller. `withEvents` |

#### Callback at line 31 in models

| Binding | How it gets its value |
| --- | --- |
| [row](server/monitoring-elasticsearch.js#L31) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 32 in models

| Binding | How it gets its value |
| --- | --- |
| [name](server/monitoring-elasticsearch.js#L32) (Parameter) | Name used for the current lookup or label. `{ name, exposedUsers, impressions, clicks }` |
| [exposedUsers](server/monitoring-elasticsearch.js#L32) (Parameter) | Input supplied by the caller. `{ name, exposedUsers, impressions, clicks }` |
| [impressions](server/monitoring-elasticsearch.js#L32) (Parameter) | Input supplied by the caller. `{ name, exposedUsers, impressions, clicks }` |
| [clicks](server/monitoring-elasticsearch.js#L32) (Parameter) | Input supplied by the caller. `{ name, exposedUsers, impressions, clicks }` |
| [row](server/monitoring-elasticsearch.js#L34) (const) | Current record being validated or rendered. `{ name, exposedUsers: number(exposedUsers) }` |

#### placements

| Binding | How it gets its value |
| --- | --- |
| [rows](server/monitoring-elasticsearch.js#L38) (Parameter) | Input supplied by the caller. `rows` |
| [withAudience](server/monitoring-elasticsearch.js#L38) (Parameter) | Input supplied by the caller. `withAudience` |
| [expected](server/monitoring-elasticsearch.js#L39) (const) | `experiment.eventKeys.length * modelNames.size` |

#### Callback at line 41 in placements

| Binding | How it gets its value |
| --- | --- |
| [row](server/monitoring-elasticsearch.js#L41) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 44 in placements

| Binding | How it gets its value |
| --- | --- |
| [eventKey](server/monitoring-elasticsearch.js#L44) (Parameter) | Placement key. `{ eventKey, model, impressions, clicks, exposedUsers }` |
| [model](server/monitoring-elasticsearch.js#L44) (Parameter) | Model name or model row. `{ eventKey, model, impressions, clicks, exposedUsers }` |
| [impressions](server/monitoring-elasticsearch.js#L44) (Parameter) | Input supplied by the caller. `{ eventKey, model, impressions, clicks, exposedUsers }` |
| [clicks](server/monitoring-elasticsearch.js#L44) (Parameter) | Input supplied by the caller. `{ eventKey, model, impressions, clicks, exposedUsers }` |
| [exposedUsers](server/monitoring-elasticsearch.js#L44) (Parameter) | Input supplied by the caller. `{ eventKey, model, impressions, clicks, exposedUsers }` |
| [row](server/monitoring-elasticsearch.js#L46) (const) | Current record being validated or rendered. `{ eventKey, model, impressions: number(impressions), clicks: number(clicks) }` |

#### Callback at line 52 in normalizeCounts

| Binding | How it gets its value |
| --- | --- |
| [row](server/monitoring-elasticsearch.js#L52) (Parameter) | Current record being validated or rendered. `row` |

#### hourlyRows

| Binding | How it gets its value |
| --- | --- |
| [rows](server/monitoring-elasticsearch.js#L53) (Parameter) | Input supplied by the caller. `rows` |

#### Callback at line 56 in hourlyRows

| Binding | How it gets its value |
| --- | --- |
| [row](server/monitoring-elasticsearch.js#L56) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 59 in hourlyRows

| Binding | How it gets its value |
| --- | --- |
| [eventKey](server/monitoring-elasticsearch.js#L59) (Parameter) | Placement key. `{ eventKey, model, impressions, clicks }` |
| [model](server/monitoring-elasticsearch.js#L59) (Parameter) | Model name or model row. `{ eventKey, model, impressions, clicks }` |
| [impressions](server/monitoring-elasticsearch.js#L59) (Parameter) | Input supplied by the caller. `{ eventKey, model, impressions, clicks }` |
| [clicks](server/monitoring-elasticsearch.js#L59) (Parameter) | Input supplied by the caller. `{ eventKey, model, impressions, clicks }` |

#### Callback at line 75 in normalizeCounts

| Binding | How it gets its value |
| --- | --- |
| [date](server/monitoring-elasticsearch.js#L75) (Parameter) | Calendar date for the current row or report. `{ date, exposedUsers, models: modelRows, placements: placementRows }` |
| [exposedUsers](server/monitoring-elasticsearch.js#L75) (Parameter) | Input supplied by the caller. `{ date, exposedUsers, models: modelRows, placements: placementRows }` |
| [modelRows](server/monitoring-elasticsearch.js#L75) (Parameter) | Input supplied by the caller. `{ date, exposedUsers, models: modelRows, placements: placementRows }` |
| [placementRows](server/monitoring-elasticsearch.js#L75) (Parameter) | Input supplied by the caller. `{ date, exposedUsers, models: modelRows, placements: placementRows }` |
| [index](server/monitoring-elasticsearch.js#L75) (Parameter) | Input supplied by the caller. `index` |
| [expectedDate](server/monitoring-elasticsearch.js#L76) (const) | `new Date(Date.parse(entry.startDate) + index * DAY_MS).toISOString().slice(0, 10)` |

#### Callback at line 80 in normalizeCounts

| Binding | How it gets its value |
| --- | --- |
| [bucketStart](server/monitoring-elasticsearch.js#L80) (Parameter) | Input supplied by the caller. `{ bucketStart, placements: rows }` |
| [rows](server/monitoring-elasticsearch.js#L80) (Parameter) | Input supplied by the caller. `{ bucketStart, placements: rows }` |
| [index](server/monitoring-elasticsearch.js#L80) (Parameter) | Input supplied by the caller. `index` |
| [expectedTime](server/monitoring-elasticsearch.js#L81) (const) | `midnight + index * 3600000` |

#### groupBy

| Binding | How it gets its value |
| --- | --- |
| [rows](server/monitoring-elasticsearch.js#L90) (Parameter) | Input supplied by the caller. `rows` |
| [keyFor](server/monitoring-elasticsearch.js#L90) (Parameter) | Input supplied by the caller. `keyFor` |
| [groups](server/monitoring-elasticsearch.js#L91) (const) | `new Map()` |
| [row](server/monitoring-elasticsearch.js#L92) (const) | Current record being validated or rendered. |
| [key](server/monitoring-elasticsearch.js#L93) (const) | `keyFor(row)` |

#### combineReports

| Binding | How it gets its value |
| --- | --- |
| [reports](server/monitoring-elasticsearch.js#L100) (Parameter) | Input supplied by the caller. `reports` |
| [period](server/monitoring-elasticsearch.js#L100) (Parameter) | Inclusive report date bounds. `period` |
| [reportsByStart](server/monitoring-elasticsearch.js#L103) (const) | `groupBy(reports, report => report.period.startDate)` |
| [start](server/monitoring-elasticsearch.js#L104) (const) | `Date.parse(period.startDate)` |
| [days](server/monitoring-elasticsearch.js#L105) (const) | `periodLength(period.startDate, period.endDate)` |
| [best](server/monitoring-elasticsearch.js#L106) (const) | `Array(days + 1)` |
| [offset](server/monitoring-elasticsearch.js#L108) (let) | `days - 1` |
| [date](server/monitoring-elasticsearch.js#L109) (const) | Calendar date for the current row or report. `new Date(start + offset * DAY_MS).toISOString().slice(0, 10)` |
| [choice](server/monitoring-elasticsearch.js#L110) (let) | `best[offset + 1]` |
| [report](server/monitoring-elasticsearch.js#L111) (const) | Published aggregate data or the browser view model. |
| [next](server/monitoring-elasticsearch.js#L112) (const) | `best[offset + report.daily.length]` |
| [candidate](server/monitoring-elasticsearch.js#L113) (const) | `{ covered: report.daily.length + next.covered, reports: [report, ...next.reports] }` |
| [selected](server/monitoring-elasticsearch.js#L122) (const) | `best[0].reports` |
| [daily](server/monitoring-elasticsearch.js#L125) (const) | `selected.flatMap(report => report.daily)` |
| [sum](server/monitoring-elasticsearch.js#L126) (const) | Add the specified numeric field across a collection of rows. `(rows, key) => rows.reduce((total, row) => total + row[key], 0)` |

#### Callback at line 103 in combineReports

| Binding | How it gets its value |
| --- | --- |
| [report](server/monitoring-elasticsearch.js#L103) (Parameter) | Published aggregate data or the browser view model. `report` |

#### Callback at line 125 in combineReports

| Binding | How it gets its value |
| --- | --- |
| [report](server/monitoring-elasticsearch.js#L125) (Parameter) | Published aggregate data or the browser view model. `report` |

#### sum

| Binding | How it gets its value |
| --- | --- |
| [rows](server/monitoring-elasticsearch.js#L126) (Parameter) | Input supplied by the caller. `rows` |
| [key](server/monitoring-elasticsearch.js#L126) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 126 in sum

| Binding | How it gets its value |
| --- | --- |
| [total](server/monitoring-elasticsearch.js#L126) (Parameter) | Input supplied by the caller. `total` |
| [row](server/monitoring-elasticsearch.js#L126) (Parameter) | Current record being validated or rendered. `row` |

#### rollup

| Binding | How it gets its value |
| --- | --- |
| [rows](server/monitoring-elasticsearch.js#L127) (Parameter) | Input supplied by the caller. `rows` |
| [audienceRows](server/monitoring-elasticsearch.js#L127) (Parameter) | Input supplied by the caller. `audienceRows` |
| [keyFor](server/monitoring-elasticsearch.js#L127) (Parameter) | Input supplied by the caller. `keyFor` |
| [audiences](server/monitoring-elasticsearch.js#L128) (const) | `groupBy(audienceRows, keyFor)` |

#### Callback at line 129 in rollup

| Binding | How it gets its value |
| --- | --- |
| [key](server/monitoring-elasticsearch.js#L129) (Parameter) | Input supplied by the caller. `[key, group]` |
| [group](server/monitoring-elasticsearch.js#L129) (Parameter) | Input supplied by the caller. `[key, group]` |

#### Callback at line 140 in combineReports

| Binding | How it gets its value |
| --- | --- |
| [report](server/monitoring-elasticsearch.js#L140) (Parameter) | Published aggregate data or the browser view model. `report` |
| [day](server/monitoring-elasticsearch.js#L140) (Parameter) | Input supplied by the caller. `day` |
| [row](server/monitoring-elasticsearch.js#L140) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 141 in combineReports

| Binding | How it gets its value |
| --- | --- |
| [report](server/monitoring-elasticsearch.js#L141) (Parameter) | Published aggregate data or the browser view model. `report` |
| [day](server/monitoring-elasticsearch.js#L141) (Parameter) | Input supplied by the caller. `day` |

#### Callback at line 142 in combineReports

| Binding | How it gets its value |
| --- | --- |
| [row](server/monitoring-elasticsearch.js#L142) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 144 in combineReports

| Binding | How it gets its value |
| --- | --- |
| [report](server/monitoring-elasticsearch.js#L144) (Parameter) | Published aggregate data or the browser view model. `report` |

#### registerMonitoringRoutes

| Binding | How it gets its value |
| --- | --- |
| [app](server/monitoring-elasticsearch.js#L148) (Parameter) | Express application used to register routes. `app` |
| [endpoint](server/monitoring-elasticsearch.js#L148) (Parameter) | Elasticsearch search endpoint. `endpoint` |
| [apiKey](server/monitoring-elasticsearch.js#L148) (Parameter) | Server-only Elasticsearch authentication credential. `apiKey` |
| [url](server/monitoring-elasticsearch.js#L149) (const) | `new URL(endpoint)` |
| [reportFilters](server/monitoring-elasticsearch.js#L171) (const) | `[{ term: { scope } }, { term: { schemaVersion } }]` |
| [experimentKey](server/monitoring-elasticsearch.js#L172) (const) | Encode the name and version together for catalog matching. `({ name, version }) => JSON.stringify([name, version])` |

#### search

| Binding | How it gets its value |
| --- | --- |
| [body](server/monitoring-elasticsearch.js#L156) (Parameter) | Input supplied by the caller. `body` |
| [headers](server/monitoring-elasticsearch.js#L157) (const) | `{ 'Content-Type': 'application/json' }` |
| [response](server/monitoring-elasticsearch.js#L159) (const) | HTTP response returned by the server. `await fetch(url, { method: 'POST', headers, body: JSON.stringify({ ...body, timeout: '5s', track_total_hits: false …` |
| [result](server/monitoring-elasticsearch.js#L164) (const) | `await response.json()` |

#### experimentKey

| Binding | How it gets its value |
| --- | --- |
| [name](server/monitoring-elasticsearch.js#L172) (Parameter) | Name used for the current lookup or label. `{ name, version }` |
| [version](server/monitoring-elasticsearch.js#L172) (Parameter) | Input supplied by the caller. `{ name, version }` |

#### listPublishedExperiments

| Binding | How it gets its value |
| --- | --- |
| [experiments](server/monitoring-elasticsearch.js#L175) (const) | Collection of experiments used by this scope. `[]` |
| [after](server/monitoring-elasticsearch.js#L176) (let) | Value assigned later by the surrounding control flow. |
| [result](server/monitoring-elasticsearch.js#L178) (const) | Result of the indicated request. `await search({ size: 0, query: { bool: { filter: reportFilters } }, aggs: { catalog: { composite: { size: 100, ...(…` |
| [buckets](server/monitoring-elasticsearch.js#L189) (const) | `result.aggregations.catalog` |
| [after_key](server/monitoring-elasticsearch.js#L189) (const) | `result.aggregations.catalog` |
| [key](server/monitoring-elasticsearch.js#L190) (const) | Value assigned later by the surrounding control flow. |
| [latest](server/monitoring-elasticsearch.js#L190) (const) | Value assigned later by the surrounding control flow. |
| [experiment](server/monitoring-elasticsearch.js#L191) (const) | Experiment configuration or report metadata. `normalizeExperiment(latest.hits.hits[0]?._source?.experiment)` |

#### findReports

| Binding | How it gets its value |
| --- | --- |
| [experimentName](server/monitoring-elasticsearch.js#L200) (Parameter) | Input supplied by the caller. `{ experimentName, version, startDate, endDate }` |
| [version](server/monitoring-elasticsearch.js#L200) (Parameter) | Input supplied by the caller. `{ experimentName, version, startDate, endDate }` |
| [startDate](server/monitoring-elasticsearch.js#L200) (Parameter) | Input supplied by the caller. `{ experimentName, version, startDate, endDate }` |
| [endDate](server/monitoring-elasticsearch.js#L200) (Parameter) | Input supplied by the caller. `{ experimentName, version, startDate, endDate }` |
| [result](server/monitoring-elasticsearch.js#L201) (const) | Result of the indicated request. `await search({ size: MAX_WINDOWS + 1, sort: [{ startDate: 'asc' }, { endDate: 'desc' }], query: { bool: { filter: […` |
| [windows](server/monitoring-elasticsearch.js#L213) (const) | `new Set()` |
| [experiment](server/monitoring-elasticsearch.js#L214) (let) | Experiment configuration or report metadata. |
| [reports](server/monitoring-elasticsearch.js#L215) (const) | Items transformed by the shown mapping. `result.hits.hits.map(hit => { const metadata = normalizeExperiment(hit._source?.experiment); if (metadata.name !== …` |

#### Callback at line 215 in findReports

| Binding | How it gets its value |
| --- | --- |
| [hit](server/monitoring-elasticsearch.js#L215) (Parameter) | Input supplied by the caller. `hit` |
| [metadata](server/monitoring-elasticsearch.js#L216) (const) | `normalizeExperiment(hit._source?.experiment)` |
| [counts](server/monitoring-elasticsearch.js#L222) (const) | Count object or count formatter in this scope. `hit._source?.counts` |
| [period](server/monitoring-elasticsearch.js#L223) (const) | Inclusive report date bounds. `counts?.period` |
| [days](server/monitoring-elasticsearch.js#L224) (const) | `periodLength(period?.startDate, period?.endDate)` |
| [key](server/monitoring-elasticsearch.js#L225) (const) | `JSON.stringify(period && [period.startDate, period.endDate])` |

#### localRoute

| Binding | How it gets its value |
| --- | --- |
| [handler](server/monitoring-elasticsearch.js#L235) (Parameter) | Input supplied by the caller. `handler` |

#### Callback at line 236 in localRoute

| Binding | How it gets its value |
| --- | --- |
| [req](server/monitoring-elasticsearch.js#L236) (Parameter) | Input supplied by the caller. `req` |
| [res](server/monitoring-elasticsearch.js#L236) (Parameter) | Input supplied by the caller. `res` |
| [error](server/monitoring-elasticsearch.js#L241) (Caught error) | Error caught by the surrounding handler. |

#### Callback at line 248 in registerMonitoringRoutes

| Binding | How it gets its value |
| --- | --- |
| [_](server/monitoring-elasticsearch.js#L248) (Parameter) | Input supplied by the caller. `_` |
| [res](server/monitoring-elasticsearch.js#L248) (Parameter) | Input supplied by the caller. `res` |
| [cdn](server/monitoring-elasticsearch.js#L249) (const) | `await Promise.all([fetchCdnExperiments(), listPublishedExperiments()])` |
| [published](server/monitoring-elasticsearch.js#L249) (const) | `await Promise.all([fetchCdnExperiments(), listPublishedExperiments()])` |
| [catalog](server/monitoring-elasticsearch.js#L250) (const) | Items transformed by the shown mapping. `new Map(cdn.map(experiment => [experimentKey(experiment), experiment]))` |
| [experiment](server/monitoring-elasticsearch.js#L251) (const) | Experiment configuration or report metadata. |

#### Callback at line 250 in Callback at line 248 in registerMonitoringRoutes

| Binding | How it gets its value |
| --- | --- |
| [experiment](server/monitoring-elasticsearch.js#L250) (Parameter) | Experiment configuration or report metadata. `experiment` |

#### Callback at line 255 in registerMonitoringRoutes

| Binding | How it gets its value |
| --- | --- |
| [req](server/monitoring-elasticsearch.js#L255) (Parameter) | Input supplied by the caller. `req` |
| [res](server/monitoring-elasticsearch.js#L255) (Parameter) | Input supplied by the caller. `res` |
| [experimentName](server/monitoring-elasticsearch.js#L256) (const) | `req.query` |
| [version](server/monitoring-elasticsearch.js#L256) (const) | `req.query` |
| [startDate](server/monitoring-elasticsearch.js#L256) (const) | `req.query` |
| [endDate](server/monitoring-elasticsearch.js#L256) (const) | `req.query` |
| [days](server/monitoring-elasticsearch.js#L257) (const) | `periodLength(startDate, endDate)` |
| [period](server/monitoring-elasticsearch.js#L261) (const) | Inclusive report date bounds. `{ startDate, endDate }` |
| [reports](server/monitoring-elasticsearch.js#L262) (const) | `await findReports({ experimentName, version, ...period })` |
| [experiment](server/monitoring-elasticsearch.js#L262) (const) | Experiment configuration or report metadata. `await findReports({ experimentName, version, ...period })` |
| [counts](server/monitoring-elasticsearch.js#L263) (const) | Count object or count formatter in this scope. `combineReports(reports, period)` |

### [server/monitoring-environment.js](server/monitoring-environment.js)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [readFileSync](server/monitoring-environment.js#L3) (const) | Imported dependency or value from this module. `require('node:fs')` |
| [join](server/monitoring-environment.js#L4) (const) | Imported dependency or value from this module. `require('node:path')` |
| [parseEnv](server/monitoring-environment.js#L5) (const) | Imported dependency or value from this module. `require('node:util')` |
| [profiles](server/monitoring-environment.js#L7) (const) | `new Set(['local', 'development', 'production'])` |

#### monitoringEnvironment

| Binding | How it gets its value |
| --- | --- |
| [profile](server/monitoring-environment.js#L9) (Parameter) | Input supplied by the caller. `profile` |
| [env](server/monitoring-environment.js#L9) (Parameter) | Environment settings passed to the operation. `env = process.env` |
| [legacy](server/monitoring-environment.js#L21) (const) | `profile === 'local' ? readSettings('.env') : {}` |

#### readSettings

| Binding | How it gets its value |
| --- | --- |
| [filename](server/monitoring-environment.js#L12) (Parameter) | Input supplied by the caller. `filename` |
| [error](server/monitoring-environment.js#L15) (Caught error) | Error caught by the surrounding handler. |

### [src/js/legacy-core.js](src/js/legacy-core.js)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [CONFIG_URL](src/js/legacy-core.js#L2) (const) | `"https://cdn.detik.net.id/analytic-model/config/production/index.json"` |
| [experiments](src/js/legacy-core.js#L3) (let) | Collection of experiments used by this scope. `[]` |
| [editingId](src/js/legacy-core.js#L4) (let) | `null` |
| [homeStatus](src/js/legacy-core.js#L5) (let) | `"all"` |
| [currentPage](src/js/legacy-core.js#L5) (let) | `1` |
| [pageSize](src/js/legacy-core.js#L5) (let) | `8` |
| [selectedPreviewName](src/js/legacy-core.js#L5) (let) | `null` |
| [detailTab](src/js/legacy-core.js#L5) (let) | `"configuration"` |
| [DEFAULT_TARGETS](src/js/legacy-core.js#L6) (const) | `["project", "environment", "platform", "feature"]` |
| [MODEL_COLORS](src/js/legacy-core.js#L7) (const) | `["#334155", "#0f766e", "#2563eb", "#c0841a", "#7c3aed", "#be123c", "#0891b2", "#4d7c0f", "#9333ea", "#b45309", "#47…` |
| [searchInput](src/js/legacy-core.js#L193) (const) | Browser element or elements located by the indicated selector. `document.getElementById("search_exp")` |
| [homePageElement](src/js/legacy-core.js#L195) (const) | Browser element or elements located by the indicated selector. `document.getElementById("home_page")` |
| [UNASSIGNED_VARIANT_ID](src/js/legacy-core.js#L253) (const) | `"__unassigned"` |
| [DEFAULT_UNASSIGNED_TRACKING_REC](src/js/legacy-core.js#L254) (const) | `"model"` |
| [variantJsonEditing](src/js/legacy-core.js#L519) (let) | `false` |
| [contextJsonEditing](src/js/legacy-core.js#L1438) (let) | `false` |

#### loadConfiguration

| Binding | How it gets its value |
| --- | --- |
| [response](src/js/legacy-core.js#L10) (const) | HTTP response returned by the server. `await fetch(CONFIG_URL, { cache: "no-store" })` |
| [manifest](src/js/legacy-core.js#L14) (const) | `await response.json()` |
| [loaded](src/js/legacy-core.js#L18) (const) | `[]` |
| [manifestExperiment](src/js/legacy-core.js#L19) (const) | Value assigned later by the surrounding control flow. |
| [experimentResponse](src/js/legacy-core.js#L20) (const) | Result of the indicated request. `await fetch( new URL(manifestExperiment.config_url, CONFIG_URL), { cache: "no-store" } )` |

#### migrateExperiment

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L32) (Parameter) | Input supplied by the caller. `exp_item` |
| [first](src/js/legacy-core.js#L35) (const) | First matching item from the indicated collection. `Object.values(exp_item.events &#124;&#124; {}).find( (rec_item) => rec_item && rec_item.type === "experiment" && Ar…` |

#### Callback at line 36 in migrateExperiment

| Binding | How it gets its value |
| --- | --- |
| [rec_item](src/js/legacy-core.js#L36) (Parameter) | Input supplied by the caller. `rec_item` |

#### Callback at line 38 in migrateExperiment

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L38) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 43 in migrateExperiment

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L43) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 47 in migrateExperiment

| Binding | How it gets its value |
| --- | --- |
| [rec_key](src/js/legacy-core.js#L47) (Parameter) | Input supplied by the caller. `rec_key` |
| [rec_item](src/js/legacy-core.js#L48) (const) | `exp_item.events[rec_key]` |
| [map](src/js/legacy-core.js#L50) (const) | `{}` |
| [event_config](src/js/legacy-core.js#L57) (const) | `{ type: "experiment", models: map }` |

#### Callback at line 51 in Callback at line 47 in migrateExperiment

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L51) (Parameter) | Input supplied by the caller. `model_item` |

#### escapeHtml

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L73) (Parameter) | Input supplied by the caller. `x` |

#### Callback at line 76 in escapeHtml

| Binding | How it gets its value |
| --- | --- |
| [c](src/js/legacy-core.js#L76) (Parameter) | Input supplied by the caller. `c` |

#### render

| Binding | How it gets its value |
| --- | --- |
| [search_exp](src/js/legacy-core.js#L90) (const) | Browser element or elements located by the indicated selector. `document.getElementById("search_exp").value.toLowerCase()` |
| [archiveFilter](src/js/legacy-core.js#L91) (const) | Browser element or elements located by the indicated selector. `document.getElementById("archive_filter").value` |
| [projects](src/js/legacy-core.js#L96) (const) | Items that match the shown filter. `[...new Set(experiments.map(x=>(x.target&#124;&#124;{}).project).filter(Boolean))]` |
| [projectSelect](src/js/legacy-core.js#L97) (const) | Browser element or elements located by the indicated selector. `document.getElementById("project_filter")` |
| [previousProject](src/js/legacy-core.js#L97) (const) | `projectSelect.value` |
| [filtered](src/js/legacy-core.js#L100) (let) | Items that match the shown filter. `experiments.filter(exp=>{ const statusOk=homeStatus==="all" ? (archiveFilter==="show" &#124;&#124; exp.status!=="ar…` |
| [totalPages](src/js/legacy-core.js#L109) (const) | `Math.max(1,Math.ceil(filtered.length/pageSize))` |
| [visible](src/js/legacy-core.js#L110) (const) | `filtered.slice((currentPage-1)*pageSize,currentPage*pageSize)` |
| [experimentRows](src/js/legacy-core.js#L111) (const) | Browser element or elements located by the indicated selector. `document.getElementById("experiment_rows")` |

#### Callback at line 92 in render

| Binding | How it gets its value |
| --- | --- |
| [status](src/js/legacy-core.js#L92) (Parameter) | Input supplied by the caller. `status` |
| [count](src/js/legacy-core.js#L93) (const) | Items that match the shown filter. `status === "all" ? experiments.filter(x=>x.status!=="archived").length : experiments.filter(x=>x.status===status).l…` |
| [el](src/js/legacy-core.js#L94) (const) | Browser element or elements located by the indicated selector. `document.getElementById("count_"+status)` |

#### Callback at line 93 in Callback at line 92 in render

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L93) (Parameter) | Input supplied by the caller. `x` |
| [x](src/js/legacy-core.js#L93) (Parameter) | Input supplied by the caller. `x` |

#### Callback at line 96 in render

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L96) (Parameter) | Input supplied by the caller. `x` |

#### Callback at line 98 in render

| Binding | How it gets its value |
| --- | --- |
| [p](src/js/legacy-core.js#L98) (Parameter) | Input supplied by the caller. `p` |

#### Callback at line 100 in render

| Binding | How it gets its value |
| --- | --- |
| [exp](src/js/legacy-core.js#L100) (Parameter) | Input supplied by the caller. `exp` |
| [statusOk](src/js/legacy-core.js#L101) (const) | `homeStatus==="all" ? (archiveFilter==="show" &#124;&#124; exp.status!=="archived") : exp.status===homeStatus` |
| [queryOk](src/js/legacy-core.js#L102) (const) | `!search_exp &#124;&#124; (String(exp.id)+" "+String(exp.name)).toLowerCase().includes(search_exp)` |
| [projectOk](src/js/legacy-core.js#L103) (const) | `!projectSelect.value &#124;&#124; (exp.target&#124;&#124;{}).project===projectSelect.value` |

#### Callback at line 106 in render

| Binding | How it gets its value |
| --- | --- |
| [exp](src/js/legacy-core.js#L106) (Parameter) | Input supplied by the caller. `exp` |

#### Callback at line 112 in render

| Binding | How it gets its value |
| --- | --- |
| [exp](src/js/legacy-core.js#L112) (Parameter) | Input supplied by the caller. `exp` |
| [target](src/js/legacy-core.js#L113) (const) | `exp.target&#124;&#124;{}` |
| [audience](src/js/legacy-core.js#L113) (const) | Items that match the shown filter. `[target.project,target.environment].filter(Boolean).join(" / ")` |
| [detail](src/js/legacy-core.js#L113) (const) | Items that match the shown filter. `[target.platform,target.feature].filter(Boolean).join(" · ")` |

#### Callback at line 139 in render

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/legacy-core.js#L139) (Parameter) | Current record being validated or rendered. `row` |
| [name](src/js/legacy-core.js#L140) (const) | Name used for the current lookup or label. `row.dataset.experimentName` |
| [checkbox](src/js/legacy-core.js#L141) (const) | Browser element or elements located by the indicated selector. `row.querySelector(".experiment-check")` |
| [open](src/js/legacy-core.js#L144) (const) | Browser element or elements located by the indicated selector. `row.querySelector("[data-open-experiment]")` |
| [status](src/js/legacy-core.js#L153) (const) | Browser element or elements located by the indicated selector. `row.querySelector(".action-status")` |

#### Callback at line 142 in Callback at line 139 in render

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/legacy-core.js#L142) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### Callback at line 145 in Callback at line 139 in render

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/legacy-core.js#L145) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### Callback at line 149 in Callback at line 139 in render

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/legacy-core.js#L149) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### Callback at line 154 in Callback at line 139 in render

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/legacy-core.js#L154) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### Callback at line 155 in Callback at line 139 in render

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/legacy-core.js#L155) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### setHomeStatus

| Binding | How it gets its value |
| --- | --- |
| [status](src/js/legacy-core.js#L163) (Parameter) | Input supplied by the caller. `status` |

#### Callback at line 163 in setHomeStatus

| Binding | How it gets its value |
| --- | --- |
| [t](src/js/legacy-core.js#L163) (Parameter) | Input supplied by the caller. `t` |

#### changePage

| Binding | How it gets its value |
| --- | --- |
| [direction](src/js/legacy-core.js#L164) (Parameter) | Input supplied by the caller. `direction` |

#### selectPreview

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/legacy-core.js#L165) (Parameter) | Name used for the current lookup or label. `name` |
| [checked](src/js/legacy-core.js#L165) (Parameter) | Input supplied by the caller. `checked` |

#### renderCurrentConfigurations

| Binding | How it gets its value |
| --- | --- |
| [list](src/js/legacy-core.js#L166) (Parameter) | Input supplied by the caller. `list=experiments` |
| [selected](src/js/legacy-core.js#L167) (const) | Items that match the shown filter. `selectedPreviewName?list.filter(x=>x.name===selectedPreviewName):list` |
| [configurationList](src/js/legacy-core.js#L169) (const) | Browser element or elements located by the indicated selector. `document.getElementById("current_configuration_list")` |

#### Callback at line 167 in renderCurrentConfigurations

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L167) (Parameter) | Input supplied by the caller. `x` |

#### Callback at line 170 in renderCurrentConfigurations

| Binding | How it gets its value |
| --- | --- |
| [exp](src/js/legacy-core.js#L170) (Parameter) | Input supplied by the caller. `exp` |
| [target](src/js/legacy-core.js#L171) (const) | `exp.target&#124;&#124;{}` |
| [models](src/js/legacy-core.js#L171) (const) | `exp.models&#124;&#124;[]` |
| [total](src/js/legacy-core.js#L171) (const) | Result built by combining the indicated collection. `models.reduce((s,m)=>s+Number(m.percentage&#124;&#124;0),0)` |
| [remaining](src/js/legacy-core.js#L171) (const) | `Math.max(0,100-total)` |
| [allocationScale](src/js/legacy-core.js#L172) (const) | `total>100?100/total:1` |
| [bars](src/js/legacy-core.js#L173) (const) | Items transformed by the shown mapping. `models.map((m,i)=>&#96;<span title="${escapeHtml(m.name)} · ${Number(m.percentage)&#124;&#124;0}%" style="width:${M…` |
| [legend](src/js/legacy-core.js#L174) (const) | Items transformed by the shown mapping. `models.map((m,i)=>&#96;<span><i class="dot" style="background:${MODEL_COLORS[i%MODEL_COLORS.length]}"></i>${escapeH…` |

#### Callback at line 171 in Callback at line 170 in renderCurrentConfigurations

| Binding | How it gets its value |
| --- | --- |
| [s](src/js/legacy-core.js#L171) (Parameter) | Input supplied by the caller. `s` |
| [m](src/js/legacy-core.js#L171) (Parameter) | Input supplied by the caller. `m` |

#### Callback at line 173 in Callback at line 170 in renderCurrentConfigurations

| Binding | How it gets its value |
| --- | --- |
| [m](src/js/legacy-core.js#L173) (Parameter) | Input supplied by the caller. `m` |
| [i](src/js/legacy-core.js#L173) (Parameter) | Input supplied by the caller. `i` |

#### Callback at line 174 in Callback at line 170 in renderCurrentConfigurations

| Binding | How it gets its value |
| --- | --- |
| [m](src/js/legacy-core.js#L174) (Parameter) | Input supplied by the caller. `m` |
| [i](src/js/legacy-core.js#L174) (Parameter) | Input supplied by the caller. `i` |

#### Callback at line 186 in renderCurrentConfigurations

| Binding | How it gets its value |
| --- | --- |
| [button](src/js/legacy-core.js#L186) (Parameter) | Input supplied by the caller. `button` |

#### Callback at line 196 in File or module

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/legacy-core.js#L196) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### editExperiment

| Binding | How it gets its value |
| --- | --- |
| [experiment_name](src/js/legacy-core.js#L220) (Parameter) | Input supplied by the caller. `experiment_name` |
| [experiment_data](src/js/legacy-core.js#L221) (const) | First matching item from the indicated collection. `experiments.find((exp_item) => exp_item.name === experiment_name)` |

#### Callback at line 221 in editExperiment

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L221) (Parameter) | Input supplied by the caller. `exp_item` |

#### renderExpTarget

| Binding | How it gets its value |
| --- | --- |
| [exp_target](src/js/legacy-core.js#L235) (Parameter) | Input supplied by the caller. `exp_target` |
| [box](src/js/legacy-core.js#L236) (const) | Browser element or elements located by the indicated selector. `document.getElementById("experiment_target")` |

#### Callback at line 237 in renderExpTarget

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L237) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 238 in renderExpTarget

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L238) (Parameter) | Input supplied by the caller. `[key]` |
| [key](src/js/legacy-core.js#L238) (Parameter) | Input supplied by the caller. `[key,value]` |
| [value](src/js/legacy-core.js#L238) (Parameter) | Value being validated, displayed, or transformed. `[key,value]` |

#### addExpTarget

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L240) (Parameter) | Input supplied by the caller. `key = ""` |
| [value](src/js/legacy-core.js#L240) (Parameter) | Value being validated, displayed, or transformed. `value = ""` |
| [isDefault](src/js/legacy-core.js#L240) (Parameter) | Input supplied by the caller. `isDefault = false` |
| [exp_target_item](src/js/legacy-core.js#L241) (const) | `document.createElement("div")` |

#### Callback at line 247 in currentModels

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L247) (Parameter) | Input supplied by the caller. `model_item` |

#### allocationTotal

| Binding | How it gets its value |
| --- | --- |
| [models](src/js/legacy-core.js#L256) (Parameter) | Input supplied by the caller. `models` |

#### Callback at line 257 in allocationTotal

| Binding | How it gets its value |
| --- | --- |
| [total](src/js/legacy-core.js#L257) (Parameter) | Input supplied by the caller. `total` |
| [model](src/js/legacy-core.js#L257) (Parameter) | Model name or model row. `model` |

#### hasUnassignedBuckets

| Binding | How it gets its value |
| --- | --- |
| [models](src/js/legacy-core.js#L260) (Parameter) | Input supplied by the caller. `models` |
| [total](src/js/legacy-core.js#L260) (Parameter) | Input supplied by the caller. `total = allocationTotal(models)` |

#### Callback at line 263 in hasUnassignedBuckets

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/legacy-core.js#L263) (Parameter) | Model name or model row. `model` |

#### currentEvents

| Binding | How it gets its value |
| --- | --- |
| [includeHiddenUnassigned](src/js/legacy-core.js#L266) (Parameter) | Input supplied by the caller. `includeHiddenUnassigned = false` |
| [includeUnassigned](src/js/legacy-core.js#L267) (const) | `includeHiddenUnassigned &#124;&#124; hasUnassignedBuckets(currentModels())` |
| [rec_data](src/js/legacy-core.js#L268) (const) | `{}` |

#### Callback at line 272 in currentEvents

| Binding | How it gets its value |
| --- | --- |
| [rec_item](src/js/legacy-core.js#L272) (Parameter) | Input supplied by the caller. `rec_item` |
| [rec_name](src/js/legacy-core.js#L274) (const) | Browser element or elements located by the indicated selector. `rec_item.querySelector(".event-name")?.value.trim()` |
| [type](src/js/legacy-core.js#L283) (const) | Browser element or elements located by the indicated selector. `rec_item.querySelector(".event-type")?.value &#124;&#124; "experiment"` |
| [models](src/js/legacy-core.js#L311) (const) | `{}` |
| [url](src/js/legacy-core.js#L335) (const) | Browser element or elements located by the indicated selector. `rec_item.querySelector(".rec-unassigned-url")?.value.trim() &#124;&#124; ""` |
| [trackingInput](src/js/legacy-core.js#L336) (const) | Browser element or elements located by the indicated selector. `rec_item.querySelector(".rec-unassigned-tracking")` |
| [tracking_rec](src/js/legacy-core.js#L337) (const) | `trackingInput?.value.trim() &#124;&#124; ""` |
| [hasDefaultTracking](src/js/legacy-core.js#L339) (const) | `trackingInput?.dataset?.prefilled !== undefined && tracking_rec === DEFAULT_UNASSIGNED_TRACKING_REC` |

#### Callback at line 315 in Callback at line 272 in currentEvents

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L315) (Parameter) | Input supplied by the caller. `model_item` |
| [model_name](src/js/legacy-core.js#L317) (const) | `model_item.dataset.model` |

#### renderExpModels

| Binding | How it gets its value |
| --- | --- |
| [models](src/js/legacy-core.js#L349) (Parameter) | Input supplied by the caller. `models` |
| [recs](src/js/legacy-core.js#L349) (Parameter) | Input supplied by the caller. `recs` |
| [models_box](src/js/legacy-core.js#L350) (const) | Browser element or elements located by the indicated selector. `document.getElementById("model_list_section")` |

#### Callback at line 352 in renderExpModels

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L352) (Parameter) | Input supplied by the caller. `model_item` |

#### addModel

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/legacy-core.js#L356) (Parameter) | Name used for the current lookup or label. `name` |
| [percentage](src/js/legacy-core.js#L356) (Parameter) | Input supplied by the caller. `percentage` |
| [rerender](src/js/legacy-core.js#L356) (Parameter) | Input supplied by the caller. `rerender = true` |
| [models](src/js/legacy-core.js#L357) (const) | `currentModels()` |
| [i](src/js/legacy-core.js#L359) (let) | `65` |
| [recs](src/js/legacy-core.js#L365) (const) | `currentEvents(true)` |

#### Callback at line 362 in addModel

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L362) (Parameter) | Input supplied by the caller. `model_item` |

#### removeModel

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/legacy-core.js#L369) (Parameter) | Name used for the current lookup or label. `name` |
| [models](src/js/legacy-core.js#L370) (const) | Items that match the shown filter. `currentModels().filter( (model_item) => model_item.name !== name )` |
| [recs](src/js/legacy-core.js#L380) (const) | `currentEvents(true)` |

#### Callback at line 372 in removeModel

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L372) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 383 in removeModel

| Binding | How it gets its value |
| --- | --- |
| [rec_item](src/js/legacy-core.js#L383) (Parameter) | Input supplied by the caller. `rec_item` |

#### renameModel

| Binding | How it gets its value |
| --- | --- |
| [oldName](src/js/legacy-core.js#L396) (Parameter) | Input supplied by the caller. `oldName` |
| [newName](src/js/legacy-core.js#L396) (Parameter) | Input supplied by the caller. `newName` |
| [models](src/js/legacy-core.js#L396) (Parameter) | Input supplied by the caller. `models` |
| [recs](src/js/legacy-core.js#L426) (const) | `currentEvents(true)` |

#### Callback at line 411 in renameModel

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L411) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 429 in renameModel

| Binding | How it gets its value |
| --- | --- |
| [rec_item](src/js/legacy-core.js#L429) (Parameter) | Input supplied by the caller. `rec_item` |

#### Callback at line 449 in renameModel

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L449) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 461 in bindModelRows

| Binding | How it gets its value |
| --- | --- |
| [input](src/js/legacy-core.js#L461) (Parameter) | Input supplied by the caller. `input` |

#### Callback at line 466 in Callback at line 461 in bindModelRows

| Binding | How it gets its value |
| --- | --- |
| [previousModels](src/js/legacy-core.js#L467) (const) | `JSON.parse(input.dataset.previousModels &#124;&#124; "[]")` |

#### Callback at line 475 in bindModelRows

| Binding | How it gets its value |
| --- | --- |
| [input](src/js/legacy-core.js#L475) (Parameter) | Input supplied by the caller. `input` |

#### renderModelRow

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L477) (Parameter) | Input supplied by the caller. `model_item` |
| [model_el](src/js/legacy-core.js#L478) (const) | `document.createElement("div")` |

#### updateModelTotalPercentage

| Binding | How it gets its value |
| --- | --- |
| [models](src/js/legacy-core.js#L494) (const) | `currentModels()` |
| [total](src/js/legacy-core.js#L495) (const) | `allocationTotal(models)` |
| [showUnassigned](src/js/legacy-core.js#L496) (const) | `hasUnassignedBuckets(models, total)` |
| [remaining](src/js/legacy-core.js#L500) (const) | `Math.max(0, 100 - total)` |
| [valid_total](src/js/legacy-core.js#L501) (const) | `total > 0 && total <= 100 + 1e-9` |

#### Callback at line 497 in updateModelTotalPercentage

| Binding | How it gets its value |
| --- | --- |
| [card](src/js/legacy-core.js#L497) (Parameter) | Input supplied by the caller. `card` |

#### syncEvents

| Binding | How it gets its value |
| --- | --- |
| [recs](src/js/legacy-core.js#L513) (Parameter) | Input supplied by the caller. `recs` |
| [normalized](src/js/legacy-core.js#L514) (const) | `recs &#124;&#124; {}` |

#### Callback at line 516 in syncEvents

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L516) (Parameter) | Input supplied by the caller. `[key, value]` |
| [value](src/js/legacy-core.js#L516) (Parameter) | Value being validated, displayed, or transformed. `[key, value]` |

#### normalizeUnassigned

| Binding | How it gets its value |
| --- | --- |
| [eventKey](src/js/legacy-core.js#L541) (Parameter) | Placement key. `eventKey` |
| [eventConfig](src/js/legacy-core.js#L541) (Parameter) | Input supplied by the caller. `eventConfig` |
| [pair](src/js/legacy-core.js#L542) (const) | `eventConfig.unassigned` |
| [url](src/js/legacy-core.js#L548) (const) | `pair.url.trim()` |
| [tracking_rec](src/js/legacy-core.js#L549) (const) | `pair.tracking_rec.trim()` |

#### Callback at line 554 in normalizeUnassigned

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/legacy-core.js#L554) (Parameter) | Model name or model row. `model` |

#### validateVariantJson

| Binding | How it gets its value |
| --- | --- |
| [data](src/js/legacy-core.js#L560) (Parameter) | Input supplied by the caller. `data` |

#### Callback at line 563 in validateVariantJson

| Binding | How it gets its value |
| --- | --- |
| [eventKey](src/js/legacy-core.js#L563) (Parameter) | Placement key. `[eventKey, eventConfig]` |
| [eventConfig](src/js/legacy-core.js#L563) (Parameter) | Input supplied by the caller. `[eventKey, eventConfig]` |
| [pair](src/js/legacy-core.js#L585) (const) | `normalizeUnassigned(eventKey, eventConfig)` |

#### Callback at line 575 in Callback at line 563 in validateVariantJson

| Binding | How it gets its value |
| --- | --- |
| [modelName](src/js/legacy-core.js#L575) (Parameter) | Input supplied by the caller. `[modelName, modelConfig]` |
| [modelConfig](src/js/legacy-core.js#L575) (Parameter) | Input supplied by the caller. `[modelName, modelConfig]` |

#### Callback at line 579 in Callback at line 575 in Callback at line 563 in validateVariantJson

| Binding | How it gets its value |
| --- | --- |
| [field](src/js/legacy-core.js#L579) (Parameter) | Input supplied by the caller. `field` |

#### applyVariantJson

| Binding | How it gets its value |
| --- | --- |
| [errorBox](src/js/legacy-core.js#L594) (const) | Browser element or elements located by the indicated selector. `document.getElementById("variant_json_error")` |
| [parsed](src/js/legacy-core.js#L596) (const) | Browser element or elements located by the indicated selector. `validateVariantJson( JSON.parse(document.getElementById("variant_json_text").value) )` |
| [modelNames](src/js/legacy-core.js#L599) (const) | Items transformed by the shown mapping. `currentModels().map((model_item) => model_item.name)` |
| [error](src/js/legacy-core.js#L614) (Caught error) | Error caught by the surrounding handler. |

#### Callback at line 599 in applyVariantJson

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L599) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 600 in applyVariantJson

| Binding | How it gets its value |
| --- | --- |
| [eventConfig](src/js/legacy-core.js#L600) (Parameter) | Input supplied by the caller. `eventConfig` |
| [suppliedModels](src/js/legacy-core.js#L602) (const) | `eventConfig.models &#124;&#124; {}` |

#### Callback at line 604 in Callback at line 600 in applyVariantJson

| Binding | How it gets its value |
| --- | --- |
| [modelName](src/js/legacy-core.js#L604) (Parameter) | Input supplied by the caller. `modelName` |
| [supplied](src/js/legacy-core.js#L605) (const) | `suppliedModels[modelName] &#124;&#124; {}` |

#### addRec

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L619) (Parameter) | Input supplied by the caller. `key = "event"` |
| [value](src/js/legacy-core.js#L619) (Parameter) | Value being validated, displayed, or transformed. `value = null` |
| [rerender](src/js/legacy-core.js#L619) (Parameter) | Input supplied by the caller. `rerender = true` |
| [existing](src/js/legacy-core.js#L620) (const) | `currentEvents()` |
| [key_value](src/js/legacy-core.js#L622) (let) | `key` |
| [n](src/js/legacy-core.js#L623) (let) | `1` |
| [models](src/js/legacy-core.js#L629) (const) | `currentModels()` |
| [event_type](src/js/legacy-core.js#L631) (const) | `value && value.type ? value.type : "experiment"` |
| [event_section](src/js/legacy-core.js#L636) (const) | `document.createElement("div")` |
| [type_select](src/js/legacy-core.js#L685) (const) | Browser element or elements located by the indicated selector. `event_section.querySelector(".event-type")` |

#### Callback at line 697 in addRec

| Binding | How it gets its value |
| --- | --- |
| [current_value](src/js/legacy-core.js#L699) (const) | `currentEvents()[key_value]` |

#### renderEventFields

| Binding | How it gets its value |
| --- | --- |
| [event_section](src/js/legacy-core.js#L715) (Parameter) | Input supplied by the caller. `event_section` |
| [event_type](src/js/legacy-core.js#L716) (Parameter) | Input supplied by the caller. `event_type` |
| [models](src/js/legacy-core.js#L717) (Parameter) | Input supplied by the caller. `models` |
| [value](src/js/legacy-core.js#L718) (Parameter) | Value being validated, displayed, or transformed. `value = null` |
| [list](src/js/legacy-core.js#L721) (const) | Browser element or elements located by the indicated selector. `event_section.querySelector(".rec-model-list")` |
| [source](src/js/legacy-core.js#L732) (const) | `value && value.type === "static" ? value : {}` |
| [row](src/js/legacy-core.js#L737) (const) | Current record being validated or rendered. `document.createElement("div")` |
| [source](src/js/legacy-core.js#L772) (const) | `value && value.type === "experiment" && value.models ? value.models : {}` |
| [hasUnassigned](src/js/legacy-core.js#L812) (const) | `Boolean(value?.unassigned)` |
| [unassigned](src/js/legacy-core.js#L813) (const) | `value?.unassigned &#124;&#124; { tracking_rec: DEFAULT_UNASSIGNED_TRACKING_REC }` |
| [card](src/js/legacy-core.js#L814) (const) | `document.createElement("div")` |

#### Callback at line 777 in renderEventFields

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L777) (Parameter) | Input supplied by the caller. `model_item` |
| [saved](src/js/legacy-core.js#L779) (const) | `source[model_item.name] &#124;&#124; {}` |
| [row](src/js/legacy-core.js#L782) (const) | Current record being validated or rendered. `document.createElement("div")` |

#### Callback at line 833 in renderEventFields

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/legacy-core.js#L833) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### collectExpData

| Binding | How it gets its value |
| --- | --- |
| [target_data](src/js/legacy-core.js#L841) (const) | `{}` |

#### Callback at line 842 in collectExpData

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/legacy-core.js#L842) (Parameter) | Input supplied by the caller. `item` |
| [idx](src/js/legacy-core.js#L842) (Parameter) | Input supplied by the caller. `idx` |
| [v](src/js/legacy-core.js#L843) (const) | Browser element or elements located by the indicated selector. `document.querySelectorAll("#experiment_target .target-value")[idx]` |

#### findDuplicateExperimentName

| Binding | How it gets its value |
| --- | --- |
| [exp_data](src/js/legacy-core.js#L857) (Parameter) | Input supplied by the caller. `exp_data` |
| [ignore_item](src/js/legacy-core.js#L857) (Parameter) | Input supplied by the caller. `ignore_item = null` |
| [normalized_name](src/js/legacy-core.js#L858) (const) | `String(exp_data.name &#124;&#124; "") .trim() .toLowerCase()` |

#### Callback at line 864 in findDuplicateExperimentName

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L864) (Parameter) | Input supplied by the caller. `exp_item` |

#### findActiveEventConflicts

| Binding | How it gets its value |
| --- | --- |
| [exp_data](src/js/legacy-core.js#L873) (Parameter) | Input supplied by the caller. `exp_data` |
| [ignore_name](src/js/legacy-core.js#L874) (Parameter) | Input supplied by the caller. `ignore_name = null` |
| [conflict_list](src/js/legacy-core.js#L876) (const) | `[]` |
| [current_keys](src/js/legacy-core.js#L878) (const) | `Object.keys( exp_data.events &#124;&#124; {} )` |

#### Callback at line 884 in findActiveEventConflicts

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L884) (Parameter) | Input supplied by the caller. `exp_item` |

#### Callback at line 888 in findActiveEventConflicts

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L888) (Parameter) | Input supplied by the caller. `exp_item` |
| [active_keys](src/js/legacy-core.js#L890) (const) | `Object.keys( exp_item.events &#124;&#124; {} )` |

#### Callback at line 894 in Callback at line 888 in findActiveEventConflicts

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L894) (Parameter) | Input supplied by the caller. `key` |

#### showValidationAlert

| Binding | How it gets its value |
| --- | --- |
| [errors](src/js/legacy-core.js#L912) (Parameter) | Input supplied by the caller. `errors` |
| [success](src/js/legacy-core.js#L912) (Parameter) | Input supplied by the caller. `success = false` |
| [alertBox](src/js/legacy-core.js#L913) (const) | Browser element or elements located by the indicated selector. `document.getElementById("validation_alert")` |
| [title](src/js/legacy-core.js#L914) (const) | Browser element or elements located by the indicated selector. `document.getElementById("validation_alert_title")` |
| [count](src/js/legacy-core.js#L915) (const) | Browser element or elements located by the indicated selector. `document.getElementById("validation_alert_count")` |
| [list](src/js/legacy-core.js#L916) (const) | Browser element or elements located by the indicated selector. `document.getElementById("validation_alert_list")` |
| [item](src/js/legacy-core.js#L925) (const) | `document.createElement("li")` |

#### Callback at line 933 in showValidationAlert

| Binding | How it gets its value |
| --- | --- |
| [message](src/js/legacy-core.js#L933) (Parameter) | Input supplied by the caller. `message` |
| [item](src/js/legacy-core.js#L934) (const) | `document.createElement("li")` |

#### validate

| Binding | How it gets its value |
| --- | --- |
| [exp_data](src/js/legacy-core.js#L944) (Parameter) | Input supplied by the caller. `exp_data` |
| [error_list](src/js/legacy-core.js#L945) (const) | `[]` |
| [current_experiment](src/js/legacy-core.js#L961) (const) | First matching item from the indicated collection. `editingId ? experiments.find( (exp_item) => String(exp_item.name &#124;&#124; "").toLowerCase() === String(editingI…` |
| [duplicate_experiment](src/js/legacy-core.js#L968) (const) | `findDuplicateExperimentName( exp_data, current_experiment )` |
| [names](src/js/legacy-core.js#L998) (const) | Items transformed by the shown mapping. `exp_data.models.map( (model_item) => model_item.name )` |
| [total](src/js/legacy-core.js#L1021) (const) | Result built by combining the indicated collection. `exp_data.models.reduce( (result, model_item) => result + Number(model_item.percentage &#124;&#124; 0), 0 )` |
| [event_keys](src/js/legacy-core.js#L1046) (const) | `Object.keys(exp_data.events)` |
| [active_key_conflicts](src/js/legacy-core.js#L1072) (const) | `findActiveEventConflicts( exp_data, editingId )` |

#### Callback at line 964 in validate

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L964) (Parameter) | Input supplied by the caller. `exp_item` |

#### Callback at line 987 in validate

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L987) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 1000 in validate

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L1000) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 1007 in validate

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/legacy-core.js#L1007) (Parameter) | Name used for the current lookup or label. `name` |

#### Callback at line 1023 in validate

| Binding | How it gets its value |
| --- | --- |
| [result](src/js/legacy-core.js#L1023) (Parameter) | Input supplied by the caller. `result` |
| [model_item](src/js/legacy-core.js#L1023) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 1029 in validate

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L1029) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 1079 in validate

| Binding | How it gets its value |
| --- | --- |
| [conflict_item](src/js/legacy-core.js#L1079) (Parameter) | Input supplied by the caller. `conflict_item` |

#### Callback at line 1098 in validate

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L1098) (Parameter) | Input supplied by the caller. `[key, value]` |
| [value](src/js/legacy-core.js#L1098) (Parameter) | Value being validated, displayed, or transformed. `[key, value]` |
| [error](src/js/legacy-core.js#L1146) (Caught error) | Error caught by the surrounding handler. |

#### Callback at line 1162 in Callback at line 1098 in validate

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L1162) (Parameter) | Input supplied by the caller. `model_item` |
| [model_config](src/js/legacy-core.js#L1164) (const) | `value.models[ model_item.name ]` |

#### saveExperiment

| Binding | How it gets its value |
| --- | --- |
| [experiment_data](src/js/legacy-core.js#L1218) (const) | `collectExpData()` |
| [old](src/js/legacy-core.js#L1222) (const) | First matching item from the indicated collection. `experiments.find(x=>String(x.name &#124;&#124; "").toLowerCase()===String(editingId &#124;&#124; "").toLowerCase())` |
| [parts](src/js/legacy-core.js#L1223) (const) | Items transformed by the shown mapping. `normalizeVersion(old?.version).split(".").map(Number)` |
| [exp_index](src/js/legacy-core.js#L1227) (const) | `experiments.findIndex((exp_item) => String(exp_item.name &#124;&#124; "").toLowerCase() === String(editingId &#124;…` |

#### Callback at line 1222 in saveExperiment

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L1222) (Parameter) | Input supplied by the caller. `x` |

#### Callback at line 1227 in saveExperiment

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L1227) (Parameter) | Input supplied by the caller. `exp_item` |

#### setExperimentStatus

| Binding | How it gets its value |
| --- | --- |
| [experiment_name](src/js/legacy-core.js#L1236) (Parameter) | Input supplied by the caller. `experiment_name` |
| [status](src/js/legacy-core.js#L1236) (Parameter) | Input supplied by the caller. `status` |
| [statusSelect](src/js/legacy-core.js#L1236) (Parameter) | Input supplied by the caller. `statusSelect` |
| [exp_data](src/js/legacy-core.js#L1237) (const) | First matching item from the indicated collection. `experiments.find( (exp_item) => exp_item.name === experiment_name )` |
| [active_key_conflicts](src/js/legacy-core.js#L1268) (const) | `findActiveEventConflicts( exp_data, exp_data.name )` |
| [confirmed](src/js/legacy-core.js#L1298) (const) | `confirm( "Archive this experiment?\n\nArchived experiments will be excluded from the active configuration export." )` |

#### Callback at line 1239 in setExperimentStatus

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L1239) (Parameter) | Input supplied by the caller. `exp_item` |

#### Callback at line 1280 in setExperimentStatus

| Binding | How it gets its value |
| --- | --- |
| [conflict_item](src/js/legacy-core.js#L1280) (Parameter) | Input supplied by the caller. `conflict_item` |

#### duplicateExperiment

| Binding | How it gets its value |
| --- | --- |
| [experiment_name](src/js/legacy-core.js#L1311) (Parameter) | Input supplied by the caller. `experiment_name` |
| [exp_data](src/js/legacy-core.js#L1312) (const) | First matching item from the indicated collection. `structuredClone(experiments.find((exp_item) => exp_item.name === experiment_name))` |

#### Callback at line 1312 in duplicateExperiment

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L1312) (Parameter) | Input supplied by the caller. `exp_item` |

#### preventWhitespace

| Binding | How it gets its value |
| --- | --- |
| [input](src/js/legacy-core.js#L1322) (Parameter) | Input supplied by the caller. `input` |

#### toFolderName

| Binding | How it gets its value |
| --- | --- |
| [input](src/js/legacy-core.js#L1325) (Parameter) | Input supplied by the caller. `input` |
| [data](src/js/legacy-core.js#L1326) (const) | `new TextEncoder().encode(String(input))` |
| [hash](src/js/legacy-core.js#L1327) (const) | `await crypto.subtle.digest("SHA-256", data)` |
| [hex](src/js/legacy-core.js#L1329) (const) | Items transformed by the shown mapping. `Array.from(new Uint8Array(hash)) .map(byte => byte.toString(16).padStart(2, "0")) .join("")` |

#### Callback at line 1330 in toFolderName

| Binding | How it gets its value |
| --- | --- |
| [byte](src/js/legacy-core.js#L1330) (Parameter) | Input supplied by the caller. `byte` |

#### exportAll

| Binding | How it gets its value |
| --- | --- |
| [zip](src/js/legacy-core.js#L1341) (const) | `new JSZip()` |
| [active_experiments](src/js/legacy-core.js#L1344) (const) | Items that match the shown filter. `await Promise.all( experiments .filter( (experiment_item) => experiment_item.status === "active" ) .map(async (expe…` |
| [manifest](src/js/legacy-core.js#L1362) (const) | Items transformed by the shown mapping. `{ schema_version: 3, config_version: Date.now(), generated_at: new Date().toISOString(), experiments: active_experi…` |
| [zip_blob](src/js/legacy-core.js#L1414) (const) | `await zip.generateAsync({ type: "blob", })` |
| [download_link](src/js/legacy-core.js#L1419) (const) | `document.createElement("a")` |

#### Callback at line 1347 in exportAll

| Binding | How it gets its value |
| --- | --- |
| [experiment_item](src/js/legacy-core.js#L1347) (Parameter) | Input supplied by the caller. `experiment_item` |

#### Callback at line 1350 in exportAll

| Binding | How it gets its value |
| --- | --- |
| [experiment_item](src/js/legacy-core.js#L1350) (Parameter) | Input supplied by the caller. `experiment_item` |

#### Callback at line 1368 in exportAll

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/legacy-core.js#L1368) (Parameter) | Input supplied by the caller. `{ item, folder_name }` |
| [folder_name](src/js/legacy-core.js#L1368) (Parameter) | Input supplied by the caller. `{ item, folder_name }` |

#### Callback at line 1398 in exportAll

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/legacy-core.js#L1398) (Parameter) | Input supplied by the caller. `{ item, folder_name }` |
| [folder_name](src/js/legacy-core.js#L1398) (Parameter) | Input supplied by the caller. `{ item, folder_name }` |
| [experiment_path](src/js/legacy-core.js#L1399) (const) | `"experiments/" + folder_name + "/v" + item.version + ".json"` |

#### normalizeVersion

| Binding | How it gets its value |
| --- | --- |
| [value](src/js/legacy-core.js#L1434) (Parameter) | Value being validated, displayed, or transformed. `value` |
| [s](src/js/legacy-core.js#L1434) (const) | `String(value&#124;&#124;"1")` |

#### showDetailTab

| Binding | How it gets its value |
| --- | --- |
| [tab](src/js/legacy-core.js#L1436) (Parameter) | Input supplied by the caller. `tab` |

#### openExperiment

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/legacy-core.js#L1437) (Parameter) | Name used for the current lookup or label. `name` |
| [tab](src/js/legacy-core.js#L1437) (Parameter) | Input supplied by the caller. `tab="configuration"` |
| [exp](src/js/legacy-core.js#L1437) (const) | First matching item from the indicated collection. `experiments.find(x=>x.name===name)` |

#### Callback at line 1437 in openExperiment

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L1437) (Parameter) | Input supplied by the caller. `x` |

#### toggleContextJson

| Binding | How it gets its value |
| --- | --- |
| [fields](src/js/legacy-core.js#L1440) (const) | Browser element or elements located by the indicated selector. `document.getElementById("simulation_context_fields")` |
| [custom](src/js/legacy-core.js#L1441) (const) | Browser element or elements located by the indicated selector. `document.getElementById("simulation_context_custom")` |
| [editor](src/js/legacy-core.js#L1442) (const) | Browser element or elements located by the indicated selector. `document.getElementById("context_json_editor")` |
| [button](src/js/legacy-core.js#L1443) (const) | Browser element or elements located by the indicated selector. `document.getElementById("context_json_toggle")` |

#### applyContextJson

| Binding | How it gets its value |
| --- | --- |
| [errorBox](src/js/legacy-core.js#L1468) (const) | Browser element or elements located by the indicated selector. `document.getElementById("context_json_error")` |
| [parsed](src/js/legacy-core.js#L1470) (const) | Browser element or elements located by the indicated selector. `JSON.parse(document.getElementById("context_json_text").value)` |
| [normalized](src/js/legacy-core.js#L1480) (const) | `{}` |
| [error](src/js/legacy-core.js#L1487) (Caught error) | Error caught by the surrounding handler. |

#### Callback at line 1474 in applyContextJson

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L1474) (Parameter) | Input supplied by the caller. `[key, value]` |
| [value](src/js/legacy-core.js#L1474) (Parameter) | Value being validated, displayed, or transformed. `[key, value]` |

#### Callback at line 1481 in applyContextJson

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L1481) (Parameter) | Input supplied by the caller. `[key, value]` |
| [value](src/js/legacy-core.js#L1481) (Parameter) | Value being validated, displayed, or transformed. `[key, value]` |

#### renderSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [contextValues](src/js/legacy-core.js#L1491) (Parameter) | Input supplied by the caller. `contextValues` |
| [exp](src/js/legacy-core.js#L1492) (const) | Browser element or elements located by the indicated selector. `experiments.find(x=>x.id===document.getElementById("simulation_id").value)` |
| [target](src/js/legacy-core.js#L1493) (const) | `exp?.target&#124;&#124;{}` |
| [context](src/js/legacy-core.js#L1494) (let) | Targeting attributes supplied with a simulated request. `contextValues` |
| [box](src/js/legacy-core.js#L1499) (const) | Browser element or elements located by the indicated selector. `document.getElementById("simulation_context_fields")` |
| [customBox](src/js/legacy-core.js#L1500) (const) | Browser element or elements located by the indicated selector. `document.getElementById("simulation_context_custom")` |
| [customKeys](src/js/legacy-core.js#L1501) (const) | Items that match the shown filter. `[...new Set([...Object.keys(target).filter(k=>!DEFAULT_TARGETS.includes(k)), ...Object.keys(context).filter(k=>!DEF…` |

#### Callback at line 1492 in renderSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L1492) (Parameter) | Input supplied by the caller. `x` |

#### Callback at line 1501 in renderSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [k](src/js/legacy-core.js#L1501) (Parameter) | Input supplied by the caller. `k` |
| [k](src/js/legacy-core.js#L1501) (Parameter) | Input supplied by the caller. `k` |

#### Callback at line 1502 in renderSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L1502) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 1503 in renderSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [k](src/js/legacy-core.js#L1503) (Parameter) | Input supplied by the caller. `k` |

#### Callback at line 1504 in renderSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [i](src/js/legacy-core.js#L1504) (Parameter) | Input supplied by the caller. `i` |

#### simulationCustomRow

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/legacy-core.js#L1507) (Parameter) | Input supplied by the caller. `key=""` |
| [value](src/js/legacy-core.js#L1507) (Parameter) | Value being validated, displayed, or transformed. `value=""` |

#### addSimulationTarget

| Binding | How it gets its value |
| --- | --- |
| [box](src/js/legacy-core.js#L1512) (const) | Browser element or elements located by the indicated selector. `document.getElementById("simulation_context_custom")` |
| [inputs](src/js/legacy-core.js#L1514) (const) | Browser element or elements located by the indicated selector. `box.querySelectorAll(".sim-context-key")` |

#### removeSimulationTarget

| Binding | How it gets its value |
| --- | --- |
| [button](src/js/legacy-core.js#L1518) (Parameter) | Input supplied by the caller. `button` |

#### syncSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [context](src/js/legacy-core.js#L1523) (const) | Targeting attributes supplied with a simulated request. `{}` |
| [statusBox](src/js/legacy-core.js#L1531) (const) | Browser element or elements located by the indicated selector. `document.getElementById("context_match_status")` |
| [exp](src/js/legacy-core.js#L1532) (const) | Browser element or elements located by the indicated selector. `experiments.find(x=>x.id===document.getElementById("simulation_id").value)` |
| [matches](src/js/legacy-core.js#L1534) (const) | `AnalyticModelSDK._test.targetMatches(exp.target&#124;&#124;{},context)` |

#### Callback at line 1524 in syncSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [i](src/js/legacy-core.js#L1524) (Parameter) | Input supplied by the caller. `i` |

#### Callback at line 1525 in syncSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/legacy-core.js#L1525) (Parameter) | Current record being validated or rendered. `row` |
| [key](src/js/legacy-core.js#L1526) (const) | Browser element or elements located by the indicated selector. `row.querySelector(".sim-context-key")?.value.trim()` |
| [value](src/js/legacy-core.js#L1527) (const) | Value being validated, displayed, or transformed. `row.querySelector(".custom-context-value")?.value.trim() ?? ""` |

#### Callback at line 1532 in syncSimulationContext

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L1532) (Parameter) | Input supplied by the caller. `x` |

#### runSimulationTest

| Binding | How it gets its value |
| --- | --- |
| [type](src/js/legacy-core.js#L1539) (Parameter) | Input supplied by the caller. `type` |
| [id](src/js/legacy-core.js#L1539) (const) | Stable identifier or DOM element identifier in this scope. `{distribution:"run_distribution_btn",inspect:"inspect_btn",consistency:"consistency_btn"}[type]` |

#### Callback at line 1539 in runSimulationTest

| Binding | How it gets its value |
| --- | --- |
| [b](src/js/legacy-core.js#L1539) (Parameter) | Input supplied by the caller. `b` |

#### renderSimulationVisual

| Binding | How it gets its value |
| --- | --- |
| [type](src/js/legacy-core.js#L1540) (Parameter) | Input supplied by the caller. `type` |
| [data](src/js/legacy-core.js#L1540) (Parameter) | Input supplied by the caller. `data` |
| [box](src/js/legacy-core.js#L1540) (const) | Browser element or elements located by the indicated selector. `document.getElementById("simulation_visual_results")` |
| [entries](src/js/legacy-core.js#L1540) (const) | `Object.entries(data.actual)` |

#### Callback at line 1540 in renderSimulationVisual

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/legacy-core.js#L1540) (Parameter) | Name used for the current lookup or label. `[name,v]` |
| [v](src/js/legacy-core.js#L1540) (Parameter) | Input supplied by the caller. `[name,v]` |
| [name](src/js/legacy-core.js#L1540) (Parameter) | Name used for the current lookup or label. `[name,v]` |
| [v](src/js/legacy-core.js#L1540) (Parameter) | Input supplied by the caller. `[name,v]` |
| [modelIndex](src/js/legacy-core.js#L1540) (const) | `(data.expected&#124;&#124;[]).findIndex(x=>x.model===name)` |
| [color](src/js/legacy-core.js#L1540) (const) | `name==="__unassigned"?"#e5e7eb":MODEL_COLORS[Math.max(0,modelIndex)%MODEL_COLORS.length]` |
| [x](src/js/legacy-core.js#L1540) (Parameter) | Input supplied by the caller. `x` |

#### Callback at line 1540 in Callback at line 1540 in renderSimulationVisual

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L1540) (Parameter) | Input supplied by the caller. `x` |

#### updateAllocationVisual

| Binding | How it gets its value |
| --- | --- |
| [models](src/js/legacy-core.js#L1542) (const) | `currentModels()` |
| [total](src/js/legacy-core.js#L1543) (const) | Result built by combining the indicated collection. `models.reduce((s,m)=>s+(Number(m.percentage)&#124;&#124;0),0)` |
| [remaining](src/js/legacy-core.js#L1544) (const) | `Math.max(0,100-total)` |
| [scale](src/js/legacy-core.js#L1545) (const) | `total>100?100/total:1` |
| [segments](src/js/legacy-core.js#L1546) (const) | Items transformed by the shown mapping. `models.map((m,i)=>({ name:m.name, percentage:Math.max(0,Number(m.percentage)&#124;&#124;0), width:Math.max(0,Number…` |

#### Callback at line 1543 in updateAllocationVisual

| Binding | How it gets its value |
| --- | --- |
| [s](src/js/legacy-core.js#L1543) (Parameter) | Input supplied by the caller. `s` |
| [m](src/js/legacy-core.js#L1543) (Parameter) | Input supplied by the caller. `m` |

#### Callback at line 1546 in updateAllocationVisual

| Binding | How it gets its value |
| --- | --- |
| [m](src/js/legacy-core.js#L1546) (Parameter) | Input supplied by the caller. `m` |
| [i](src/js/legacy-core.js#L1546) (Parameter) | Input supplied by the caller. `i` |

#### Callback at line 1553 in updateAllocationVisual

| Binding | How it gets its value |
| --- | --- |
| [m](src/js/legacy-core.js#L1553) (Parameter) | Input supplied by the caller. `m` |

#### Callback at line 1556 in updateAllocationVisual

| Binding | How it gets its value |
| --- | --- |
| [m](src/js/legacy-core.js#L1556) (Parameter) | Input supplied by the caller. `m` |

#### hash

| Binding | How it gets its value |
| --- | --- |
| [s](src/js/legacy-core.js#L1559) (Parameter) | Input supplied by the caller. `s` |

#### distribution

| Binding | How it gets its value |
| --- | --- |
| [exp_data](src/js/legacy-core.js#L1566) (const) | Browser element or elements located by the indicated selector. `experiments.find( (exp_item) => exp_item.id === document.getElementById("simulation_id").value, )` |
| [user_total_number](src/js/legacy-core.js#L1569) (const) | Browser element or elements located by the indicated selector. `Number(document.getElementById("total_users").value)` |
| [user_distribution](src/js/legacy-core.js#L1579) (const) | `{}` |
| [user_unassigned](src/js/legacy-core.js#L1580) (let) | `0` |
| [i](src/js/legacy-core.js#L1582) (let) | `1` |
| [bucket_value](src/js/legacy-core.js#L1583) (const) | `AnalyticModelSDK._test.bucket( await hash(exp_data.id + ":sim_user_" + i), )` |
| [model_data](src/js/legacy-core.js#L1586) (const) | `AnalyticModelSDK._test.select(exp_data.models, bucket_value)` |
| [result](src/js/legacy-core.js#L1622) (const) | Browser element or elements located by the indicated selector. `JSON.parse(document.getElementById("simulation_output").textContent)` |

#### Callback at line 1567 in distribution

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L1567) (Parameter) | Input supplied by the caller. `exp_item` |

#### Callback at line 1581 in distribution

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L1581) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 1600 in distribution

| Binding | How it gets its value |
| --- | --- |
| [model_item](src/js/legacy-core.js#L1600) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 1607 in distribution

| Binding | How it gets its value |
| --- | --- |
| [total](src/js/legacy-core.js#L1607) (Parameter) | Input supplied by the caller. `total` |
| [model_item](src/js/legacy-core.js#L1607) (Parameter) | Input supplied by the caller. `model_item` |

#### Callback at line 1613 in distribution

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L1613) (Parameter) | Input supplied by the caller. `x` |

#### inspect

| Binding | How it gets its value |
| --- | --- |
| [exp_data](src/js/legacy-core.js#L1625) (const) | Browser element or elements located by the indicated selector. `experiments.find( (exp_item) => exp_item.id === document.getElementById("simulation_id").value, )` |
| [requestContext](src/js/legacy-core.js#L1633) (const) | Browser element or elements located by the indicated selector. `JSON.parse(document.getElementById("context").value &#124;&#124; "{}")` |
| [targetMatches](src/js/legacy-core.js#L1634) (const) | `AnalyticModelSDK._test.targetMatches(exp_data.target &#124;&#124; {}, requestContext)` |
| [hash_value](src/js/legacy-core.js#L1635) (let) | `null` |
| [bucket_value](src/js/legacy-core.js#L1635) (let) | `null` |
| [model_item](src/js/legacy-core.js#L1635) (let) | `null` |

#### Callback at line 1626 in inspect

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L1626) (Parameter) | Input supplied by the caller. `exp_item` |

#### consistency

| Binding | How it gets its value |
| --- | --- |
| [exp_data](src/js/legacy-core.js#L1659) (const) | Browser element or elements located by the indicated selector. `experiments.find( (exp_item) => exp_item.id === document.getElementById("simulation_id").value, )` |
| [consistency_data](src/js/legacy-core.js#L1666) (const) | `[]` |
| [i](src/js/legacy-core.js#L1667) (let) | `0` |
| [hash_value](src/js/legacy-core.js#L1668) (const) | Browser element or elements located by the indicated selector. `await hash( exp_data.id + ":" + document.getElementById("simulation_user_id").value, )` |

#### Callback at line 1660 in consistency

| Binding | How it gets its value |
| --- | --- |
| [exp_item](src/js/legacy-core.js#L1660) (Parameter) | Input supplied by the caller. `exp_item` |

#### Callback at line 1675 in consistency

| Binding | How it gets its value |
| --- | --- |
| [x](src/js/legacy-core.js#L1675) (Parameter) | Input supplied by the caller. `x` |

### [src/js/pages/configuration.js](src/js/pages/configuration.js)

#### Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/pages/configuration.js#L3) (var) | Name used for the current lookup or label. `getRouteName()` |
| [draftRecord](src/js/pages/configuration.js#L4) (var) | `null` |
| [originalSnapshot](src/js/pages/configuration.js#L5) (var) | `null` |
| [isNewDraft](src/js/pages/configuration.js#L6) (var) | `false` |
| [pendingNavigation](src/js/pages/configuration.js#L7) (var) | `null` |
| [bypassGuard](src/js/pages/configuration.js#L8) (var) | `false` |

#### currentData

| Binding | How it gets its value |
| --- | --- |
| [base](src/js/pages/configuration.js#L11) (var) | `cloneData(draftRecord && draftRecord.data &#124;&#124; originalSnapshot &#124;&#124; {})` |
| [collected](src/js/pages/configuration.js#L12) (var) | `collectExpData()` |
| [oldModels](src/js/pages/configuration.js#L13) (var) | `Array.isArray(base.models) ? base.models : []` |
| [oldEvents](src/js/pages/configuration.js#L18) (var) | `base.events &#124;&#124; {}` |

#### Callback at line 14 in currentData

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/pages/configuration.js#L14) (Parameter) | Model name or model row. `model` |
| [oldModel](src/js/pages/configuration.js#L15) (var) | First matching item from the indicated collection. `oldModels.find(function (item) { return item.name === model.name; }) &#124;&#124; {}` |

#### Callback at line 15 in Callback at line 14 in currentData

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/configuration.js#L15) (Parameter) | Input supplied by the caller. `item` |

#### Callback at line 19 in currentData

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/pages/configuration.js#L19) (Parameter) | Input supplied by the caller. `key` |
| [oldEvent](src/js/pages/configuration.js#L20) (var) | `oldEvents[key] &#124;&#124; {}` |
| [newEvent](src/js/pages/configuration.js#L21) (var) | `collected.events[key] &#124;&#124; {}` |
| [oldEventModels](src/js/pages/configuration.js#L23) (var) | `oldEvent.models &#124;&#124; {}` |
| [mergedEvent](src/js/pages/configuration.js#L28) (var) | `Object.assign({}, oldEvent, newEvent)` |

#### Callback at line 24 in Callback at line 19 in currentData

| Binding | How it gets its value |
| --- | --- |
| [modelName](src/js/pages/configuration.js#L24) (Parameter) | Input supplied by the caller. `modelName` |

#### isDirty

| Binding | How it gets its value |
| --- | --- |
| [_](src/js/pages/configuration.js#L38) (Caught error) | Exception from the enclosing try block. |

#### Callback at line 42 in updateUnloadGuard

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/pages/configuration.js#L42) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### showUnsavedModal

| Binding | How it gets its value |
| --- | --- |
| [destination](src/js/pages/configuration.js#L49) (Parameter) | Input supplied by the caller. `destination` |
| [modal](src/js/pages/configuration.js#L51) (var) | Browser element or elements located by the indicated selector. `document.getElementById("unsaved_modal")` |

#### initGuard

| Binding | How it gets its value |
| --- | --- |
| [stay](src/js/pages/configuration.js#L62) (var) | Browser element or elements located by the indicated selector. `document.getElementById("stay_editing_btn")` |
| [discard](src/js/pages/configuration.js#L63) (var) | Browser element or elements located by the indicated selector. `document.getElementById("discard_changes_btn")` |

#### Callback at line 72 in initGuard

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/pages/configuration.js#L72) (Parameter) | Browser event or placement configuration in this scope. `event` |
| [anchor](src/js/pages/configuration.js#L73) (var) | `event.target.closest("a[href]")` |

#### showExperimentStatus

| Binding | How it gets its value |
| --- | --- |
| [data](src/js/pages/configuration.js#L81) (Parameter) | Input supplied by the caller. `data` |
| [isTemp](src/js/pages/configuration.js#L81) (Parameter) | Input supplied by the caller. `isTemp` |
| [status](src/js/pages/configuration.js#L82) (var) | Browser element or elements located by the indicated selector. `document.getElementById("detail_status")` |

#### showDetailTab

| Binding | How it gets its value |
| --- | --- |
| [tab](src/js/pages/configuration.js#L93) (Parameter) | Input supplied by the caller. `tab` |

#### saveExperiment

| Binding | How it gets its value |
| --- | --- |
| [data](src/js/pages/configuration.js#L105) (var) | `currentData()` |
| [parts](src/js/pages/configuration.js#L111) (var) | Items transformed by the shown mapping. `normalizeVersion(originalSnapshot.version).split(".").map(Number)` |
| [kind](src/js/pages/configuration.js#L117) (var) | `isNewDraft ? "create" : (draftRecord.kind === "create" ? "create" : "update")` |
| [baseName](src/js/pages/configuration.js#L118) (var) | Original name used to match a TEMP edit. `isNewDraft ? null : (draftRecord.baseName &#124;&#124; name)` |
| [error](src/js/pages/configuration.js#L125) (Caught error) | Error caught by the surrounding handler. |

#### boot

| Binding | How it gets its value |
| --- | --- |
| [cdnExperiments](src/js/pages/configuration.js#L134) (var) | `[]` |
| [cdnError](src/js/pages/configuration.js#L136) (Caught error) | Failure from reading published experiment settings. |
| [storedDraft](src/js/pages/configuration.js#L139) (var) | `TempWorkspace.getDraft(name)` |
| [data](src/js/pages/configuration.js#L140) (var) | Value assigned later by the surrounding control flow. |
| [existing](src/js/pages/configuration.js#L150) (var) | First matching item from the indicated collection. `experiments.find(function (item) { return String(item.name).toLowerCase() === String(name).toLowerCase(); })` |
| [simulationLink](src/js/pages/configuration.js#L177) (var) | Browser element or elements located by the indicated selector. `document.getElementById("open_simulation_link")` |
| [error](src/js/pages/configuration.js#L191) (Caught error) | Error caught by the surrounding handler. |

#### Callback at line 150 in boot

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/configuration.js#L150) (Parameter) | Input supplied by the caller. `item` |

#### Callback at line 181 in boot

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/pages/configuration.js#L181) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### Callback at line 184 in boot

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/pages/configuration.js#L184) (Parameter) | Browser event or placement configuration in this scope. `event` |

#### Callback at line 187 in boot

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/pages/configuration.js#L187) (Parameter) | Browser event or placement configuration in this scope. `event` |

### [src/js/pages/main.js](src/js/pages/main.js)

#### loadSavedExperiments

| Binding | How it gets its value |
| --- | --- |
| [cdnExperiments](src/js/pages/main.js#L5) (var) | `[]` |
| [cdnError](src/js/pages/main.js#L6) (var) | Failure from reading published experiment settings. `null` |
| [error](src/js/pages/main.js#L9) (Caught error) | Error caught by the surrounding handler. |
| [rows](src/js/pages/main.js#L18) (var) | Browser element or elements located by the indicated selector. `document.getElementById("experiment_rows")` |
| [error](src/js/pages/main.js#L23) (Caught error) | Error caught by the surrounding handler. |
| [errorRows](src/js/pages/main.js#L25) (var) | Browser element or elements located by the indicated selector. `document.getElementById("experiment_rows")` |

#### makeUniqueName

| Binding | How it gets its value |
| --- | --- |
| [prefix](src/js/pages/main.js#L30) (Parameter) | Input supplied by the caller. `prefix` |
| [suffix](src/js/pages/main.js#L31) (var) | `String(Date.now()).slice(-6)` |
| [candidate](src/js/pages/main.js#L32) (var) | `(prefix + suffix).slice(0, 16)` |
| [counter](src/js/pages/main.js#L33) (var) | `1` |

#### Callback at line 34 in makeUniqueName

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/main.js#L34) (Parameter) | Input supplied by the caller. `item` |

#### newExperiment

| Binding | How it gets its value |
| --- | --- |
| [timestamp](src/js/pages/main.js#L42) (var) | `Date.now()` |
| [draft](src/js/pages/main.js#L43) (var) | `{ schema_version: 2, id: "experiment_" + timestamp, name: makeUniqueName("NewExp"), version: "1.0", status: "draft"…` |

#### duplicateExperiment

| Binding | How it gets its value |
| --- | --- |
| [experimentName](src/js/pages/main.js#L57) (Parameter) | Input supplied by the caller. `experimentName` |
| [source](src/js/pages/main.js#L58) (var) | First matching item from the indicated collection. `experiments.find(function (item) { return item.name === experimentName; })` |
| [draft](src/js/pages/main.js#L60) (var) | `cloneData(TempWorkspace.cleanForExport(source))` |
| [base](src/js/pages/main.js#L62) (var) | `String(source.name &#124;&#124; "Experiment").slice(0, 8) + "Copy"` |

#### Callback at line 58 in duplicateExperiment

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/main.js#L58) (Parameter) | Input supplied by the caller. `item` |

#### openExperiment

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/pages/main.js#L70) (Parameter) | Name used for the current lookup or label. `name` |
| [tab](src/js/pages/main.js#L70) (Parameter) | Input supplied by the caller. `tab` |
| [experiment](src/js/pages/main.js#L71) (var) | Experiment configuration or report metadata. `experiments.find(function (item) { return item.name === name; })` |

#### Callback at line 71 in openExperiment

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/main.js#L71) (Parameter) | Input supplied by the caller. `item` |

#### setExperimentStatus

| Binding | How it gets its value |
| --- | --- |
| [experimentName](src/js/pages/main.js#L76) (Parameter) | Input supplied by the caller. `experimentName` |
| [status](src/js/pages/main.js#L76) (Parameter) | Input supplied by the caller. `status` |
| [statusSelect](src/js/pages/main.js#L76) (Parameter) | Input supplied by the caller. `statusSelect` |
| [current](src/js/pages/main.js#L77) (var) | First matching item from the indicated collection. `experiments.find(function (item) { return item.name === experimentName; })` |
| [updated](src/js/pages/main.js#L90) (var) | `cloneData(current)` |
| [saved](src/js/pages/main.js#L93) (var) | `TempWorkspace.save(updated, current.__workspaceKind, current.__workspaceBaseName &#124;&#124; current.name)` |
| [error](src/js/pages/main.js#L97) (Caught error) | Error caught by the surrounding handler. |

#### Callback at line 77 in setExperimentStatus

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/main.js#L77) (Parameter) | Input supplied by the caller. `item` |

#### Callback at line 94 in setExperimentStatus

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/main.js#L94) (Parameter) | Input supplied by the caller. `item` |

#### Callback at line 116 in Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/pages/main.js#L116) (Parameter) | Browser event or placement configuration in this scope. `event` |

### [src/js/pages/monitoring.js](src/js/pages/monitoring.js)

#### Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [colors](src/js/pages/monitoring.js#L4) (const) | `["#334155", "#0f766e", "#2563eb", "#c0841a"]` |
| [counts](src/js/pages/monitoring.js#L5) (const) | Count object or count formatter in this scope. `new Intl.NumberFormat("en-US")` |
| [dates](src/js/pages/monitoring.js#L6) (const) | `new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })` |
| [element](src/js/pages/monitoring.js#L7) (const) | Browser element or elements located by the indicated selector. `(id) => document.getElementById(id)` |
| [dayMilliseconds](src/js/pages/monitoring.js#L8) (const) | `86400000` |
| [jakartaCalendar](src/js/pages/monitoring.js#L9) (const) | `new Intl.DateTimeFormat("en", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Jakarta" })` |
| [periodDate](src/js/pages/monitoring.js#L12) (const) | `new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" })` |
| [ctrDate](src/js/pages/monitoring.js#L13) (const) | `new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" })` |
| [ctrHour](src/js/pages/monitoring.js#L14) (const) | `new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "…` |
| [percent](src/js/pages/monitoring.js#L17) (const) | Format a rate with two decimal places and show a dash for an unavailable rate. `(value) => value === null ? "—" : value.toFixed(2) + "%"` |
| [signed](src/js/pages/monitoring.js#L18) (const) | Format a signed difference or lift with the requested unit. `(value, unit) => value === null ? "—" : &#96;${value >= 0.005 ? "+" : ""}${(Math.abs(value) < 0.005 ? 0 : value).to…` |
| [escape](src/js/pages/monitoring.js#L19) (const) | Encode report labels for use in browser markup. `(value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'…` |
| [experiments](src/js/pages/monitoring.js#L21) (let) | Collection of experiments used by this scope. |
| [currentReport](src/js/pages/monitoring.js#L22) (let) | Value assigned later by the surrounding control flow. |
| [request](src/js/pages/monitoring.js#L23) (let) | Request implementation or current refresh counter in this scope. `0` |
| [trendConfigs](src/js/pages/monitoring.js#L24) (const) | `new Map()` |
| [activeChart](src/js/pages/monitoring.js#L25) (let) | Value assigned later by the surrounding control flow. |
| [trendByPanel](src/js/pages/monitoring.js#L26) (const) | `{ "bucketing-panel": "allocation-trend", "engagement-panel": "ctr-trend" }` |
| [tabs](src/js/pages/monitoring.js#L266) (const) | Browser element or elements located by the indicated selector. `Array.from(document.querySelectorAll(".monitoring-tabs [role=tab]"))` |

#### element

| Binding | How it gets its value |
| --- | --- |
| [id](src/js/pages/monitoring.js#L7) (Parameter) | Stable identifier or DOM element identifier in this scope. `id` |

#### percent

| Binding | How it gets its value |
| --- | --- |
| [value](src/js/pages/monitoring.js#L17) (Parameter) | Value being validated, displayed, or transformed. `value` |

#### signed

| Binding | How it gets its value |
| --- | --- |
| [value](src/js/pages/monitoring.js#L18) (Parameter) | Value being validated, displayed, or transformed. `value` |
| [unit](src/js/pages/monitoring.js#L18) (Parameter) | Input supplied by the caller. `unit` |

#### escape

| Binding | How it gets its value |
| --- | --- |
| [value](src/js/pages/monitoring.js#L19) (Parameter) | Value being validated, displayed, or transformed. `value` |

#### Callback at line 19 in escape

| Binding | How it gets its value |
| --- | --- |
| [char](src/js/pages/monitoring.js#L19) (Parameter) | Input supplied by the caller. `char` |

#### modelLabel

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/pages/monitoring.js#L28) (Parameter) | Model name or model row. `model` |

#### renderAllocation

| Binding | How it gets its value |
| --- | --- |
| [rows](src/js/pages/monitoring.js#L32) (Parameter) | Input supplied by the caller. `rows` |
| [label](src/js/pages/monitoring.js#L32) (Parameter) | Input supplied by the caller. `label` |

#### Callback at line 34 in renderAllocation

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/pages/monitoring.js#L34) (Parameter) | Name used for the current lookup or label. `[name, key]` |
| [key](src/js/pages/monitoring.js#L34) (Parameter) | Input supplied by the caller. `[name, key]` |

#### Callback at line 35 in Callback at line 34 in renderAllocation

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/pages/monitoring.js#L35) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 37 in renderAllocation

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/pages/monitoring.js#L37) (Parameter) | Current record being validated or rendered. `row` |
| [model](src/js/pages/monitoring.js#L38) (const) | Model name or model row. `label(row.model)` |

#### mountVisibleTrend

| Binding | How it gets its value |
| --- | --- |
| [panel](src/js/pages/monitoring.js#L51) (const) | First matching item from the indicated collection. `tabs.find((tab) => tab.getAttribute("aria-selected") === "true")?.getAttribute("aria-controls")` |
| [id](src/js/pages/monitoring.js#L52) (const) | Stable identifier or DOM element identifier in this scope. `trendByPanel[panel]` |
| [config](src/js/pages/monitoring.js#L53) (const) | `trendConfigs.get(id)` |
| [canvas](src/js/pages/monitoring.js#L57) (const) | `element(&#96;${id}-chart&#96;)` |
| [frame](src/js/pages/monitoring.js#L58) (const) | `canvas.parentElement` |
| [fallback](src/js/pages/monitoring.js#L59) (const) | `element(&#96;${id}-fallback&#96;)` |

#### Callback at line 51 in mountVisibleTrend

| Binding | How it gets its value |
| --- | --- |
| [tab](src/js/pages/monitoring.js#L51) (Parameter) | Input supplied by the caller. `tab` |

#### renderTrend

| Binding | How it gets its value |
| --- | --- |
| [id](src/js/pages/monitoring.js#L73) (Parameter) | Stable identifier or DOM element identifier in this scope. `id` |
| [labels](src/js/pages/monitoring.js#L73) (Parameter) | Input supplied by the caller. `labels` |
| [variants](src/js/pages/monitoring.js#L73) (Parameter) | Input supplied by the caller. `variants` |
| [series](src/js/pages/monitoring.js#L73) (Parameter) | Input supplied by the caller. `series` |
| [showTargets](src/js/pages/monitoring.js#L73) (Parameter) | Input supplied by the caller. `{ showTargets = false, hourly = false } = {}` |
| [hourly](src/js/pages/monitoring.js#L73) (Parameter) | Input supplied by the caller. `{ showTargets = false, hourly = false } = {}` |
| [datasets](src/js/pages/monitoring.js#L74) (const) | Items transformed by the shown mapping. `variants.map((model, index) => ({ label: model.name, data: series[index], borderColor: model.color, backgroundColor…` |
| [table](src/js/pages/monitoring.js#L125) (const) | `element(id)` |
| [wasOpen](src/js/pages/monitoring.js#L126) (const) | Browser element or elements located by the indicated selector. `table.querySelector("details")?.open` |

#### Callback at line 74 in renderTrend

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/pages/monitoring.js#L74) (Parameter) | Model name or model row. `model` |
| [index](src/js/pages/monitoring.js#L74) (Parameter) | Input supplied by the caller. `index` |

#### Callback at line 87 in renderTrend

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/pages/monitoring.js#L87) (Parameter) | Model name or model row. `model` |

#### callback

| Binding | How it gets its value |
| --- | --- |
| [value](src/js/pages/monitoring.js#L112) (Parameter) | Value being validated, displayed, or transformed. `value` |

#### filter

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/monitoring.js#L116) (Parameter) | Input supplied by the caller. `item` |
| [item](src/js/pages/monitoring.js#L118) (Parameter) | Input supplied by the caller. `item` |

#### label

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/monitoring.js#L119) (Parameter) | Input supplied by the caller. `item` |
| [name](src/js/pages/monitoring.js#L248) (Parameter) | Name used for the current lookup or label. `name` |

#### Callback at line 128 in renderTrend

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/pages/monitoring.js#L128) (Parameter) | Model name or model row. `model` |

#### Callback at line 129 in renderTrend

| Binding | How it gets its value |
| --- | --- |
| [label](src/js/pages/monitoring.js#L129) (Parameter) | Input supplied by the caller. `label` |
| [index](src/js/pages/monitoring.js#L129) (Parameter) | Input supplied by the caller. `index` |

#### Callback at line 129 in Callback at line 129 in renderTrend

| Binding | How it gets its value |
| --- | --- |
| [values](src/js/pages/monitoring.js#L129) (Parameter) | Input supplied by the caller. `values` |

#### renderSummary

| Binding | How it gets its value |
| --- | --- |
| [summary](src/js/pages/monitoring.js#L134) (Parameter) | Dashboard KPI values or an import summary in this scope. `summary` |
| [baseline](src/js/pages/monitoring.js#L134) (Parameter) | Comparison model metadata or its rate. `baseline` |
| [label](src/js/pages/monitoring.js#L134) (Parameter) | Input supplied by the caller. `label` |
| [gap](src/js/pages/monitoring.js#L140) (const) | `summary.largestGap` |
| [leaders](src/js/pages/monitoring.js#L144) (const) | `summary.ctrLeaders` |
| [leader](src/js/pages/monitoring.js#L145) (const) | First matching item from the indicated collection. `summary.models.find((row) => row.model === leaders[0])` |
| [lift](src/js/pages/monitoring.js#L146) (const) | `leader?.ctrLift` |

#### Callback at line 145 in renderSummary

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/pages/monitoring.js#L145) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 153 in renderSummary

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/pages/monitoring.js#L153) (Parameter) | Current record being validated or rendered. `row` |
| [isBaseline](src/js/pages/monitoring.js#L154) (const) | `row.model === baseline?.model` |

#### trendSeries

| Binding | How it gets its value |
| --- | --- |
| [days](src/js/pages/monitoring.js#L162) (Parameter) | Input supplied by the caller. `days` |
| [variants](src/js/pages/monitoring.js#L162) (Parameter) | Input supplied by the caller. `variants` |

#### Callback at line 163 in trendSeries

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/pages/monitoring.js#L163) (Parameter) | Name used for the current lookup or label. `{ name }` |

#### Callback at line 163 in Callback at line 163 in trendSeries

| Binding | How it gets its value |
| --- | --- |
| [day](src/js/pages/monitoring.js#L163) (Parameter) | Input supplied by the caller. `day` |

#### Callback at line 164 in Callback at line 163 in Callback at line 163 in trendSeries

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/pages/monitoring.js#L164) (Parameter) | Model name or model row. `{ model }` |

#### renderPlacements

| Binding | How it gets its value |
| --- | --- |
| [engagement](src/js/pages/monitoring.js#L167) (Parameter) | Input supplied by the caller. `engagement` |
| [label](src/js/pages/monitoring.js#L167) (Parameter) | Input supplied by the caller. `label` |
| [selected](src/js/pages/monitoring.js#L168) (const) | `element("monitoring-placement").value &#124;&#124; null` |
| [rows](src/js/pages/monitoring.js#L169) (const) | Items that match the shown filter. `engagement.placements.filter(({ eventKey }) => selected === null &#124;&#124; eventKey === selected)` |

#### Callback at line 169 in renderPlacements

| Binding | How it gets its value |
| --- | --- |
| [eventKey](src/js/pages/monitoring.js#L169) (Parameter) | Placement key. `{ eventKey }` |

#### Callback at line 170 in renderPlacements

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/pages/monitoring.js#L170) (Parameter) | Current record being validated or rendered. `row` |

#### renderCtrTrend

| Binding | How it gets its value |
| --- | --- |
| [engagement](src/js/pages/monitoring.js#L177) (Parameter) | Input supplied by the caller. `engagement` |
| [variants](src/js/pages/monitoring.js#L177) (Parameter) | Input supplied by the caller. `variants` |
| [selected](src/js/pages/monitoring.js#L178) (const) | `element("monitoring-placement").value &#124;&#124; null` |
| [granularity](src/js/pages/monitoring.js#L179) (const) | Selected daily or hourly resolution. `element("ctr-granularity").value` |
| [hourly](src/js/pages/monitoring.js#L180) (const) | `granularity === "hourly"` |
| [points](src/js/pages/monitoring.js#L181) (const) | First matching item from the indicated collection. `engagement.ctrTrends.find(({ eventKey }) => eventKey === selected)[granularity]` |
| [formatter](src/js/pages/monitoring.js#L189) (const) | `hourly ? ctrHour : ctrDate` |
| [labels](src/js/pages/monitoring.js#L190) (const) | Items transformed by the shown mapping. `points.map(({ bucketStart }) => formatter.format(new Date(bucketStart)))` |

#### Callback at line 181 in renderCtrTrend

| Binding | How it gets its value |
| --- | --- |
| [eventKey](src/js/pages/monitoring.js#L181) (Parameter) | Placement key. `{ eventKey }` |

#### Callback at line 190 in renderCtrTrend

| Binding | How it gets its value |
| --- | --- |
| [bucketStart](src/js/pages/monitoring.js#L190) (Parameter) | Input supplied by the caller. `{ bucketStart }` |

#### renderReport

| Binding | How it gets its value |
| --- | --- |
| [report](src/js/pages/monitoring.js#L194) (Parameter) | Published aggregate data or the browser view model. `report` |
| [variants](src/js/pages/monitoring.js#L194) (Parameter) | Input supplied by the caller. `variants` |
| [label](src/js/pages/monitoring.js#L194) (Parameter) | Input supplied by the caller. `label` |
| [experiment](src/js/pages/monitoring.js#L195) (const) | Experiment configuration or report metadata. `report` |
| [provenance](src/js/pages/monitoring.js#L195) (const) | `report` |
| [summary](src/js/pages/monitoring.js#L195) (const) | Dashboard KPI values or an import summary in this scope. `report` |
| [bucketing](src/js/pages/monitoring.js#L195) (const) | `report` |
| [engagement](src/js/pages/monitoring.js#L195) (const) | `report` |
| [visitorDays](src/js/pages/monitoring.js#L196) (const) | `report.audienceUnit === "visitor-days"` |
| [allocationPoints](src/js/pages/monitoring.js#L204) (const) | `bucketing.dailyShare` |
| [labels](src/js/pages/monitoring.js#L205) (const) | Items transformed by the shown mapping. `allocationPoints.map(({ date }) => dates.format(new Date(date)))` |

#### Callback at line 197 in renderReport

| Binding | How it gets its value |
| --- | --- |
| [node](src/js/pages/monitoring.js#L197) (Parameter) | Input supplied by the caller. `node` |

#### Callback at line 205 in renderReport

| Binding | How it gets its value |
| --- | --- |
| [date](src/js/pages/monitoring.js#L205) (Parameter) | Calendar date for the current row or report. `{ date }` |

#### setState

| Binding | How it gets its value |
| --- | --- |
| [state](src/js/pages/monitoring.js#L211) (Parameter) | Input supplied by the caller. `state` |
| [message](src/js/pages/monitoring.js#L211) (Parameter) | Input supplied by the caller. `message = ""` |
| [period](src/js/pages/monitoring.js#L211) (Parameter) | Inclusive report date bounds. `period = null` |
| [ready](src/js/pages/monitoring.js#L212) (const) | `state === "ready"` |
| [periodLabel](src/js/pages/monitoring.js#L217) (const) | `element("monitoring-period")` |

#### refresh

| Binding | How it gets its value |
| --- | --- |
| [id](src/js/pages/monitoring.js#L227) (const) | Stable identifier or DOM element identifier in this scope. `++request` |
| [period](src/js/pages/monitoring.js#L231) (const) | Inclusive report date bounds. `selectedPeriod()` |
| [experiment](src/js/pages/monitoring.js#L237) (const) | Experiment configuration or report metadata. `experiments[Number(element("monitoring-experiment").value)]` |
| [report](src/js/pages/monitoring.js#L239) (const) | Published aggregate data or the browser view model. `await window.MonitoringService.getMonitoring({ experimentName: experiment.name, version: experiment.version, ...per…` |
| [variants](src/js/pages/monitoring.js#L247) (const) | Items transformed by the shown mapping. `report.experiment.models.map((model, index) => ({ ...model, color: colors[index % colors.length] }))` |
| [label](src/js/pages/monitoring.js#L248) (const) | Find the display settings associated with a model name. `(name) => variants.find((model) => model.name === name)` |
| [placement](src/js/pages/monitoring.js#L249) (const) | `element("monitoring-placement")` |
| [selected](src/js/pages/monitoring.js#L250) (const) | `placement.value` |
| [selectedDays](src/js/pages/monitoring.js#L256) (const) | `(Date.parse(period.endDate) - Date.parse(period.startDate)) / 86400000 + 1` |
| [coverage](src/js/pages/monitoring.js#L257) (const) | `report.coverageDays === selectedDays ? "" : &#96;Showing data for ${report.coverageDays} of ${selectedDays} selecte…` |

#### Callback at line 247 in refresh

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/pages/monitoring.js#L247) (Parameter) | Model name or model row. `model` |
| [index](src/js/pages/monitoring.js#L247) (Parameter) | Input supplied by the caller. `index` |

#### Callback at line 248 in label

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/pages/monitoring.js#L248) (Parameter) | Model name or model row. `model` |

#### Callback at line 252 in refresh

| Binding | How it gets its value |
| --- | --- |
| [key](src/js/pages/monitoring.js#L252) (Parameter) | Input supplied by the caller. `key` |

#### selectTab

| Binding | How it gets its value |
| --- | --- |
| [selected](src/js/pages/monitoring.js#L267) (Parameter) | Input supplied by the caller. `selected` |

#### Callback at line 270 in selectTab

| Binding | How it gets its value |
| --- | --- |
| [tab](src/js/pages/monitoring.js#L270) (Parameter) | Input supplied by the caller. `tab` |
| [active](src/js/pages/monitoring.js#L271) (const) | `tab === selected` |

#### Callback at line 279 in Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [tab](src/js/pages/monitoring.js#L279) (Parameter) | Input supplied by the caller. `tab` |
| [index](src/js/pages/monitoring.js#L279) (Parameter) | Input supplied by the caller. `index` |

#### Callback at line 281 in Callback at line 279 in Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [event](src/js/pages/monitoring.js#L281) (Parameter) | Browser event or placement configuration in this scope. `event` |
| [targets](src/js/pages/monitoring.js#L282) (const) | `{ ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.len…` |
| [next](src/js/pages/monitoring.js#L288) (const) | `tabs[targets[event.key]]` |

#### presetPeriod

| Binding | How it gets its value |
| --- | --- |
| [days](src/js/pages/monitoring.js#L294) (Parameter) | Input supplied by the caller. `days` |
| [parts](src/js/pages/monitoring.js#L295) (const) | Items transformed by the shown mapping. `Object.fromEntries(jakartaCalendar.formatToParts(new Date()).map(({ type, value }) => [type, value]))` |
| [endDate](src/js/pages/monitoring.js#L296) (const) | `&#96;${parts.year}-${parts.month}-${parts.day}&#96;` |
| [startDate](src/js/pages/monitoring.js#L297) (const) | `new Date(Date.parse(endDate) - (days - 1) * dayMilliseconds).toISOString().slice(0, 10)` |

#### Callback at line 295 in presetPeriod

| Binding | How it gets its value |
| --- | --- |
| [type](src/js/pages/monitoring.js#L295) (Parameter) | Input supplied by the caller. `{ type, value }` |
| [value](src/js/pages/monitoring.js#L295) (Parameter) | Value being validated, displayed, or transformed. `{ type, value }` |

#### selectedPeriod

| Binding | How it gets its value |
| --- | --- |
| [range](src/js/pages/monitoring.js#L302) (const) | `element("monitoring-range").value` |
| [startDate](src/js/pages/monitoring.js#L305) (const) | `element("monitoring-start-date").value` |
| [endDate](src/js/pages/monitoring.js#L306) (const) | `element("monitoring-end-date").value` |

#### updateRangeInputs

| Binding | How it gets its value |
| --- | --- |
| [custom](src/js/pages/monitoring.js#L312) (const) | `element("monitoring-range").value === "custom"` |
| [startDate](src/js/pages/monitoring.js#L315) (const) | `presetPeriod(1)` |
| [endDate](src/js/pages/monitoring.js#L315) (const) | `presetPeriod(1)` |

#### Callback at line 329 in init

| Binding | How it gets its value |
| --- | --- |
| [experiment](src/js/pages/monitoring.js#L329) (Parameter) | Experiment configuration or report metadata. `experiment` |
| [index](src/js/pages/monitoring.js#L329) (Parameter) | Input supplied by the caller. `index` |

### [src/js/pages/simulation.js](src/js/pages/simulation.js)

#### boot

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/pages/simulation.js#L4) (var) | Name used for the current lookup or label. `getRouteName()` |
| [cdnExperiments](src/js/pages/simulation.js#L6) (var) | `[]` |
| [cdnError](src/js/pages/simulation.js#L8) (Caught error) | Failure from reading published experiment settings. |
| [exp](src/js/pages/simulation.js#L10) (var) | First matching item from the indicated collection. `experiments.find(function (item) { return String(item.name).toLowerCase() === String(name).toLowerCase(); })` |
| [error](src/js/pages/simulation.js#L23) (Caught error) | Error caught by the surrounding handler. |

#### Callback at line 10 in boot

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/pages/simulation.js#L10) (Parameter) | Input supplied by the caller. `item` |

### [src/js/services/monitoringService.js](src/js/services/monitoringService.js)

#### Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [sum](src/js/services/monitoringService.js#L4) (const) | Add the specified numeric field across a collection of rows. `(rows, key) => rows.reduce((total, row) => total + row[key], 0)` |
| [millisecondsPerDay](src/js/services/monitoringService.js#L5) (const) | `86400000` |
| [experimentRequest](src/js/services/monitoringService.js#L23) (let) | Value assigned later by the surrounding control flow. |
| [apiProvider](src/js/services/monitoringService.js#L25) (const) | `{ label: "Elasticsearch", listExperiments() { experimentRequest ??= fetchMonitoring("/api/monitoring/experiments").…` |

#### sum

| Binding | How it gets its value |
| --- | --- |
| [rows](src/js/services/monitoringService.js#L4) (Parameter) | Input supplied by the caller. `rows` |
| [key](src/js/services/monitoringService.js#L4) (Parameter) | Input supplied by the caller. `key` |

#### Callback at line 4 in sum

| Binding | How it gets its value |
| --- | --- |
| [total](src/js/services/monitoringService.js#L4) (Parameter) | Input supplied by the caller. `total` |
| [row](src/js/services/monitoringService.js#L4) (Parameter) | Current record being validated or rendered. `row` |

#### isValidPeriod

| Binding | How it gets its value |
| --- | --- |
| [startDate](src/js/services/monitoringService.js#L7) (Parameter) | Input supplied by the caller. `{ startDate, endDate }` |
| [endDate](src/js/services/monitoringService.js#L7) (Parameter) | Input supplied by the caller. `{ startDate, endDate }` |
| [start](src/js/services/monitoringService.js#L9) (const) | `Date.parse(startDate)` |
| [end](src/js/services/monitoringService.js#L10) (const) | `Date.parse(endDate)` |

#### Callback at line 8 in isValidPeriod

| Binding | How it gets its value |
| --- | --- |
| [date](src/js/services/monitoringService.js#L8) (Parameter) | Calendar date for the current row or report. `date` |

#### fetchMonitoring

| Binding | How it gets its value |
| --- | --- |
| [path](src/js/services/monitoringService.js#L17) (Parameter) | Input supplied by the caller. `path` |
| [response](src/js/services/monitoringService.js#L18) (const) | HTTP response returned by the server. `await fetch(path)` |

#### Callback at line 28 in listExperiments

| Binding | How it gets its value |
| --- | --- |
| [error](src/js/services/monitoringService.js#L28) (Parameter) | Error caught by the surrounding handler. `error` |

#### getCounts

| Binding | How it gets its value |
| --- | --- |
| [experimentName](src/js/services/monitoringService.js#L34) (Parameter) | Input supplied by the caller. `{ experimentName, version, startDate, endDate }` |
| [version](src/js/services/monitoringService.js#L34) (Parameter) | Input supplied by the caller. `{ experimentName, version, startDate, endDate }` |
| [startDate](src/js/services/monitoringService.js#L34) (Parameter) | Input supplied by the caller. `{ experimentName, version, startDate, endDate }` |
| [endDate](src/js/services/monitoringService.js#L34) (Parameter) | Input supplied by the caller. `{ experimentName, version, startDate, endDate }` |
| [query](src/js/services/monitoringService.js#L35) (const) | Filter values sent to the monitoring backend. `new URLSearchParams({ experimentName, version, startDate, endDate })` |

#### rate

| Binding | How it gets its value |
| --- | --- |
| [numerator](src/js/services/monitoringService.js#L110) (Parameter) | Number of events or users in the rate numerator. `numerator` |
| [denominator](src/js/services/monitoringService.js#L110) (Parameter) | Eligible count used to compute the rate. `denominator` |

#### lift

| Binding | How it gets its value |
| --- | --- |
| [metric](src/js/services/monitoringService.js#L114) (Parameter) | Input supplied by the caller. `metric` |
| [baseline](src/js/services/monitoringService.js#L114) (Parameter) | Comparison model metadata or its rate. `baseline` |

#### summarize

| Binding | How it gets its value |
| --- | --- |
| [experiment](src/js/services/monitoringService.js#L118) (Parameter) | Experiment configuration or report metadata. `experiment` |
| [counts](src/js/services/monitoringService.js#L118) (Parameter) | Count object or count formatter in this scope. `counts` |
| [allocation](src/js/services/monitoringService.js#L118) (Parameter) | Input supplied by the caller. `allocation` |
| [models](src/js/services/monitoringService.js#L119) (const) | Items transformed by the shown mapping. `counts.models.map((row) => ({ model: row.name, exposedUsers: row.exposedUsers, ctr: rate(row.clicks, row.impression…` |
| [baseline](src/js/services/monitoringService.js#L123) (const) | Comparison model metadata or its rate. `models.find(({ model }) => model === experiment.baseline?.model)` |
| [best](src/js/services/monitoringService.js#L124) (const) | Items transformed by the shown mapping. `Math.max(...models.map((row) => row.ctr.value ?? -Infinity))` |
| [gaps](src/js/services/monitoringService.js#L125) (const) | Items that match the shown filter. `allocation.filter((row) => row.gap !== null)` |

#### Callback at line 119 in summarize

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L119) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 123 in summarize

| Binding | How it gets its value |
| --- | --- |
| [model](src/js/services/monitoringService.js#L123) (Parameter) | Model name or model row. `{ model }` |

#### Callback at line 124 in summarize

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L124) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 125 in summarize

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L125) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 129 in summarize

| Binding | How it gets its value |
| --- | --- |
| [largest](src/js/services/monitoringService.js#L129) (Parameter) | Input supplied by the caller. `largest` |
| [row](src/js/services/monitoringService.js#L129) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 130 in summarize

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L130) (Parameter) | Current record being validated or rendered. `row` |
| [row](src/js/services/monitoringService.js#L130) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 131 in summarize

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L131) (Parameter) | Current record being validated or rendered. `row` |

#### getBucketing

| Binding | How it gets its value |
| --- | --- |
| [experiment](src/js/services/monitoringService.js#L135) (Parameter) | Experiment configuration or report metadata. `experiment` |
| [counts](src/js/services/monitoringService.js#L135) (Parameter) | Count object or count formatter in this scope. `counts` |
| [allocation](src/js/services/monitoringService.js#L136) (const) | Items transformed by the shown mapping. `experiment.models.map(({ name, weight }) => { const users = counts.models.find((row) => row.name === name).exposedU…` |

#### Callback at line 136 in getBucketing

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/services/monitoringService.js#L136) (Parameter) | Name used for the current lookup or label. `{ name, weight }` |
| [weight](src/js/services/monitoringService.js#L136) (Parameter) | Input supplied by the caller. `{ name, weight }` |
| [users](src/js/services/monitoringService.js#L137) (const) | First matching item from the indicated collection. `counts.models.find((row) => row.name === name).exposedUsers` |
| [observedShare](src/js/services/monitoringService.js#L138) (const) | `rate(users, counts.exposedUsers)` |

#### Callback at line 137 in Callback at line 136 in getBucketing

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L137) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 147 in getBucketing

| Binding | How it gets its value |
| --- | --- |
| [day](src/js/services/monitoringService.js#L147) (Parameter) | Input supplied by the caller. `day` |

#### Callback at line 148 in Callback at line 147 in getBucketing

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L148) (Parameter) | Current record being validated or rendered. `row` |

#### ctrPoints

| Binding | How it gets its value |
| --- | --- |
| [buckets](src/js/services/monitoringService.js#L153) (Parameter) | Input supplied by the caller. `buckets` |
| [eventKey](src/js/services/monitoringService.js#L153) (Parameter) | Placement key. `eventKey` |
| [models](src/js/services/monitoringService.js#L153) (Parameter) | Input supplied by the caller. `models` |

#### Callback at line 154 in ctrPoints

| Binding | How it gets its value |
| --- | --- |
| [bucketStart](src/js/services/monitoringService.js#L154) (Parameter) | Input supplied by the caller. `{ bucketStart, placements }` |
| [placements](src/js/services/monitoringService.js#L154) (Parameter) | Placement rows for the current model or period. `{ bucketStart, placements }` |

#### Callback at line 156 in Callback at line 154 in ctrPoints

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/services/monitoringService.js#L156) (Parameter) | Name used for the current lookup or label. `{ name }` |
| [rows](src/js/services/monitoringService.js#L157) (const) | Items that match the shown filter. `placements.filter((row) => row.model === name && (eventKey === null &#124;&#124; row.eventKey === eventKey))` |

#### Callback at line 157 in Callback at line 156 in Callback at line 154 in ctrPoints

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L157) (Parameter) | Current record being validated or rendered. `row` |

#### getEngagement

| Binding | How it gets its value |
| --- | --- |
| [experiment](src/js/services/monitoringService.js#L163) (Parameter) | Experiment configuration or report metadata. `experiment` |
| [counts](src/js/services/monitoringService.js#L163) (Parameter) | Count object or count formatter in this scope. `counts` |
| [dailyBuckets](src/js/services/monitoringService.js#L164) (const) | Items transformed by the shown mapping. `counts.daily.map((day) => ({ bucketStart: new Date(&#96;${day.date}T00:00:00+07:00&#96;).toISOString(), placements:…` |

#### Callback at line 164 in getEngagement

| Binding | How it gets its value |
| --- | --- |
| [day](src/js/services/monitoringService.js#L164) (Parameter) | Input supplied by the caller. `day` |

#### Callback at line 169 in getEngagement

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L169) (Parameter) | Current record being validated or rendered. `row` |

#### Callback at line 172 in getEngagement

| Binding | How it gets its value |
| --- | --- |
| [eventKey](src/js/services/monitoringService.js#L172) (Parameter) | Placement key. `eventKey` |

#### Callback at line 175 in Callback at line 172 in getEngagement

| Binding | How it gets its value |
| --- | --- |
| [bucket](src/js/services/monitoringService.js#L175) (Parameter) | Input supplied by the caller. `bucket` |

#### Callback at line 176 in Callback at line 175 in Callback at line 172 in getEngagement

| Binding | How it gets its value |
| --- | --- |
| [row](src/js/services/monitoringService.js#L176) (Parameter) | Current record being validated or rendered. `row` |

#### getMonitoring

| Binding | How it gets its value |
| --- | --- |
| [query](src/js/services/monitoringService.js#L185) (Parameter) | Filter values sent to the monitoring backend. `query` |
| [experiments](src/js/services/monitoringService.js#L187) (const) | Collection of experiments used by this scope. `await apiProvider.listExperiments()` |
| [selection](src/js/services/monitoringService.js#L188) (const) | First matching item from the indicated collection. `experiments.find(({ name, version }) => name === query.experimentName && version === query.version)` |
| [counts](src/js/services/monitoringService.js#L190) (const) | Count object or count formatter in this scope. `await apiProvider.getCounts(query)` |
| [experiment](src/js/services/monitoringService.js#L192) (const) | Experiment configuration or report metadata. `counts.experiment ?? selection` |
| [bucketing](src/js/services/monitoringService.js#L193) (const) | `getBucketing(experiment, counts)` |

#### Callback at line 188 in getMonitoring

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/services/monitoringService.js#L188) (Parameter) | Name used for the current lookup or label. `{ name, version }` |
| [version](src/js/services/monitoringService.js#L188) (Parameter) | Input supplied by the caller. `{ name, version }` |

### [src/js/services/temp-workspace-service.js](src/js/services/temp-workspace-service.js)

#### Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [STORAGE_KEY](src/js/services/temp-workspace-service.js#L5) (var) | `"abtest-dashboard-temp-workspace-v1"` |
| [DRAFTS_KEY](src/js/services/temp-workspace-service.js#L6) (var) | `"abtest-dashboard-temp-drafts-v1"` |

#### readStore

| Binding | How it gets its value |
| --- | --- |
| [parsed](src/js/services/temp-workspace-service.js#L10) (var) | `JSON.parse(localStorage.getItem(STORAGE_KEY) &#124;&#124; "{}")` |
| [error](src/js/services/temp-workspace-service.js#L15) (Caught error) | Error caught by the surrounding handler. |

#### writeStore

| Binding | How it gets its value |
| --- | --- |
| [records](src/js/services/temp-workspace-service.js#L20) (Parameter) | Input supplied by the caller. `records` |
| [error](src/js/services/temp-workspace-service.js#L27) (Caught error) | Error caught by the surrounding handler. |

#### readDrafts

| Binding | How it gets its value |
| --- | --- |
| [parsed](src/js/services/temp-workspace-service.js#L37) (var) | `JSON.parse(localStorage.getItem(DRAFTS_KEY) &#124;&#124; "[]")` |
| [_](src/js/services/temp-workspace-service.js#L39) (Caught error) | Exception from the enclosing try block. |

#### writeDrafts

| Binding | How it gets its value |
| --- | --- |
| [drafts](src/js/services/temp-workspace-service.js#L44) (Parameter) | Input supplied by the caller. `drafts` |

#### normalizeName

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/services/temp-workspace-service.js#L48) (Parameter) | Name used for the current lookup or label. `name` |

#### cleanForExport

| Binding | How it gets its value |
| --- | --- |
| [experiment](src/js/services/temp-workspace-service.js#L52) (Parameter) | Experiment configuration or report metadata. `experiment` |
| [data](src/js/services/temp-workspace-service.js#L53) (var) | `window.cloneData(experiment &#124;&#124; {})` |

#### markTemp

| Binding | How it gets its value |
| --- | --- |
| [data](src/js/services/temp-workspace-service.js#L60) (Parameter) | Input supplied by the caller. `data` |
| [baseName](src/js/services/temp-workspace-service.js#L60) (Parameter) | Original name used to match a TEMP edit. `baseName` |
| [kind](src/js/services/temp-workspace-service.js#L60) (Parameter) | Input supplied by the caller. `kind` |
| [result](src/js/services/temp-workspace-service.js#L61) (var) | `window.cloneData(data)` |

#### merge

| Binding | How it gets its value |
| --- | --- |
| [cdnExperiments](src/js/services/temp-workspace-service.js#L68) (Parameter) | Input supplied by the caller. `cdnExperiments` |
| [result](src/js/services/temp-workspace-service.js#L69) (var) | Items transformed by the shown mapping. `(cdnExperiments &#124;&#124; []).map(function (item) { var copy = window.cloneData(item); copy.__workspaceSource = …` |
| [records](src/js/services/temp-workspace-service.js#L76) (var) | `readStore().records` |

#### Callback at line 69 in merge

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/services/temp-workspace-service.js#L69) (Parameter) | Input supplied by the caller. `item` |
| [copy](src/js/services/temp-workspace-service.js#L70) (var) | `window.cloneData(item)` |

#### Callback at line 78 in merge

| Binding | How it gets its value |
| --- | --- |
| [record](src/js/services/temp-workspace-service.js#L78) (Parameter) | Input supplied by the caller. `record` |
| [baseName](src/js/services/temp-workspace-service.js#L79) (var) | Original name used to match a TEMP edit. `normalizeName(record.baseName)` |
| [index](src/js/services/temp-workspace-service.js#L80) (var) | `baseName ? result.findIndex(function (item) { return normalizeName(item.name) === baseName; }) : -1` |
| [replacement](src/js/services/temp-workspace-service.js#L90) (var) | `markTemp(record.data, record.baseName &#124;&#124; record.data.name, record.kind)` |

#### Callback at line 80 in Callback at line 78 in merge

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/services/temp-workspace-service.js#L80) (Parameter) | Input supplied by the caller. `item` |

#### Callback at line 92 in Callback at line 78 in merge

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/services/temp-workspace-service.js#L92) (Parameter) | Input supplied by the caller. `item` |

#### findRecord

| Binding | How it gets its value |
| --- | --- |
| [records](src/js/services/temp-workspace-service.js#L100) (Parameter) | Input supplied by the caller. `records` |
| [baseName](src/js/services/temp-workspace-service.js#L100) (Parameter) | Original name used to match a TEMP edit. `baseName` |
| [dataName](src/js/services/temp-workspace-service.js#L100) (Parameter) | Input supplied by the caller. `dataName` |
| [kind](src/js/services/temp-workspace-service.js#L100) (Parameter) | Input supplied by the caller. `kind` |
| [baseKey](src/js/services/temp-workspace-service.js#L101) (var) | `normalizeName(baseName)` |
| [dataKey](src/js/services/temp-workspace-service.js#L102) (var) | `normalizeName(dataName)` |

#### Callback at line 103 in findRecord

| Binding | How it gets its value |
| --- | --- |
| [record](src/js/services/temp-workspace-service.js#L103) (Parameter) | Input supplied by the caller. `record` |
| [storedName](src/js/services/temp-workspace-service.js#L105) (var) | `normalizeName(record.data && record.data.name)` |

#### isTemp

| Binding | How it gets its value |
| --- | --- |
| [experiment](src/js/services/temp-workspace-service.js#L117) (Parameter) | Experiment configuration or report metadata. `experiment` |

#### save

| Binding | How it gets its value |
| --- | --- |
| [experiment](src/js/services/temp-workspace-service.js#L120) (Parameter) | Experiment configuration or report metadata. `experiment` |
| [kind](src/js/services/temp-workspace-service.js#L120) (Parameter) | Input supplied by the caller. `kind` |
| [baseName](src/js/services/temp-workspace-service.js#L120) (Parameter) | Original name used to match a TEMP edit. `baseName` |
| [records](src/js/services/temp-workspace-service.js#L121) (var) | `readStore().records` |
| [clean](src/js/services/temp-workspace-service.js#L122) (var) | `cleanForExport(experiment)` |
| [recordKind](src/js/services/temp-workspace-service.js#L123) (var) | `kind === "create" ? "create" : "update"` |
| [recordBaseName](src/js/services/temp-workspace-service.js#L124) (var) | `baseName &#124;&#124; experiment.__workspaceBaseName &#124;&#124; experiment.name` |
| [originalName](src/js/services/temp-workspace-service.js#L125) (var) | `recordKind === "create" ? "" : recordBaseName` |
| [index](src/js/services/temp-workspace-service.js#L126) (var) | `findRecord(records, recordBaseName, clean.name, recordKind)` |
| [record](src/js/services/temp-workspace-service.js#L127) (var) | `{ kind: recordKind, baseName: originalName &#124;&#124; null, data: clean, saved_at: new Date().toISOString() }` |

#### saveDraft

| Binding | How it gets its value |
| --- | --- |
| [draft](src/js/services/temp-workspace-service.js#L141) (Parameter) | Input supplied by the caller. `draft` |
| [drafts](src/js/services/temp-workspace-service.js#L142) (var) | `readDrafts()` |
| [key](src/js/services/temp-workspace-service.js#L143) (var) | `normalizeName(draft.data && draft.data.name)` |
| [index](src/js/services/temp-workspace-service.js#L144) (var) | `drafts.findIndex(function (item) { return normalizeName(item.data && item.data.name) === key; })` |

#### Callback at line 144 in saveDraft

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/services/temp-workspace-service.js#L144) (Parameter) | Input supplied by the caller. `item` |

#### getDraft

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/services/temp-workspace-service.js#L149) (Parameter) | Name used for the current lookup or label. `name` |
| [key](src/js/services/temp-workspace-service.js#L150) (var) | `normalizeName(name)` |

#### Callback at line 151 in getDraft

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/services/temp-workspace-service.js#L151) (Parameter) | Input supplied by the caller. `item` |

#### removeDraft

| Binding | How it gets its value |
| --- | --- |
| [name](src/js/services/temp-workspace-service.js#L153) (Parameter) | Name used for the current lookup or label. `name` |
| [key](src/js/services/temp-workspace-service.js#L154) (var) | `normalizeName(name)` |

#### Callback at line 155 in removeDraft

| Binding | How it gets its value |
| --- | --- |
| [item](src/js/services/temp-workspace-service.js#L155) (Parameter) | Input supplied by the caller. `item` |

### [src/js/shared/components.js](src/js/shared/components.js)

#### Callback at line 4 in Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [response](src/js/shared/components.js#L4) (Parameter) | HTTP response returned by the server. `response` |

#### Callback at line 8 in Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [markup](src/js/shared/components.js#L8) (Parameter) | Input supplied by the caller. `markup` |
| [host](src/js/shared/components.js#L9) (var) | Browser element or elements located by the indicated selector. `document.getElementById("shared_header")` |

#### Callback at line 12 in Callback at line 1 in File or module

| Binding | How it gets its value |
| --- | --- |
| [error](src/js/shared/components.js#L12) (Parameter) | Error caught by the surrounding handler. `error` |

### [src/js/shared/utils.js](src/js/shared/utils.js)

#### cloneData

| Binding | How it gets its value |
| --- | --- |
| [value](src/js/shared/utils.js#L3) (Parameter) | Value being validated, displayed, or transformed. `value` |

#### stableStringify

| Binding | How it gets its value |
| --- | --- |
| [value](src/js/shared/utils.js#L6) (Parameter) | Value being validated, displayed, or transformed. `value` |

#### Callback at line 9 in stableStringify

| Binding | How it gets its value |
| --- | --- |
| [k](src/js/shared/utils.js#L9) (Parameter) | Input supplied by the caller. `k` |

#### notify

| Binding | How it gets its value |
| --- | --- |
| [message](src/js/shared/utils.js#L13) (Parameter) | Input supplied by the caller. `message` |
| [type](src/js/shared/utils.js#L13) (Parameter) | Input supplied by the caller. `type` |
| [el](src/js/shared/utils.js#L14) (var) | Browser element or elements located by the indicated selector. `document.getElementById("app_notification")` |

#### getRouteName

| Binding | How it gets its value |
| --- | --- |
| [parts](src/js/shared/utils.js#L22) (var) | Items that match the shown filter. `location.pathname.split("/").filter(Boolean)` |

### [vite.config.js](vite.config.js)

#### File or module

| Binding | How it gets its value |
| --- | --- |
| [defineConfig](vite.config.js#L1) (const) | Imported dependency or value from this module. `require('vite')` |
| [resolve](vite.config.js#L2) (const) | Imported dependency or value from this module. `require('path')` |
| [relative](vite.config.js#L2) (const) | Imported dependency or value from this module. `require('path')` |
| [join](vite.config.js#L2) (const) | Imported dependency or value from this module. `require('path')` |
| [fs](vite.config.js#L3) (const) | Imported dependency or value from this module. `require('fs/promises')` |
| [minify](vite.config.js#L4) (const) | Imported dependency or value from this module. `require('terser')` |
| [postcss](vite.config.js#L5) (const) | Imported dependency or value from this module. `require('postcss')` |
| [cssnano](vite.config.js#L6) (const) | Imported dependency or value from this module. `require('cssnano')` |
| [PROJECT_ROOT](vite.config.js#L8) (const) | `__dirname` |
| [PAGES_ROOT](vite.config.js#L9) (const) | `resolve(PROJECT_ROOT, 'src/pages')` |

#### getFiles

| Binding | How it gets its value |
| --- | --- |
| [directory](vite.config.js#L11) (Parameter) | Directory to inspect, convert or import. `directory` |
| [entries](vite.config.js#L12) (const) | `await fs.readdir(directory, { withFileTypes: true })` |
| [files](vite.config.js#L16) (const) | `[]` |
| [entry](vite.config.js#L18) (const) | Value assigned later by the surrounding control flow. |
| [fullPath](vite.config.js#L19) (const) | `join(directory, entry.name)` |

#### copyAndMinify

| Binding | How it gets its value |
| --- | --- |
| [sourceDir](vite.config.js#L31) (Parameter) | Input supplied by the caller. `sourceDir` |
| [destinationDir](vite.config.js#L31) (Parameter) | Input supplied by the caller. `destinationDir` |
| [type](vite.config.js#L31) (Parameter) | Input supplied by the caller. `type` |
| [files](vite.config.js#L32) (const) | `await getFiles(sourceDir)` |
| [file](vite.config.js#L34) (const) | Value assigned later by the surrounding control flow. |
| [relativePath](vite.config.js#L35) (const) | `relative(sourceDir, file)` |
| [destination](vite.config.js#L36) (const) | `join(destinationDir, relativePath)` |
| [content](vite.config.js#L42) (const) | `await fs.readFile(file, 'utf8')` |
| [result](vite.config.js#L45) (const) | `await minify(content)` |
| [result](vite.config.js#L55) (const) | `await postcss([ cssnano() ]).process(content, { from: file, to: destination })` |

#### writeBundle

| Binding | How it gets its value |
| --- | --- |
| [dir](vite.config.js#L75) (Parameter) | Input supplied by the caller. `{ dir }` |
| [DIST_ROOT](vite.config.js#L76) (const) | `dir` |
