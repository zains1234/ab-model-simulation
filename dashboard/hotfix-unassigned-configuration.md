# Dashboard hotfix for unassigned event configuration

The editor includes an **Unassigned** card inside each experiment event in **Variant configuration**. The card contains **URL** and **Tracking Rec**. It appears when a valid allocation leaves at least one SDK bucket uncovered. Static events already have their own URL and tracking code and keep their existing form.

## Config contract

Schema-version-2 experiment events support optional `events.<event_key>.unassigned`. The following event fragment assumes modelA has 60% and modelB has 20%, leaving buckets 80–99 uncovered. The URLs are illustrative.

```json
{
  "boxrekomendasi": {
    "type": "experiment",
    "models": {
      "modelA": { "url": "https://example.com/a", "tracking_rec": "modelA" },
      "modelB": { "url": "https://example.com/b", "tracking_rec": "modelB" }
    },
    "unassigned": {
      "url": "https://example.com/default",
      "tracking_rec": "boxrekomendasi_unassigned"
    }
  }
}
```

Both fields may be left blank to retain legacy behavior. When either is set, require both as trimmed nonempty strings. Use a dedicated tracking code that downstream tracking can distinguish from the model codes. Keep model names, percentages, event keys, and manifest schema version 3 in their existing structures. The repository’s 60/40 example has full coverage and requires no migration.

## Current implementation

- [legacy-core.js](src/js/legacy-core.js) renders and toggles the fallback card. Bucket coverage follows the SDK’s integer buckets. A 99% allocation leaves bucket 99 uncovered. A 99.5% allocation covers it.
- Form serialization, validation and JSON editing support the optional pair. The form preserves typed values through a temporary visibility change. Saving full coverage, switching to a static event, or clearing both fields omits the pair.
- [configuration.js](src/js/pages/configuration.js) removes an omitted fallback when merging event edits with the original snapshot. The temporary workspace preserves valid fallback fields and [api-service.js](src/js/services/api-service.js) strips workspace metadata for export.
- The dashboard reserves `__unassigned` as SDK metadata. The configured `tracking_rec` is the telemetry value carried through the impression tag.

## Acceptance checks

- Partial coverage shows one card per experiment event, with independent values. Static events have no card.
- Changing 80% to 100% and back before saving restores typed values. Saving at 100% or converting to static omits the property. Check 99% and 99.5% as boundary cases.
- Clearing both fields removes a previously saved pair. Entering one field produces an event-specific error. JSON apply, save, reopen, and export preserve a valid pair.
- Existing configs with full or partial allocation still open and save. Config exports preserve the assigned variants and manifest format.

Verify deployment alongside the [SDK routing contract](../sdk/hotfix-unassigned-routing.md).
