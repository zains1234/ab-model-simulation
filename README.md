# Model Assignment Dashboard

The dashboard generates versioned experiment configuration for deterministic model assignment and previews recommendation performance.

## Getting started

- [Operations and deployment guide](PROJECT-OPERATIONS.md) covers the project flow, server setup, deployment, and security checks.
- [Dashboard setup and usage](dashboard/README.md) covers local development, Vercel builds, the browser workspace, and manual ZIP export.
- [Dashboard documentation index](dashboard/AGENTS.md#documentation) links to the experiment schema, BigQuery extraction, Excel reconciliation, and Elasticsearch handoff.
- [Repository instructions](AGENTS.md) describe the project layout, telemetry attribution, and workflow rules.

## How configuration reaches the page

1. The dashboard exports an active experiment manifest (schema v3) and versioned experiment files (schema v2).
2. The configuration is published manually to the CDN. The [production manifest](config/production/index.json) shows the current repository example.
3. The [GTM bootstrap](gtm/stable-tag.html) initializes the [SDK](sdk/analytic-model-sdk.js) with the visitor ID, manifest URL, and targeting context.
4. The SDK matches the context and hashes the experiment ID and visitor ID to assign a bucket. Model ordering determines the bucket ranges. Duplicate event keys among matching active experiments are treated as conflicts.
5. The SDK exposes resolved event configuration in `window.experimentAssignments` and event-level assignment metadata in `window.dsrecExperiments`.

The configuration and assignment path uses versioned JSON. Express discovers active monitoring experiments through the production CDN and reads published reports from Elasticsearch. The private import commands convert daily CSV exports and create missing Elasticsearch reports. See the [monitoring handoff](dashboard/monitoring-json-preview-and-elasticsearch-handoff.md).
