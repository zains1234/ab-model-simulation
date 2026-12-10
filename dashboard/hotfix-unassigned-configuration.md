# Dashboard hotfix for unassigned event configuration

Add an **Unassigned** card inside each experiment event in **Variant configuration**. The card contains **URL** and **Tracking Rec**. Show it when a valid allocation leaves at least one SDK bucket uncovered. Static events already have their own URL and tracking code and keep their existing form.

## Config contract

Add optional `events.<event_key>.unassigned` to schema-version-2 experiment events. The following event fragment assumes modelA has 60% and modelB has 20%, leaving buckets 80–99 uncovered. The URLs are illustrative.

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

Both fields may be left blank to retain legacy behavior. When either is set, require both as trimmed nonempty strings. Use a dedicated tracking code that downstream tracking can distinguish from the model codes. Keep model names, percentages, event keys, and manifest schema version 3 in their existing structures. The deployed 60/40 example has full coverage and requires no migration.

## Implementation

- In [configuration.html](src/pages/configuration.html) and [configuration.css](src/css/pages/configuration.css), follow the existing Variant configuration layout and reuse the variant card and input grid styles where possible.
- In [legacy-core.js](src/js/legacy-core.js), extend `renderEventFields` and `updateModelTotalPercentage` to render and toggle the card without rebuilding unrelated inputs on each percentage keystroke. Match SDK `select` by checking whether bucket 99 remains uncovered after summing valid allocations in model order. A 99% total leaves bucket 99 uncovered. A 99.5% total covers it. Hide the card while allocations are invalid and preserve the existing validation errors.
- Extend `currentEvents`, `validate`, `validateVariantJson`, and `applyVariantJson` so the form and JSON editor round-trip the optional pair and surface event-specific errors. Use the existing event synchronization path for model add, remove, and rename. Preserve typed values during temporary visibility changes within the same edit. Clear the saved pair if the event becomes static or the allocation covers every bucket.
- In [configuration.js](src/js/pages/configuration.js), account for the `currentData` merge of old and new event properties. Explicitly remove an inapplicable or cleared `unassigned` property after merging so it cannot come back from the original snapshot. Ensure dirty-state comparison detects clearing a saved pair.
- Verify `migrateExperiment`, TEMP save and reopen, duplication, and the manual export flow. [api-service.js](src/js/services/api-service.js) already clones the payload for export and removes workspace metadata. The saved event property should carry through that path.

## Acceptance checks

- Partial coverage shows one card per experiment event, with independent values. Static events have no card.
- Changing 80% to 100% and back before saving restores typed values. Saving at 100% or converting to static omits the property. Check 99% and 99.5% as boundary cases.
- Clearing both fields removes a previously saved pair. Entering one field produces an event-specific error. JSON apply, save, reopen, and export preserve a valid pair.
- Existing configs with full or partial allocation still open and save. Config exports preserve the assigned variants and manifest format.

Deploy alongside the [SDK hotfix](../sdk/hotfix-unassigned-routing.md).
