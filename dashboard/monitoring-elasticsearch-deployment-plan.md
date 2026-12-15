# Monitoring data import and Elasticsearch deployment plan

Use the 9 December 2026 workbook as the first historical import. A private job reads the workbook and builds monitoring aggregates. The deployed dashboard reads those aggregates from Elasticsearch through an authenticated Express API.

```text
Private workbook → validate and aggregate → Elasticsearch read alias
Browser → same-origin Express monitoring API → Elasticsearch read alias
```

## 1. Remove the workbook from public serving before deployment

The source is `./data/09-12-2026 Raw Data.xlsx`. [server.js](server.js) serves `public/assets` at `/assets`, and [vite.config.js](vite.config.js) copies `public` into the build. The workbook contains visitor identifiers. Move it into approved private storage outside web roots, deployment artifacts and Git. Add an ignore rule for local import files and a build check that rejects raw workbooks and extracts. Rebuild and verify the workbook URL returns 404 through both Express and the deployed host. If a copy was already published, remove it from the origin, purge caches and contact the data owner to assess exposure.

## 2. Validate and aggregate the workbook in a private job

This plan uses [Excel reconciliation reference](monitoring-excel-reconciliation.md) as the source for workbook structure and reconciliation targets. During implementation, select the exact `Rekomendasi` label for the first import and report any missing visitor IDs before publishing.

1. Read the `09-12-2026 Raw Data` tab with a typed, streaming XLSX reader in an offline job. Use [Excel reconciliation reference](monitoring-excel-reconciliation.md) and the [daily extraction query](monitoring-bigquery-extraction.md#single-daily-extraction-query) as the field and metric references. Treat the other workbook tabs as reconciliation references. Keep visitor IDs as text and validate dates, hours 0–23, required dimensions, and nonnegative integer counts. Convert the Jakarta date and hour to a UTC bucket start for storage. Keep Jakarta calendar dates in the report.
2. Check uniqueness at the extraction grain of date, hour, visitor, experiment, variant, channel and placement. Fail and investigate duplicate keys before publishing. This check cannot detect duplicated events already counted upstream inside a group. Future exports should use the approved deduplicated source or a reconciled equivalent.
3. Create an explicit attribution mapping for the source label `Rekomendasi` to `recommendation_detikcom_001`. Confirm the effective config version for the reporting date with the experiment owner. The extract carries no version, so use verified import metadata before exposing that date under v1.3. Map `modelA` and `modelB` to the configured variants and classify the `model` rows using the verified placement and tracking mapping. Keep static traffic separate from fallback traffic. Use a fallback label only where the recorded tracking code and placement establish fallback attribution.
4. Sum impressions and click events. Count each visitor with a nonblank ID and at least one impression once per requested scope and period, including the overall period, variant, variant and placement, and daily scopes. Keep otherwise valid blank-ID rows in event totals and report their impact separately for reconciliation. Build the full-period distinct counts directly from the contributing private rows. Daily or per-variant counts can overlap and cannot be summed into a period total. CTR is summed clicks divided by summed impressions. Use null for zero denominators. Compute lift against the approved baseline and expected exposure from the documented allocation denominator.
5. Reconcile an all-placement report against the workbook Summary and per-placement figures. Record the difference between this scope and experiment-only comparisons. The current service sums configured variants for headline CTR, while the workbook Summary includes the static placement rows. Keep the existing comparison view scoped to configured experiment placements and label the scope. If the headline must reproduce the workbook Summary, add explicit all-placement totals and label them separately. Reconcile the expected-user denominator flagged in [the Excel reconciliation reference](monitoring-excel-reconciliation.md) before publishing allocation health.
6. Initially publish the single available Jakarta day and expose its date in the dashboard. For future multi-day windows, compute an exact aggregate for each supported window from private source partitions. Recompute affected windows when a day is replaced. Show only available windows and distinguish missing source data from a verified zero-count bucket.

Use the figures documented in [the Excel reconciliation reference](monitoring-excel-reconciliation.md) as acceptance targets. Its Summary reports 2,849,671 impressions and 99,520 clicks across all placements. Its modelA and modelB rows sum to 2,511,920 impressions and 97,685 clicks. Validate both scopes during import.

## 3. Store aggregate reports in Elasticsearch

### Current staging endpoint

The data team supplied `http://10.250.1.170/ab-test-monitoring/_search` for staging searches. The base URL is `http://10.250.1.170` and the search target is `ab-test-monitoring`. Confirm with the data team whether that target is the index or an alias. The endpoint has not been verified from the dashboard API host.

The staging mapping still uses `experimentId`. The change to `experimentName` as a `keyword` is in progress. Keep the dashboard on its JSON preview until a sample report can be retrieved by experiment name, scope, and dates. Confirm backend network access to the private address, read-only credentials, and the TLS endpoint before connecting a deployed API. Keep the Elasticsearch connection settings on the server, including when the frontend is hosted on Vercel.

### Target report mapping and release

- Create a versioned index such as `monitoring-reports-v1-000001` with a read alias `monitoring-reports-read`. In the first release, store one bounded document per experiment name, scope and inclusive reporting window. Use `experimentName` (such as `Rekomendasi`), scope and window dates as the input to a deterministic document ID. Add config version to the key if distinct versions of the same window need separate reports. Include experiment metadata, date range, scope, schema version, source checksum, import timestamp and the normalized `MonitoringCounts` object. Keep visitor IDs and raw rows exclusively in the private import environment.
- Define a strict mapping for the report envelope. Use keyword fields for experiment names, scopes, and any stored config version, and date fields for the window and import timestamps. If the API retrieves the normalized counts as a whole, store that validated object with indexing disabled and enforce its field types and size in application validation. Keep ES requests to fixed indexed fields.
- Validate offline first. Bulk-load a staging generation, check every bulk item for errors, and retry only transient failures with bounded backoff. Verify totals and expected report keys before switching the alias. If the alias serves multiple periods, populate the whole retained catalog in the new generation before the switch. Keep the previous generation for rollback under the approved retention policy. [Bulk API](https://www.elastic.co/docs/api/doc/elasticsearch/operation/operation-bulk), [Index aliases](https://www.elastic.co/docs/manage-data/data-store/aliases)
- Reimporting identical data should produce the same report document IDs and metric values. Store a source checksum and mapping version so corrections can be audited. Log batch IDs, counts and error categories without logging raw rows or secrets.

## 4. Connect the dashboard

| File or component | Planned change |
| --- | --- |
| Private import job | Parse, validate, reconcile and publish the reports. Keep scripts separate from browser assets. |
| `server.js` and a server-side ES module | Add authenticated `GET /api/monitoring/experiments` and `GET /api/monitoring/counts`. Publish available windows and return a validated `MonitoringCounts` payload for an authorized experiment, version and window. |
| `src/js/services/monitoringService.js` | Implement the existing `apiProvider` methods with same-origin requests. Normalize responses and reuse the existing CTR, lift and allocation logic. Select the real provider by deployment configuration and surface backend failures. |
| `src/js/pages/monitoring.js` | Populate available windows and report dates from the service. Keep row rendering and charts independent of Elasticsearch. |

Express can host both the page and API. For a static Vite deployment, route same-origin `/api/monitoring/*` through an authenticated server or reverse proxy with private ES connectivity. Use the latest imported date in the default historical view. Keep the mock provider for explicitly selected local preview.

## 5. Security and deployment responsibilities

- **Elastic administrator.** Provision private connectivity or restrict ingress to the API and import runners. Require TLS with certificate verification. Create an expiring read key scoped to the read alias for the API, a separate write key scoped to precreated staging indices for the importer, and a separate privileged release identity for creating indices and promoting aliases. Verify effective permissions with each deployed identity. [Elasticsearch privileges](https://www.elastic.co/docs/reference/elasticsearch/security-privileges), [Elasticsearch API keys](https://www.elastic.co/docs/deploy-manage/api-keys/elasticsearch-api-keys)
- **Hosting administrator.** Put monitoring behind company authentication and authorize every API request for the requested report scope. Inject credentials using the hosting secret store and rotate them on schedule. Keep them out of Git, browser JavaScript, Vite public environment variables, and logs. Give only the server access to the read key. Use private or disabled caching for authenticated responses.
- **Repository implementation.** Validate the experiment selection and published window against a fixed catalog. Look up the report using its canonical experiment name. Assignment IDs can be resolved through config for the dashboard adapter. Build queries on the server from validated parameters. Bound result size, timeouts and request rate. Return an allowlisted aggregate payload and generic errors. Keep the import job off the public API and restrict raw workbook access to the approved import runner.
- **Analytics and data owner.** Confirm the experiment version, placement and variant mapping, deduplication semantics, workbook access and retention policy. Decide whether broader reporting scopes or small visitor counts require additional access restrictions.

## Release checks

1. Reconcile experiment and placement metrics against independently computed workbook totals and confirm the 9 December date displays in Jakarta time. Verify click-only rows contribute clicks without creating exposed users. Verify duplicate input and failed bulk items prevent promotion.
2. Verify authenticated users see only authorized reports. Verify unauthenticated and unauthorized requests fail, invalid windows are rejected, the runtime key cannot write, and browsers cannot reach the workbook or obtain ES credentials.
3. Deploy to staging, compare the live API and UI with the accepted aggregates, then promote the validated index. Roll back by switching the alias to the previous generation.
