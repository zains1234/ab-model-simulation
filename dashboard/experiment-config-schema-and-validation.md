# Experiment configuration schema and validation

The dashboard saves edits as TEMP in browser storage. **Export** creates `event-config-production.zip` with a schema v3 `index.json` manifest and a schema v2 JSON file for each active experiment. See the [Rekomendasi v1.3 experiment](../config/production/experiments/folder_08d1b13dd6df92d7af96/v1.3.json) and [production manifest](../config/production/index.json) for complete examples.

## Experiment fields

**Validation** below describes the dashboard Configuration page’s Save path. **Generated** means the dashboard supplies the value. Uniqueness checks are limited to the experiments loaded in the dashboard workspace.

| Field | JSON type | Required or unique? | Dashboard validation |
|---|---|---|---|
| `schema_version` | Integer | Always `2`. Shared by all experiments. | **Generated.** The SDK checks this value when loading. |
| `id` | String | Required. Use a stable, distinct ID per experiment and reuse it across versions. | **Partial.** Required and whitespace-free. Save does not check for duplicate IDs. The SDK uses this value in the assignment hash. |
| `name` | String | Required. Unique among experiments in the loaded workspace. | **Yes.** Trimmed, at most 16 characters, compared case-insensitively, and ignores the experiment currently being edited. |
| `version` | String | A version identifies a revision within one experiment. Different experiments can both have `"1.3"`. | **Generated.** A new save starts at `"1.0"`. Editing a saved experiment increments the minor or major part according to the form selection. No separate version-collision check. |
| `status` | String | One of `draft`, `active`, `paused`, `completed`, `archived`. Values are shared. | **Form-controlled.** The dropdown provides these values. Save has no separate status enum check. Export includes only active experiments. |
| `target` | Object of string values | `project`, `environment`, `platform`, and `feature` are required. Additional keys are optional. Target values can repeat across experiments. | **Partial.** Save requires the four default values to be nonblank. The form trims inputs. A later row with the same key overwrites the earlier value. Custom values have no separate nonblank or allowed-value check. |
| `models` | Ordered array of objects | Required. At least two models. Order affects assignment. | **Yes.** The dashboard validates the names and allocation as described below. |
| `events` | Object keyed by event name | At least one event. Each key identifies a placement within the experiment. | **Partial.** Save checks the resulting object and checks for event-key conflicts with other loaded active experiments when saving an active experiment. Repeated form keys can be collapsed before Save checks uniqueness. |
| `updated_at` | ISO 8601 timestamp string | Set on Configuration save. No uniqueness requirement. | **Generated.** The export preserves the existing value. |

**Name and ID serve different purposes.** The dashboard uses the name for its workspace and editor routes. The exporter hashes the name to get the experiment folder. The SDK uses the ID and visitor ID for deterministic assignment, so changing the ID can change the bucket. The impression tag reads the rendered experiment name from `dtr-sec` and the tracking code from `dtr-src`. For monitoring, confirm the actual reported name and tracking codes in the analytics data.

## Models and events

| Field | JSON type | Required or unique? | Dashboard validation |
|---|---|---|---|
| `models[].name` | String | Required. Unique within the experiment, case-sensitive. May repeat in another experiment. | **Yes.** Trimmed, nonblank, unique, and cannot be `__unassigned`. |
| `models[].percentage` | Number | Required. Values can repeat. The model list can leave some buckets uncovered. | **Yes.** Each value must be finite and greater than zero. Total must be at most 100% with a small floating-point tolerance. |
| `events.<eventKey>` | Object | Key should be nonblank and unique within the experiment. An active experiment cannot reuse a key owned by another active experiment in the loaded workspace when saved through Configuration. | **Partial.** The form strips whitespace as you type and skips blank keys during serialization. The JSON editor rejects blank keys but parses JSON before validation, so repeated JSON keys may already have been overwritten. Check active conflicts again before publishing if status was changed from the list. |
| `events.<eventKey>.type` | String | Required. `static` or `experiment`. | **Yes.** Form dropdown and JSON editor restrict the values. Save rejects unknown types. |
| Static event `url` and `tracking_rec` | Strings | Both required. Neither is checked for uniqueness. | **Presence only.** Save checks both are nonblank. It does not validate URL syntax or scheme. |
| Experiment event `models` | Object keyed by model name | One entry per top-level model. Keys repeat intentionally across experiment events. | **Yes, with normalization.** Applying event JSON keeps configured model names and fills missing model entries with blanks. Save requires a URL for every configured model. |
| Experiment model `url` | String | Required for every model in each experiment event. Can repeat. | **Presence only.** Save checks nonblank URLs. JSON Apply checks string types when supplied. There is no URL syntax or scheme check. |
| Experiment model `tracking_rec` | String | Required by the SDK. The dashboard does not require distinct variant tracking codes. | **Partial.** JSON Apply checks string type when supplied. Configuration Save can accept a blank model tracking code. The SDK rejects it when loading the config. |
| Experiment event `unassigned` | Optional object with string `url` and `tracking_rec` | When used, both fields are required. The fallback code must differ from variant tracking codes in that event. | **Yes.** The editor normalizes the pair and rejects incomplete pairs and a matching variant tracking code. It omits the fallback when coverage is full or the event becomes static. It does not check global code uniqueness or URL syntax. |

The SDK uses integer buckets 0–99 and selects the first model whose cumulative weight exceeds the bucket. For example, 60% + 20% covers buckets 0–79. A total of 99.5% already covers bucket 99. For uncovered buckets, the SDK uses the configured fallback when present and omits the experiment event key when absent. See the [SDK implementation](../sdk/analytic-model-sdk.js).

## Manifest and export paths

| Manifest field | JSON type | Generation and uniqueness |
|---|---|---|
| `schema_version` | Integer | Set to `3`. The SDK checks this value when loading. |
| `config_version` | Integer | Export timestamp in Unix milliseconds from `Date.now()`. Identifies the export revision. Export does not check for collisions. |
| `generated_at` | ISO 8601 timestamp string | Generated when exporting. |
| `experiments` | Array of objects | Lists active experiments from the current workspace. |
| `experiments[].id`, `.name`, `.version`, `.status`, `.target` | Same types as the experiment file | Copied from the experiment. |
| `experiments[].event_keys` | Array of strings | Taken from the keys in the experiment’s `events` object. |
| `experiments[].config_url` | Relative URL string | Generated as `./experiments/folder_<hash>/v<version>.json`. The folder uses the first 20 hexadecimal characters of SHA-256 of the experiment name. Export does not run a separate URL or path collision check. |

## Validation boundaries

- **Configuration Save** runs the main validator before storing edits. The Variant JSON editor validates and normalizes event input before Save.
- **The list’s status control** can save a temporary status directly. It does not run the Configuration page’s full validator or active event-key conflict check.
- **Export** serializes the active workspace and strips temporary workspace metadata. It does not rerun the full Configuration validator. Review duplicate IDs, active event-key conflicts, and model tracking codes before publishing.
- **SDK load** checks schema versions, model allocations, and routing fields. It detects event-key conflicts between matching experiments at runtime. These checks are separate from editor validation.

Implementation references include the [dashboard validator and exporter](src/js/legacy-core.js), [Configuration save controller](src/js/pages/configuration.js), [browser workspace](src/js/services/temp-workspace-service.js), and [SDK validator](../sdk/analytic-model-sdk.js).
