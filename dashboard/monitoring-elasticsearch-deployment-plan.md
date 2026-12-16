# Monitoring data import and Elasticsearch deployment plan

Use the 9 December 2026 CSV exports as the first historical import. A private converter reads daily CSV folders and builds monitoring aggregates. Local Express already reads those aggregates from Elasticsearch. A deployed dashboard requires an authenticated API with private Elasticsearch access.

```text
Private daily CSVs → validate and aggregate → Elasticsearch read alias
Browser → same-origin Express monitoring API → Elasticsearch read alias
```

## 1. Keep source data outside public serving before deployment

The daily aggregate CSV exports live under `data/DD-MM-YYYY/`. [server.js](server.js) serves `public/assets` at `/assets`, and [vite.config.js](vite.config.js) copies `public` into the build. The workbook contains visitor identifiers. Move it into approved private storage outside web roots, deployment artifacts and Git. Add an ignore rule for local import files and a build check that rejects raw workbooks and extracts. Rebuild and verify the workbook URL returns 404 through both Express and the deployed host. If a copy was already published, remove it from the origin, purge caches and contact the data owner to assess exposure.

## 2. Validate and convert daily CSV exports

This plan uses [Excel reconciliation reference](monitoring-excel-reconciliation.md) as the source for workbook structure and reconciliation targets. During implementation, select the exact `Rekomendasi` label for the first import and report any missing visitor IDs before publishing.

1. Use the [daily extraction query](monitoring-bigquery-extraction.md#single-daily-extraction-query) to prepare the workbook calculations privately. The `Raw Data` sheet feeds those calculations. Export the calculated sheets into the corresponding date folder for the [CSV converter](monitoring-report-import.md#convert-daily-csv-folders-into-inbox-json). Keep the raw rows in the source workbook. Use the [Excel reconciliation reference](monitoring-excel-reconciliation.md) to check the workbook totals.
2. Check uniqueness at the extraction grain of date, hour, visitor, experiment, variant, channel and placement. Fail and investigate duplicate keys before publishing. This check cannot detect duplicated events already counted upstream inside a group. Future exports should use the approved deduplicated source or a reconciled equivalent.
3. Create an explicit attribution mapping for the source label `Rekomendasi` to `recommendation_detikcom_001`. Confirm the effective config version for the reporting date with the experiment owner. The extract carries no version, so use verified import metadata before exposing that date under v1.3. Map `modelA` and `modelB` to the configured variants and classify the `model` rows using the verified placement and tracking mapping. Keep static traffic separate from fallback traffic. Use a fallback label only where the recorded tracking code and placement establish fallback attribution.
4. Sum impressions and click events. Count each visitor with a nonblank ID and at least one impression once per requested scope and period, including the overall period, variant, variant and placement, and daily scopes. Keep otherwise valid blank-ID rows in event totals and report their impact separately for reconciliation. Build the full-period distinct counts directly from the contributing private rows. Daily or per-variant counts can overlap and cannot be summed into a period total. CTR is summed clicks divided by summed impressions. Use null for zero denominators. Compute lift against the approved baseline and expected exposure from the documented allocation denominator.
5. Reconcile an all-placement report against the workbook Summary and per-placement figures. Record the difference between this scope and experiment-only comparisons. The current service sums configured variants for headline CTR, while the workbook Summary includes the static placement rows. Keep the existing comparison view scoped to configured experiment placements and label the scope. If the headline must reproduce the workbook Summary, add explicit all-placement totals and label them separately. Reconcile the expected-user denominator flagged in [the Excel reconciliation reference](monitoring-excel-reconciliation.md) before publishing allocation health.
6. Initially publish the single available Jakarta day and expose its date in the dashboard. For future multi-day windows, compute an exact aggregate for each supported window from private source partitions. Recompute affected windows when a day is replaced. Allow any valid selection up to 31 WIB days. Return available coverage and preserve published zero counts. Return JSON `null` when no report is fully contained in the selection.

Use the figures documented in [the Excel reconciliation reference](monitoring-excel-reconciliation.md) as acceptance targets. Its Summary reports 2,849,671 impressions and 99,520 clicks across all placements. Its modelA and modelB rows sum to 2,511,920 impressions and 97,685 clicks. Validate both scopes during import.

## 3. Store aggregate reports in Elasticsearch

Use the [private report importer](monitoring-report-import.md) to validate and create daily reports from individual files or a batch inbox. Existing documents are skipped.

### Current staging endpoint

The data team supplied `http://10.250.1.170/ab-test-monitoring/_search` for staging searches. The base URL is `http://10.250.1.170`. The supplied mapping shows `ab-test-monitoring` as an alias for `ab-test-monitoring-v1`. Confirm the write target with the data team if the alias changes. A read-only staging search confirmed a December 9 aggregate. Connectivity from any deployed API host still needs verification.

The data team has replaced top-level `experimentId` with `experimentName`. Use the canonical experiment name for new imports. The Express adapter searches by `experimentName.keyword`, config version, and scope, with a range filter for fully contained periods. Confirm backend network access to the private address, read-only credentials, and the TLS endpoint before connecting a deployed API. Keep the Elasticsearch connection settings on the server, including when the frontend is hosted on Vercel.

### Current Elasticsearch mapping

The data team supplied this mapping for index `ab-test-monitoring-v1` and alias `ab-test-monitoring`.

- Use top-level `experimentName`, such as `"Rekomendasi"`, in new reports. It is mapped as `text` with a `keyword` subfield. Use `experimentName.keyword` for exact-match Elasticsearch queries.
- The strict mapping has no top-level `experimentId` or `importedAt`. Leave those fields out of uploads. The separate `experiment.id` field remains mapped inside the experiment metadata.
- `startDate` and `endDate` use `strict_date` (`YYYY-MM-DD`). The dashboard requires the report start to be on or after the selected start and the report end to be on or before the selected end. Daily rows use a WIB calendar `date` and hourly rows use a UTC `bucketStart`.
- Daily, hourly, model, and placement arrays use nested fields. The index sets a limit of 10,000 nested objects per document.

<details>
<summary>Full current mapping, alias, and index settings supplied by the data team</summary>

```json
{
  "ab-test-monitoring-v1": {
    "aliases": {
      "ab-test-monitoring": {}
    },
    "mappings": {
      "dynamic": "strict",
      "properties": {
        "configVersion": {
          "type": "keyword",
          "ignore_above": 64
        },
        "counts": {
          "properties": {
            "daily": {
              "type": "nested",
              "properties": {
                "date": {
                  "type": "date",
                  "format": "strict_date"
                },
                "exposedUsers": {
                  "type": "long"
                },
                "models": {
                  "type": "nested",
                  "properties": {
                    "exposedUsers": {
                      "type": "long"
                    },
                    "name": {
                      "type": "keyword",
                      "ignore_above": 128
                    }
                  }
                },
                "placements": {
                  "type": "nested",
                  "properties": {
                    "clicks": {
                      "type": "long"
                    },
                    "eventKey": {
                      "type": "keyword",
                      "ignore_above": 256
                    },
                    "exposedUsers": {
                      "type": "long"
                    },
                    "impressions": {
                      "type": "long"
                    },
                    "model": {
                      "type": "keyword",
                      "ignore_above": 128
                    }
                  }
                }
              }
            },
            "exposedUsers": {
              "type": "long"
            },
            "hourly": {
              "type": "nested",
              "properties": {
                "bucketStart": {
                  "type": "date",
                  "format": "strict_date_time||strict_date_time_no_millis"
                },
                "placements": {
                  "type": "nested",
                  "properties": {
                    "clicks": {
                      "type": "long"
                    },
                    "eventKey": {
                      "type": "keyword",
                      "ignore_above": 256
                    },
                    "impressions": {
                      "type": "long"
                    },
                    "model": {
                      "type": "keyword",
                      "ignore_above": 128
                    }
                  }
                }
              }
            },
            "models": {
              "type": "nested",
              "properties": {
                "clicks": {
                  "type": "long"
                },
                "exposedUsers": {
                  "type": "long"
                },
                "impressions": {
                  "type": "long"
                },
                "name": {
                  "type": "keyword",
                  "ignore_above": 128
                }
              }
            },
            "period": {
              "properties": {
                "endDate": {
                  "type": "date",
                  "format": "strict_date"
                },
                "startDate": {
                  "type": "date",
                  "format": "strict_date"
                }
              }
            },
            "placements": {
              "type": "nested",
              "properties": {
                "clicks": {
                  "type": "long"
                },
                "eventKey": {
                  "type": "keyword",
                  "ignore_above": 256
                },
                "exposedUsers": {
                  "type": "long"
                },
                "impressions": {
                  "type": "long"
                },
                "model": {
                  "type": "keyword",
                  "ignore_above": 128
                }
              }
            }
          }
        },
        "endDate": {
          "type": "date",
          "format": "strict_date"
        },
        "experiment": {
          "properties": {
            "baseline": {
              "properties": {
                "label": {
                  "type": "text",
                  "fields": {
                    "keyword": {
                      "type": "keyword",
                      "ignore_above": 256
                    }
                  }
                },
                "model": {
                  "type": "keyword",
                  "ignore_above": 128
                }
              }
            },
            "eventKeys": {
              "type": "keyword",
              "ignore_above": 256
            },
            "id": {
              "type": "keyword",
              "ignore_above": 256
            },
            "models": {
              "type": "nested",
              "properties": {
                "name": {
                  "type": "keyword",
                  "ignore_above": 128
                },
                "weight": {
                  "type": "scaled_float",
                  "scaling_factor": 100
                }
              }
            },
            "name": {
              "type": "text",
              "fields": {
                "keyword": {
                  "type": "keyword",
                  "ignore_above": 256
                }
              }
            },
            "status": {
              "type": "keyword",
              "ignore_above": 64
            },
            "target": {
              "properties": {
                "environment": {
                  "type": "keyword",
                  "ignore_above": 64
                },
                "feature": {
                  "type": "keyword",
                  "ignore_above": 128
                },
                "platform": {
                  "type": "text",
                  "fields": {
                    "keyword": {
                      "type": "keyword",
                      "ignore_above": 256
                    }
                  }
                },
                "project": {
                  "type": "keyword",
                  "ignore_above": 128
                }
              }
            },
            "version": {
              "type": "keyword",
              "ignore_above": 64
            }
          }
        },
        "experimentName": {
          "type": "text",
          "fields": {
            "keyword": {
              "type": "keyword",
              "ignore_above": 256
            }
          }
        },
        "schemaVersion": {
          "type": "integer"
        },
        "scope": {
          "type": "keyword",
          "ignore_above": 128
        },
        "sourceChecksum": {
          "type": "keyword",
          "doc_values": false,
          "ignore_above": 128
        },
        "startDate": {
          "type": "date",
          "format": "strict_date"
        }
      }
    },
    "settings": {
      "index": {
        "codec": "best_compression",
        "routing": {
          "allocation": {
            "include": {
              "_tier_preference": "data_content"
            }
          }
        },
        "mapping": {
          "coerce": "false",
          "nested_objects": {
            "limit": "10000"
          },
          "ignore_malformed": "false"
        },
        "number_of_shards": "1",
        "provided_name": "ab-test-monitoring-v1",
        "creation_date": "1797325356256",
        "number_of_replicas": "1",
        "uuid": "G29kFr-xQTObOki4vY8JKQ",
        "version": {
          "created": "9039002"
        }
      }
    }
  }
}
```

</details>

### Target report mapping and release

- Create a versioned index such as `monitoring-reports-v1-000001` with a read alias `monitoring-reports-read`. In the first release, store one bounded document per experiment name, scope and inclusive reporting window. Use `experimentName` (such as `Rekomendasi`), scope and window dates as the input to a deterministic document ID. Add config version to the key if distinct versions of the same window need separate reports. Include experiment metadata, date range, scope, schema version, source checksum and the normalized `MonitoringCounts` object. Keep visitor IDs and raw rows exclusively in the private import environment.
- Define a strict mapping for the report envelope. Use exact-match keyword fields or subfields for experiment names, scopes, and config versions. Use date fields for report windows. Add a mapping for an import timestamp before including one. If the API retrieves the normalized counts as a whole, store that validated object with indexing disabled and enforce its field types and size in application validation. Keep ES requests to fixed indexed fields.
- Validate offline first. Bulk-load a staging generation, check every bulk item for errors, and retry only transient failures with bounded backoff. Verify totals and expected report keys before switching the alias. If the alias serves multiple periods, populate the whole retained catalog in the new generation before the switch. Keep the previous generation for rollback under the approved retention policy. [Bulk API](https://www.elastic.co/docs/api/doc/elasticsearch/operation/operation-bulk), [Index aliases](https://www.elastic.co/docs/manage-data/data-store/aliases)
- Reimporting identical data should produce the same report document IDs and metric values. Store a source checksum and mapping version so corrections can be audited. Log batch IDs, counts and error categories without logging raw rows or secrets.

## 4. Connect the dashboard

| File or component | Current behavior and deployment work |
| --- | --- |
| Private import job | Converts daily CSV folders, validates JSON, checks for duplicate reports, and uses create-only writes with `--apply`. |
| [Express entry point](server.js) and [Elasticsearch adapter](server/monitoring-elasticsearch.js) | The experiment endpoint combines active CDN configs with published Elasticsearch versions. The counts endpoint validates the report using the saved metadata and returns data fully contained in the selected period or JSON `null` when there are none. Add company authentication before remote deployment. |
| `src/js/services/monitoringService.js` | The Elasticsearch provider uses same-origin API requests. Normalize responses and reuse the existing CTR, lift and allocation logic. Surface backend failures. |
| `src/js/pages/monitoring.js` | Offer 1-, 7-, and 31-day presets and custom ranges up to 31 WIB days. Keep rendering independent of Elasticsearch. |

Express can host both the page and API. For a static Vite deployment, route same-origin `/api/monitoring/*` through an authenticated server or reverse proxy with private ES connectivity. The default starts with today in WIB. The backend chooses nonoverlapping reports that cover the most days in the selected inclusive window. If coverage ties, it prefers fewer reports, so a published full-window report supplies its original distinct audience. Combined reports sum impressions and clicks, then the service recalculates CTR. Audience totals in combined reports sum daily distinct counts and are labeled exposed visitor-days.

## 5. Security and deployment responsibilities

- **Elastic administrator.** Provision private connectivity or restrict ingress to the API and import runners. Require TLS with certificate verification. Create an expiring read key scoped to the read alias for the API, a separate write key scoped to precreated staging indices for the importer, and a separate privileged release identity for creating indices and promoting aliases. Verify effective permissions with each deployed identity. [Elasticsearch privileges](https://www.elastic.co/docs/reference/elasticsearch/security-privileges), [Elasticsearch API keys](https://www.elastic.co/docs/deploy-manage/api-keys/elasticsearch-api-keys)
- **Hosting administrator.** Put monitoring behind company authentication and authorize every API request for the requested report scope. Inject credentials using the hosting secret store and rotate them on schedule. Keep them out of Git, browser JavaScript, Vite public environment variables, and logs. Give only the server access to the read key. Use private or disabled caching for authenticated responses.
- **Repository implementation.** Validate the experiment selection and published window against a fixed catalog. Look up the report using its canonical experiment name. Assignment IDs remain part of experiment configuration and SDK metadata. Build queries on the server from validated parameters. Bound result size, timeouts and request rate. Return an allowlisted aggregate payload and generic errors. Keep the import job off the public API and restrict raw workbook access to the approved import runner.
- **Analytics and data owner.** Confirm the experiment version, placement and variant mapping, deduplication semantics, workbook access and retention policy. Decide whether broader reporting scopes or small visitor counts require additional access restrictions.

## Release checks

1. Reconcile experiment and placement metrics against independently computed workbook totals and confirm the 9 December date displays in Jakarta time. Verify click-only rows contribute clicks without creating exposed users. Verify duplicate input and failed bulk items prevent promotion.
2. Verify authenticated users see only authorized reports. Verify unauthenticated and unauthorized requests fail, invalid windows are rejected, the runtime key cannot write, and browsers cannot reach the workbook or obtain ES credentials.
3. Deploy to staging, compare the live API and UI with the accepted aggregates, then promote the validated index. Roll back by switching the alias to the previous generation.
