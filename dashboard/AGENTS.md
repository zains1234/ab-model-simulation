# Project Context & Goals
- **Project Name:** Model Assignment Dashboard
- **Project Directory:** `./dashboard/` (All application source code lives inside `./dashboard/`).
- **Core Purpose:** A web dashboard that generates configuration files for Tag Manager to split users across different models in a media company (e.g., ensuring a specific user consistently gets assigned to the same model).
- **Splitting Logic:** Uses deterministic hashing and bucketing so returning users stay consistently assigned to their assigned model bucket.

## Application boundaries

- `src/` contains the frontend. Browser data services live under `src/js/services/`.
- `server.js` is the Express entry point. Node-only Elasticsearch and environment modules live under `server/`.
- Vite uses the server-side environment loader to select a monitoring source at build time. Keep server connection settings out of frontend assets.

## Documentation

| Topic | Guide |
|---|---|
| Setup, routes, saves and ZIP export | [Dashboard README](README.md) |
| Frontend, backend and deployment file map | [Frontend and backend structure](frontend-backend-structure.md) |
| Experiment and manifest fields, uniqueness, and editor checks | [Experiment config schema and validation](experiment-config-schema-and-validation.md) |
| Source schema, query rules, and daily extraction | [Monitoring BigQuery extraction](monitoring-bigquery-extraction.md) |
| Workbook fields and first-import totals | [Monitoring Excel reconciliation](monitoring-excel-reconciliation.md) |
| Temporary JSON preview and provider migration | [Monitoring JSON preview and Elasticsearch handoff](monitoring-json-preview-and-elasticsearch-handoff.md) |
| Import, indexing, API access and release checks | [Monitoring Elasticsearch deployment plan](monitoring-elasticsearch-deployment-plan.md) |
| Private command for importing daily reports | [Monitoring report import](monitoring-report-import.md) |

# Project Roadmap & Phases
1. **Phase 1 (Completed):** Dashboard UI inside `./dashboard/` to generate the Tag Manager config and download the config file manually to push to the CDN.
2. **Phase 2 (Current Priority - Monitoring Dashboard):**
  - Build a monitoring dashboard inside `./dashboard/` to visualize and compare how each assigned model impacts user metrics.
  - **Architecture Requirement (Crucial):** Decouple the UI from the data source using a clean service/adapter layer (e.g., a dedicated data service or API abstraction with typed schemas) backed by the workbook aggregate and an optional mock provider. This ensures switching from dummy data to real analytics/API data in the future requires minimal changes and zero UI refactoring.
3. **Phase 3 (Future Step - Instant CDN Deployment):**
  - Automate CDN deployment so that saving or setting a config to an **active state** pushes it to the CDN instantly.

# Coding & Writing Style
- Keep all explanations clear, concise, and direct.
- Write clean, readable, modular, and well-commented code.
- Ensure any changes to the config generator preserve deterministic hashing/bucketing integrity.

# Strict Workflow Rules
- **Inspect First:** Always read and understand existing files inside `./dashboard/` before making any changes or suggestions.
- **Plan Before Editing:** Clearly explain what files, data structures, and logic you plan to create or modify inside `./dashboard/` before writing or editing code.
- **Protect Existing Work:** Never delete existing functionality or alter the current folder/project structure inside `./dashboard/` without asking for explicit approval first.
