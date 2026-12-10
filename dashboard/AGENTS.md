# Project Context & Goals
- **Project Name:** Model Assignment Dashboard
- **Project Directory:** `./dashboard/` (All application source code lives inside `./dashboard/`).
- **Core Purpose:** A web dashboard that generates configuration files for Tag Manager to split users across different models in a media company (e.g., ensuring a specific user consistently gets assigned to the same model).
- **Splitting Logic:** Uses deterministic hashing and bucketing so returning users stay consistently assigned to their assigned model bucket.

# Project Roadmap & Phases
1. **Phase 1 (Completed):** Dashboard UI inside `./dashboard/` to generate the Tag Manager config and download the config file manually to push to the CDN.
2. **Phase 2 (Current Priority - Monitoring Dashboard with Dummy Data):**
  - Build a monitoring dashboard inside `./dashboard/` to visualize and compare how each assigned model impacts user metrics.
  - **Architecture Requirement (Crucial):** Decouple the UI from the data source using a clean service/adapter layer (e.g., a dedicated data service or API abstraction with typed schemas) populated with realistic dummy data. This ensures switching from dummy data to real analytics/API data in the future requires minimal changes and zero UI refactoring.
  - Use `dashboard/query.md` for dashboard query specifications and SQL queries mapped to the service/adapter layer.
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