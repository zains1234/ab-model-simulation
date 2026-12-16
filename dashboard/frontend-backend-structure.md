# Frontend and backend structure

The dashboard has a vanilla JavaScript frontend and an Express backend in the same package. The frontend manages the experiment editor, simulation, and monitoring screens. Express serves the app and reads monitoring aggregates from Elasticsearch. Vite builds the frontend for static hosting.

## Folder layout at a glance

```text
dashboard/
├── src/                    Browser code and page markup
│   ├── pages/              HTML entry points
│   ├── components/         Shared HTML partials
│   ├── css/                Shared and page-specific styles
│   └── js/
│       ├── pages/          Page controllers
│       ├── services/       Monitoring provider and browser workspace
│       ├── shared/         Browser helpers and component loader
│       └── legacy-core.js  Configuration, export, and simulation
├── server/                 Node-only monitoring modules
│   ├── monitoring-elasticsearch.js
│   ├── monitoring-environment.js
│   ├── data/monitoring-preview.json
│   └── import/             Private report importer
├── server.js               Express entry point
├── vite.config.js
└── vercel.json
```

## How to walk through the project

1. Start with [the monitoring page](src/pages/monitoring.html) for the HTML and [its controller](src/js/pages/monitoring.js) for filters, rendering, and charts.
2. Follow the controller to [the monitoring service](src/js/services/monitoringService.js). It gives the UI the same report structure for mock, static JSON, and Elasticsearch sources.
3. Follow an Elasticsearch request through [the Express entry point](server.js) and [the Elasticsearch adapter](server/monitoring-elasticsearch.js). Express keeps the Elasticsearch connection server-side and returns aggregate counts.
4. For experiment editing, follow [the configuration controller](src/js/pages/configuration.js) to [the browser workspace service](src/js/services/temp-workspace-service.js) and [the shared configuration and simulation code](src/js/legacy-core.js). Save writes TEMP changes in browser storage. Export downloads versioned JSON for manual CDN publication.

## Repository folders

| Folder | Responsibility |
|---|---|
| `dashboard/` | Application code, server entry point, dependencies, and build settings. |
| `config/` | Example production manifest and versioned experiment JSON. These illustrate what the dashboard exports and the SDK consumes. |
| `gtm/` and `sdk/` | GTM bootstrap and deterministic model assignment runtime. |
| `impression/` | Impression tag that sends visibility and experiment attribution to analytics. |
| `tests/` | Assignment test script. |
| `origin/` | Historical dashboard kept as a reference. |
| `data/`, when present | Local input workbooks. Keep these outside Git, web roots, and deployment output. |

## Frontend

| Location | Responsibility |
|---|---|
| `src/pages/index.html` and `src/js/pages/main.js` | Experiment list, filtering, creation, duplication, status changes, and access to export. |
| `src/pages/configuration.html` and `src/js/pages/configuration.js` | Experiment editor, validation, TEMP save, and unsaved-change handling. |
| `src/pages/simulation.html` and `src/js/pages/simulation.js` | Simulation page setup, including loading the experiment for SDK-based assignment checks. |
| `src/pages/monitoring.html` and `src/js/pages/monitoring.js` | Monitoring tabs, date range presets and custom dates, placement selection, KPI and table rendering, and Chart.js lifecycle. |
| `src/js/services/monitoringService.js` | Selects the source and converts aggregate counts into a monitoring report, including CTR, exposure share, and lift. |
| `src/js/services/temp-workspace-service.js` | Browser `TempWorkspace` service. Loads and saves localStorage records and drafts, merges TEMP changes with CDN data, and strips workspace metadata for export. |
| `src/js/legacy-core.js` | Active shared browser code for configuration fields, model and event validation, ZIP export, and simulation. |
| `src/js/shared/components.js` and `src/js/shared/utils.js` | Loads shared HTML and provides browser helpers for routes, data comparison, and notifications. |
| `src/components/` | Header, sidebar, breadcrumb, reusable modal, notification markup, and unsaved-changes modal. |
| `src/css/base.css`, `layout.css`, `components.css` | Base styles, shared page layout, and component styles. |
| `src/css/pages/` | Page-specific styles for the list, configuration, simulation, and monitoring. |
| `public/` | Public static assets. Vite copies this directory into the build. |

## Backend and deployment files

| Location | Responsibility |
|---|---|
| `server.js` | Express entry point. Serves frontend routes and assets, resolves the monitoring source, and registers the monitoring API when an Elasticsearch endpoint is configured. |
| `server/monitoring-elasticsearch.js` | Server-side Elasticsearch connector and route handlers. Looks up reports by exact experiment name, version, scope, and date window, validates counts, and serves the experiment and counts API routes. |
| `server/import/` | Private [daily Elasticsearch importer](monitoring-report-import.md) and aggregate JSON validation. |
| `server/monitoring-environment.js` | Loads the selected env profile and resolves its source setting. Both Express and Vite use it. Only the selected source name is rendered into the monitoring page. |
| `server/data/monitoring-preview.json` | One workbook-derived report for the temporary JSON preview. Contains aggregates. The Elasticsearch adapter also uses its experiment metadata for the initial supported experiment. |
| `.env.local`, `.env.development`, `.env.production` | Local environment settings. Connection URLs and credentials are server settings. Git ignores these files. |
| `package.json` and `package-lock.json` | Node commands, dependency declarations, and reproducible installs. |
| `vite.config.js` | Builds the HTML entry points, copies and minifies browser assets, and includes the aggregate preview JSON. |
| `vercel.json` | Rewrites dashboard routes to static HTML in the Vercel deployment. Live monitoring still needs a same-origin route to the authenticated Express backend. |
| `dist/` and `node_modules/` | Generated build output and installed dependencies. Edit source and rebuild to change the output. |

For setup, security, and release checks, see the [operations guide](../PROJECT-OPERATIONS.md).
