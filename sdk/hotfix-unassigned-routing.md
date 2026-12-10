# SDK hotfix for unassigned event routing and tracking

Update [analytic-model-sdk.js](analytic-model-sdk.js) to consume the optional `events.<event_key>.unassigned` object defined in the [dashboard hotfix](../dashboard/hotfix-unassigned-configuration.md). Keep experiment schema version 2 and manifest schema version 3.

## Routing and metadata

- Extend `validateEvent` to validate the optional pair on experiment events. If present, require an object with nonempty string `url` and `tracking_rec` values. Include the event key in validation errors. Follow the existing invalid-config error path for malformed entries.
- In `build`, resolve experiment events from `c.models[selectedModel.name]` when a model was selected. For an uncovered bucket, use `c.unassigned` when configured and omit that event key when absent. Publish the resolved URL and tracking code in `window.experimentAssignments[eventKey]` using the existing shape, including `experiment_name`.
- Preserve the existing hash input, bucket calculation, and model selection order. Keep assignment state at `status: "unassigned"` with `assignedModel: null` for uncovered users and keep `experiment_model_assigned` restricted to actual model assignments. Continue to emit the SDK-ready event.
- Expose an additive `variantId: "__unassigned"` in `window.dsrecExperiments[eventKey]` only for an experiment event that actually resolved to its unassigned configuration. Have `buildExperimentAssignments` consume the per-event routing outcome, since experiment-level status alone also covers static events and experiment events with no configured fallback. Check for collisions with existing model IDs before adopting the marker and reserve it for future model IDs in the dashboard.
- Keep the valid-user-ID and targeting gates in `init`. A missing user ID uses the existing static-only path. Target mismatches receive no experiment configuration. Invalidate pre-hotfix SDK snapshots by versioning the cache schema or namespace so cached metadata follows the updated contract.

## Impression integration

[stable-tag.html](../gtm/stable-tag.html) initializes the SDK with a visitor ID derived from the first three `__dtma` segments. The repository tag does not serialize impression payloads. Verify the deployed impression consumer reads the resolved URL and `tracking_rec`, and maps the per-event `experimentId` and `variantId` to `e.abtest.experiment_id` and `e.abtest.variant_id` for fallback impressions. Update that consumer if it currently reads only `assignedModel` or skips impressions for unassigned status. Confirm assigned and static impressions retain their current tracking.

After verifying a real payload, use the [query rules](../dashboard/query.md) to count distinct `unique_visitor` values across recorded fallback impressions. This measures visitors with a recorded impression across the selected window. An eligible visitor who never generates an impression is outside this count.

```sql
SELECT COUNT(DISTINCT unique_visitor) AS unassigned_unique_visitors
FROM `detikcom-179007.detik_impression_analytic.impression_raw`
CROSS JOIN UNNEST(events) AS e
WHERE TIMESTAMP_TRUNC(window_start, HOUR) = TIMESTAMP("2026-12-03T16:00:00")
  AND e.abtest.experiment_id = "recommendation_detikcom_001"
  AND e.abtest.variant_id = "__unassigned";
```

Replace the example hour with the rollout measurement window. Distinct visitor counting avoids counting repeat impressions and duplicated rows for the same visitor more than once.

## Acceptance and rollout

- With a 60/20 allocation, check buckets 79 and 80. Bucket 79 gets modelB. Bucket 80 gets each configured fallback and omits experiment event keys with no fallback. Static keys still resolve. Confirm no model assignment event fires for bucket 80 and the ready event fires for both cases.
- Verify 60/40 and 99.5% total allocations never use the fallback. Verify old partial configs still omit uncovered experiment event keys. Exercise malformed config, no visitor ID, target mismatch, and both cold and warm caches.
- Verify an actual fallback impression contains the dedicated tracking code and the experiment and variant IDs. Verify that duplicate impressions for one visitor count once.
- Release the SDK and verify the impression consumer first. Then publish a new versioned experiment file and refresh the manifest metadata through the existing manual deployment flow.
