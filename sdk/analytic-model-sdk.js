(function (w) {
  "use strict";

  // Main SDK object and runtime state.
  var S = {
    version: "1.2.2",
    ready: null,
    state: {
      status: "idle",
      assignment: null,
      assignments: {},
      debug: {},
    },
  };

  // Returns true when the user ID is missing or still contains an
  // unresolved GTM variable such as {{User ID}}.
  function unresolved(v) {
    return (
      v == null ||
      !String(v).trim() ||
      /^\{\{[^}]+\}\}$/.test(String(v).trim())
    );
  }

  // Deep-clone JSON-compatible values before exposing or modifying them.
  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  // Checks whether all configured experiment target fields match the
  // runtime context supplied by GTM.
  function match(target, ctx) {
    return Object.keys(target || {}).every(function (k) {
      return ctx[k] != null && String(ctx[k]) === String(target[k]);
    });
  }

  // Finds conflicting active experiments that control the same
  // event key.
  function conflicts(xs) {
    var o = {},
      out = [];

    xs.forEach(function (e) {
      Object.keys(e.events || {}).forEach(function (k) {
        (o[k] || (o[k] = [])).push(e.id);
      });
    });

    Object.keys(o).forEach(function (k) {
      if (o[k].length > 1) {
        out.push({
          key: k,
          experiments: o[k],
        });
      }
    });

    return out;
  }

  // Validates the model list.
  // The total may now be LESS than 100%.
  // Any remaining percentage represents users who are not assigned
  // to a model.
  function validateModels(ms) {
    if (!Array.isArray(ms) || ms.length < 2) {
      throw Error("At least 2 models required");
    }

    var t = 0,
      n = {};

    ms.forEach(function (m) {
      if (!m.name || n[m.name]) {
        throw Error("Model names must be unique");
      }

      n[m.name] = 1;

      if (
        !Number.isFinite(Number(m.percentage)) ||
        Number(m.percentage) < 0
      ) {
        throw Error("Invalid percentage for model " + m.name);
      }

      t += Number(m.percentage);
    });

    // Model coverage can be partial, but cannot exceed 100%.
    // Example: 40% + 40% = 80%, so 20% remains unassigned.
    if (t <= 0) {
      throw Error("Model percentages must be greater than 0% in total");
    }

    if (t > 100 + 1e-9) {
      throw Error("Model percentages must not exceed 100%");
    }
  }

  // Validates either a static event or an experiment event.
  function validateEvent(c, ms, eventKey) {
    if (!c || typeof c !== "object") {
      throw Error("Invalid event");
    }

    // Static events do not participate in model assignment.
    if (c.type === "static") {
      if (!String(c.url || "").trim()) {
        throw Error("Static event URL is required");
      }

      if (!String(c.tracking_rec || "").trim()) {
        throw Error("Static event tracking_rec is required");
      }

      return;
    }

    // Experiment events must have configuration for every model.
    if (
      c.type === "experiment" &&
      c.models &&
      typeof c.models === "object"
    ) {
      if (Object.prototype.hasOwnProperty.call(c, "unassigned")) {
        var pair = c.unassigned;
        if (
          !pair || typeof pair !== "object" || Array.isArray(pair) ||
          typeof pair.url !== "string" || !pair.url.trim() ||
          typeof pair.tracking_rec !== "string" || !pair.tracking_rec.trim()
        ) {
          throw Error(eventKey + ": Unassigned URL and tracking_rec must be nonempty strings");
        }
      }

      ms.forEach(function (m) {
        var r = c.models[m.name];

        if (!r || !String(r.url || "").trim()) {
          throw Error("Missing URL for " + m.name);
        }

        if (!String(r.tracking_rec || "").trim()) {
          throw Error("Missing tracking_rec for " + m.name);
        }
      });

      return;
    }

    throw Error("Invalid event type");
  }

  // Select a model using the 0-99 assignment bucket and cumulative
  // percentages.
  //
  // Example: modelA=50, modelB=30
  // 0-49 -> modelA
  // 50-79 -> modelB
  // 80-99 -> no model / unassigned
  function select(ms, b) {
    var x = 0;

    for (var i = 0; i < ms.length; i++) {
      x += Number(ms[i].percentage);

      if (b < x) {
        return ms[i];
      }
    }

    // The bucket is outside the configured model coverage.
    // This is expected when model percentages total less than 100%.
    return null;
  }

  // Creates a SHA-256 hash used for deterministic assignment.
  async function sha256(s) {
    var b = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(s),
    );

    return Array.from(new Uint8Array(b))
      .map(function (x) {
        return x.toString(16).padStart(2, "0");
      })
      .join("");
  }

  // Converts the first part of the SHA-256 hash into a bucket 0-99.
  function bucket(h) {
    return parseInt(h.slice(0, 8), 16) % 100;
  }

  // Loads JSON configuration from the CDN.
  async function get(url) {
    var r = await fetch(url);

    if (!r.ok) {
      throw Error("HTTP " + r.status + " loading " + url);
    }

    return r.json();
  }

  // Builds window.experimentAssignments from the selected experiment.
  // Static events are always included when an experiment matches.
  // Experiment events use the assigned model or the configured unassigned route.
  function build(exp, chosen, unassignedEventKeys) {
    var out = {};

    if (exp) {
      Object.keys(exp.events || {}).forEach(function (k) {
        var c = exp.events[k];

        // Static event: does not depend on the assigned model.
        if (c && c.type === "static") {
          var staticValue = clone(c);
          delete staticValue.type;
          staticValue.experiment_name = exp.name;
          out[k] = staticValue;
          return;
        }

        // Experiment event: use the selected model or the unassigned route.
        if (c && c.type === "experiment") {
          var m = chosen[k];

          if (!m) {
            if (c.unassigned) {
              out[k] = {
                url: c.unassigned.url.trim(),
                tracking_rec: c.unassigned.tracking_rec.trim(),
                experiment_name: exp.name,
              };
              unassignedEventKeys[k] = true;
            }
            return;
          }

          var selected = c.models[m.name];

          if (!selected) {
            throw Error(
              "Selected model " +
                m.name +
                " is missing from event " +
                k,
            );
          }

          out[k] = clone(selected);
          out[k].experiment_name = exp.name;
        }
      });
    }

    return out;
  }

  // Builds static events from multiple matching experiments.
  // This is used when multiple experiments match the current context.
  function buildStatic(exps) {
    var out = {};

    exps.forEach(function (exp) {
      Object.keys(exp.events || {}).forEach(function (k) {
        var c = exp.events[k];

        if (c && c.type === "static") {
          var staticValue = clone(c);
          delete staticValue.type;
          staticValue.experiment_name = exp.name;
          out[k] = staticValue;
        }
      });
    });

    return out;
  }

  // Builds the assignment information exposed to impression tracking.
  // Each event key points to the experiment that owns it.
  function buildExperimentAssignments(assignments, unassignedEvents) {
    var out = {};

    Object.keys(assignments).forEach(function (experimentId) {
      var item = assignments[experimentId];

      Object.keys(item.eventKeys || {}).forEach(function (k) {
        out[k] = {
          status: item.status,
          experimentId: item.experimentId,
          experimentName: item.experimentName,
          experimentVersion: item.experimentVersion,
          assignedModel: item.assignedModel,
        };
        if (unassignedEvents[experimentId][k]) {
          out[k].variantId = "__unassigned";
        }
      });
    });

    return out;
  }

  // Initializes the SDK, loads active experiments, resolves targeting,
  // performs deterministic assignment, and builds window.experimentAssignments.

  // Local cache helpers.
  // Cache keys are scoped to the user, context, and config URL.
  // The cache is a fast initial value only; index.json remains authoritative.
  var CACHE_PREFIX = "analyticModelSDK:cache:v2:";

  function cacheKeyFor(o) {
    var source = JSON.stringify({
      configUrl: String(o.configUrl || ""),
      userId: String(o.userId == null ? "" : o.userId),
      context: o.context || {},
      experimentName: o.experimentName || "",
    });

    return CACHE_PREFIX + encodeURIComponent(source);
  }

  function readCache(key) {
    try {
      var raw = w.localStorage.getItem(key);

      if (!raw) {
        return null;
      }

      var cached = JSON.parse(raw);

      if (
        !cached ||
        cached.cacheSchema !== 1 ||
        !cached.metadata ||
        !cached.experimentAssignments ||
        !cached.dsrecExperiments
      ) {
        w.localStorage.removeItem(key);
        return null;
      }

      return cached;
    } catch (err) {
      // localStorage may be disabled or unavailable.
      return null;
    }
  }

  function clearCache(key) {
    try {
      if (key) {
        w.localStorage.removeItem(key);
      }
    } catch (err) {
      // Storage errors must not break the SDK.
    }
  }

  function writeCache(key, metadata, validUserId) {
    if (!key || !metadata || !validUserId) {
      return;
    }

    try {
      w.localStorage.setItem(
        key,
        JSON.stringify({
          cacheSchema: 1,
          metadata: metadata,
          experimentAssignments: w.experimentAssignments || {},
          dsrecExperiments: w.dsrecExperiments || {},
        })
      );
    } catch (err) {
      // Quota/private-mode errors must not break assignment or tracking.
    }
  }

  function sameManifestVersion(cached, manifest) {
    var currentVersion = manifest.config_version || null;
    var currentGeneratedAt = manifest.generated_at || null;

    var oldVersion =
      (cached &&
        cached.metadata &&
        cached.metadata.config_version) ||
      null;

    var oldGeneratedAt =
      (cached &&
        cached.metadata &&
        cached.metadata.generated_at) ||
      null;

    // At least one metadata field must be published for safe invalidation.
    if (!currentVersion && !currentGeneratedAt) {
      return false;
    }

    return (
      currentVersion === oldVersion &&
      currentGeneratedAt === oldGeneratedAt
    );
  }

  S.init = async function (o) {
    if (S.ready) return S.ready;

    S.ready = (async function () {
      var cacheKey = null;
      var cachedSnapshot = null;
      var cacheMetadata = null;
      var validUserId = false;

      try {
        if (!o || !o.configUrl) {
          throw Error("configUrl is required");
        }

        var ctx = o.context || {};

        validUserId = !unresolved(o.userId);

        // Publish cached output immediately, before waiting for the CDN.
        // The manifest is fetched next and remains the source of truth.
        if (validUserId) {
          cacheKey = cacheKeyFor(o);
          cachedSnapshot = readCache(cacheKey);

          if (cachedSnapshot) {
            w.experimentAssignments = clone(
              cachedSnapshot.experimentAssignments
            );

            w.dsrecExperiments = clone(
              cachedSnapshot.dsrecExperiments
            );

            S.state.status = "cache_pending_validation";
          }
        }

        var man = await get(o.configUrl);

        // Invalidate cached output when either published metadata field differs.
        if (
          cachedSnapshot &&
          !sameManifestVersion(cachedSnapshot, man)
        ) {
          clearCache(cacheKey);
          cachedSnapshot = null;

          w.experimentAssignments = {};
          w.dsrecExperiments = {};
        }

        cacheMetadata = {
          config_version: man.config_version || null,
          generated_at: man.generated_at || null,
        };

        // The manifest uses schema version 3.
        if (man.schema_version !== 3) {
          throw Error(
            "Unsupported manifest schema version: " +
              man.schema_version
          );
        }

        var list = [];
        var listHashes = [];

        // First filter using the lightweight manifest.
        // This prevents downloading experiment JSON files that
        // cannot possibly match the current page/context.
        var candidates = (man.experiments || []).filter(function (e0) {
          return (
            e0.status === "active" &&
            match(e0.target, ctx) &&
            (
              !o.experimentName ||
              String(e0.name || "").trim().toLowerCase() === String(o.experimentName).trim().toLowerCase()
            )
          );
        });

        // Load matching experiment JSON files in parallel.
        // Only experiments that passed the lightweight manifest
        // target check are downloaded.
        var loaded = await Promise.all(
          candidates.map(function (e0) {
            // Start the config request and deterministic hash together.
            // Hashing can finish while the experiment JSON is downloading.
            return Promise.all([
              get(new URL(e0.config_url, o.configUrl)),
              validUserId
                ? sha256(e0.id + ":" + String(o.userId))
                : Promise.resolve(null),
            ]).then(function (result) {
              return {
                experiment: result[0],
                hash: result[1],
              };
            });
          }),
        );

        // Validate every matching experiment configuration.
        loaded.forEach(function (loadedItem) {
          var e = loadedItem.experiment;

          if (e.schema_version !== 2) {
            throw Error(
              "Unsupported experiment schema version: " +
                e.schema_version,
            );
          }

          validateModels(e.models);

          Object.keys(e.events || {}).forEach(function (k) {
            validateEvent(e.events[k], e.models, k);
          });

          // Validate target again using the actual experiment JSON.
          // The manifest is the lightweight filter, while the experiment
          // JSON remains the authoritative configuration.
          if (e.status === "active" && match(e.target, ctx)) {
            list.push(e);
            listHashes.push(loadedItem.hash);
          }
        });

        // Never randomly choose between conflicting experiments.
        // Multiple experiments are allowed only when they own different
        // event keys.
        var cs = conflicts(list);

        if (cs.length) {
          S.state.status = "conflict";
          w.experimentAssignments = {};
          w.dsrecExperiments = {};
          throw Error("Conflicting active experiments");
        }

        // If there are no matching experiments, there is nothing
        // to assign. The SDK still reaches the ready state so that
        // impression tags waiting for experiment-model_sdk_ready
        // can continue their normal flow.
        if (!list.length) {
          w.experimentAssignments = {};
          w.dsrecExperiments = {};

          S.state.status = "no_matching_experiment";
          S.state.assignments = {};
          S.state.debug = {
            status: S.state.status,
            context: clone(ctx),
            assignments: {},
          };

          return;
        }

        // Without a valid user ID there is no deterministic assignment.
        // Static events can still be used because they do not
        // require model assignment.
        if (!validUserId) {
          w.experimentAssignments = buildStatic(list);
          w.dsrecExperiments = {};

          S.state.status = "no_user_id";
          S.state.assignments = {};
          S.state.debug = {
            status: S.state.status,
            context: clone(ctx),
            assignments: {},
          };

          return;
        }

        // Final event object.
        // Each matching experiment contributes its own event keys.
        var finalConfig = {};

        // Stores assignment information for every matching experiment.
        var assignments = {};
        var unassignedEvents = Object.create(null);

        // Process every matching experiment independently.
        // Each experiment gets its own deterministic assignment using
        // experiment ID + user ID.
        for (var i = 0; i < list.length; i++) {
          var e = list[i];

          // Experiment ID + user ID creates an experiment-specific deterministic
          // assignment. The same user can therefore be assigned differently
          // in different experiments.
          // Hashing was started in parallel with the config fetch above.
          var h = listHashes[i];
          var b = bucket(h);
          var chosen = {};
          var assigned = null;
          var selectedModel = select(e.models, b);

          // Select the model once, then reuse it for every experiment event key.
          Object.keys(e.events || {}).forEach(function (k) {
            var c = e.events[k];

            if (c.type === "experiment") {
              // null means the bucket is outside the configured model coverage.
              if (selectedModel) {
                chosen[k] = selectedModel;

                if (assigned === null) {
                  assigned = selectedModel.name;
                }
              }
            }
          });

          // Build this experiment's event configuration.
          var unassignedEventKeys = Object.create(null);
          var experimentConfig = build(e, chosen, unassignedEventKeys);
          unassignedEvents[e.id] = unassignedEventKeys;

          // Merge this experiment into the final event object.
          Object.keys(experimentConfig).forEach(function (k) {
            finalConfig[k] = experimentConfig[k];
          });

          // Track every event key owned by this experiment.
          var eventKeys = {};

          Object.keys(e.events || {}).forEach(function (k) {
            eventKeys[k] = true;
          });

          // Record whether this experiment assigned the user to a model.
          if (assigned === null) {
            assignments[e.id] = {
              status: "unassigned",
              experimentId: e.id,
              experimentName: e.name,
              experimentVersion: e.version,
              hash: h,
              bucket: b,
              assignedModel: null,
              eventKeys: eventKeys,
            };
          } else {
            assignments[e.id] = {
              status: "assigned",
              experimentId: e.id,
              experimentName: e.name,
              experimentVersion: e.version,
              hash: h,
              bucket: b,
              assignedModel: assigned,
              eventKeys: eventKeys,
            };

            // Only send the assignment event when a model was actually assigned.
            // Unassigned users are intentionally not counted as model assignments.
            if (w.dataLayer) {
              w.dataLayer.push({
                event: "experiment_model_assigned",
                user_id: String(o.userId),
                experiment_id: e.id,
                experiment_name: e.name,
                experiment_version: e.version,
                assigned_model: assigned,
                bucket: b,
              });
            }
          }
        }

        // Expose the final frontend object.
        w.experimentAssignments = finalConfig;

        // Expose event-key-level experiment information.
        // Impression tracking can use:
        // window.dsrecExperiments["newsfeed"]
        w.dsrecExperiments =
          buildExperimentAssignments(assignments, unassignedEvents);

        // Keep the complete assignment information in SDK state.
        S.state.assignments = assignments;

        // Keep the original assignment field useful for single-experiment
        // situations. When multiple experiments exist, it contains the
        // assignment of the first matching experiment.
        var assignmentIds = Object.keys(assignments);

        if (assignmentIds.length === 1) {
          S.state.assignment = 
            clone(assignments[assignmentIds[0]]);
          delete S.state.assignment.eventKeys;
        } else {
          S.state.assignment = null;
        }

        // Determine overall SDK status.
        var hasAssigned = assignmentIds.some(function (id) {
          return assignments[id].status === "assigned";
        });

        var hasUnassigned = assignmentIds.some(function (id) {
          return assignments[id].status === "unassigned";
        });

        if (hasAssigned) {
          S.state.status = "assigned";
        } else if (hasUnassigned) {
          S.state.status = "unassigned";
        } else {
          S.state.status = "ready";
        }

        S.state.debug = {
          status: S.state.status,
          context: clone(ctx),
          assignments: clone(assignments),
        };
      } catch (err) {
        S.state.status = "error";
        S.state.error = err.message;
        S.state.assignments = {};
        S.state.assignment = null;

        // Do not keep an unvalidated cached result active if the manifest
        // cannot be fetched or parsed.
        if (cachedSnapshot) {
          clearCache(cacheKey);

          w.experimentAssignments = {};
          w.dsrecExperiments = {};
        } else {
          w.experimentAssignments =
            w.experimentAssignments || {};

          w.dsrecExperiments = {};
        }
      } finally {
        S.state.ready = true;

        // Save successful output for a faster subsequent page load.
        // Never cache assignments when the user ID is missing/unresolved.
        if (
          S.state.status !== "error" &&
          cacheMetadata &&
          validUserId
        ) {
          writeCache(cacheKey, cacheMetadata, validUserId);
        }

        // Always fire the SDK ready event.
        // This fires even when no experiment matches, the user ID is missing,
        // the user is unassigned, or an SDK error occurs.
        if (w.dataLayer) {
          w.dataLayer.push({
            event: "experiment-model_sdk_ready",
          });
        }
      }

      return S.getDebugInfo();
    })();

    return S.ready;
  };

  // Returns the deterministic assignment information.
  // For multiple experiments, use getDebugInfo().assignments
  // or window.dsrecExperiments for event-key-level lookup.
  S.getAssignment = function () {
    return clone(S.state.assignment);
  };

  // Returns the final event configuration consumed by the frontend.
  S.getConfig = function () {
    return w.experimentAssignments ? clone(w.experimentAssignments) : null;
  };

  // Returns the SDK state for debugging.
  S.getDebugInfo = function () {
    return clone(S.state);
  };

  // Internal utilities used by the dashboard simulation and automated tests.
  S._test = {
    sha256: sha256,
    bucket: bucket,
    select: select,
    targetMatches: match,
    findConflicts: conflicts,
    validateModels: validateModels,
  };

  // Expose the SDK globally.
  w.AnalyticModelSDK = S;
})(window);