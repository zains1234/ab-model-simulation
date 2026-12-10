(function () {
  "use strict";

  const DATA_SOURCE = "mock";

  const mockExperiment = {
    id: "recommendation_detikcom_001",
    name: "Rekomendasi",
    version: "1.3",
    status: "active",
    target: { project: "detikcom", environment: "production", platform: "wp/detail/search", feature: "recommendation" },
    models: [{ name: "modelA", weight: 60 }, { name: "modelB", weight: 40 }],
    eventKeys: ["boxrekomendasi", "beritarekomendasi"],
    baseline: { model: "modelA", label: "Mock comparison baseline" }
  };

  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
  const lastSampleDate = Date.UTC(2026, 10, 26);
  const millisecondsPerDay = 86400000;
  const millisecondsPerHour = 3600000;
  const mockHourWeights = [3, 2, 2, 2, 3, 4, 6, 8, 10, 11, 12, 13, 14, 14, 13, 12, 12, 14, 16, 17, 15, 12, 8, 5];
  const totalHourWeight = mockHourWeights.reduce((total, weight) => total + weight, 0);
  const offsets = [22, -26, 5, 31, -13, 19, -8, 35, 17, -20, 12, -4, 29, -24];
  const sampleDays = offsets.map((offset, day) => {
    const date = new Date(lastSampleDate - (offsets.length - day - 1) * millisecondsPerDay).toISOString().slice(0, 10);
    const eligibleUsers = 1850 + day * 41 + (day % 3) * 95;
    const unassignedUsers = day === 9 ? 3 : 0;
    const firstModelUsers = Math.round(eligibleUsers * mockExperiment.models[0].weight / 100) + offset;
    const modelCounts = [firstModelUsers, eligibleUsers - firstModelUsers - unassignedUsers];
    const models = mockExperiment.models.map(({ name }, index) => {
      const bucketUsers = modelCounts[index];
      const repeatAssignments = Math.round(bucketUsers * (0.21 + day % 3 * 0.02));
      return {
        name, bucketUsers, repeatAssignments,
        sameModelUsers: repeatAssignments - (day === 9 ? index + 1 : 0)
      };
    });
    const placements = mockExperiment.eventKeys.flatMap((eventKey, placement) => models.map(({ name, bucketUsers }, index) => {
      const exposedUsers = Math.round(bucketUsers * (0.74 - placement * 0.2 + day % 3 * 0.02));
      const impressions = Math.round(exposedUsers * (1.35 + day % 4 * 0.07));
      const clicks = Math.round(impressions * (0.041 + index * 0.009 - placement * 0.006 + offset / 8000));
      return { eventKey, model: name, exposedUsers, impressions, clicks, engagedReads: Math.round(clicks * (0.52 + index * 0.06)) };
    }));
    // Simulate overlap so experiment-wide exposure counts a user only once.
    for (const model of models) {
      const [first, second] = placements.filter((row) => row.model === model.name);
      const overlap = Math.round(second.exposedUsers * 0.65);
      model.exposedUsers = first.exposedUsers + second.exposedUsers - overlap;
    }
    return { date, eligibleUsers, unassignedUsers, models, placements };
  });

  function mockHourlyCounts({ date, placements }) {
    const midnight = Date.parse(`${date}T00:00:00+07:00`);
    let cumulativeWeight = 0;
    return mockHourWeights.map((weight, hour) => {
      const previousWeight = cumulativeWeight;
      cumulativeWeight += weight;
      return {
        bucketStart: new Date(midnight + hour * millisecondsPerHour).toISOString(),
        placements: placements.map(({ eventKey, model, impressions, clicks }) => {
          // Subtract cumulative totals so integer hourly counts reconcile exactly.
          const before = Math.round(impressions * previousWeight / totalHourWeight);
          const after = Math.round(impressions * cumulativeWeight / totalHourWeight);
          const clicksThrough = (count) => impressions ? Math.round(clicks * count / impressions) : 0;
          return { eventKey, model, impressions: after - before, clicks: clicksThrough(after) - clicksThrough(before) };
        })
      };
    });
  }

  /** @type {MonitoringProvider} */
  const mockProvider = {
    label: "Mock data preview",
    async listExperiments() {
      return [mockExperiment];
    },
    async getCounts({ experimentId, version, days }) {
      if (experimentId !== mockExperiment.id || version !== mockExperiment.version || days > sampleDays.length) {
        return null;
      }
      const daily = sampleDays.slice(-days);
      const placements = mockExperiment.eventKeys.flatMap((eventKey) => mockExperiment.models.map(({ name }) => {
        const rows = daily.flatMap((day) => day.placements.filter((row) => row.eventKey === eventKey && row.model === name));
        return {
          eventKey, model: name, exposedUsers: sum(rows, "exposedUsers"), impressions: sum(rows, "impressions"),
          clicks: sum(rows, "clicks"), engagedReads: sum(rows, "engagedReads")
        };
      }));
      const models = mockExperiment.models.map(({ name }) => {
        const rows = daily.flatMap((day) => day.models.filter((row) => row.name === name));
        const engagement = placements.filter((row) => row.model === name);
        return {
          name, bucketUsers: sum(rows, "bucketUsers"), exposedUsers: sum(rows, "exposedUsers"), repeatAssignments: sum(rows, "repeatAssignments"),
          sameModelUsers: sum(rows, "sameModelUsers"),
          impressions: sum(engagement, "impressions"), clicks: sum(engagement, "clicks"), engagedReads: sum(engagement, "engagedReads")
        };
      });
      return {
        period: { startDate: daily[0].date, endDate: daily.at(-1).date },
        eligibleUsers: sum(daily, "eligibleUsers"),
        unassignedUsers: sum(daily, "unassignedUsers"),
        models, placements, daily, hourly: daily.flatMap(mockHourlyCounts)
      };
    }
  };

  /** @type {MonitoringProvider} */
  const apiProvider = {
    label: "Analytics data",
    async listExperiments() {
      throw new Error("Monitoring analytics experiment endpoint is not configured.");
    },
    async getCounts() {
      // Normalize the analytics response into MonitoringCounts here.
      throw new Error("Monitoring analytics metrics endpoint is not configured.");
    }
  };

  const provider = { mock: mockProvider, api: apiProvider }[DATA_SOURCE];

  /**
   * @typedef {Object} MonitoringExperiment
   * @property {string} id Assignment experiment ID.
   * @property {string} name
   * @property {string} version
   * @property {string} status
   * @property {Record<string, string>} target
   * @property {{name: string, weight: number}[]} models Ordered configuration weights in percent.
   * @property {string[]} eventKeys Experiment placements eligible for variant comparison.
   * @property {{model: string, label: string}|null} baseline
   *
   * @typedef {{experimentId: string, version: string, days: number}} MonitoringQuery
   * @typedef {{startDate: string, endDate: string}} MonitoringPeriod Inclusive ISO calendar dates.
   * @typedef {{numerator: number, denominator: number, value: number|null}} MonitoringRate
   * Rates are percentages unless stated otherwise. A zero denominator yields null.
   *
   * @typedef {Object} PlacementCounts
   * @property {string} eventKey
   * @property {string} model
   * @property {number} exposedUsers Distinct users for this model and placement.
   * @property {number} impressions
   * @property {number} clicks
   * @property {number} engagedReads Attributed read events.
   *
   * @typedef {Object} ModelCounts
   * @property {string} name
   * @property {number} bucketUsers Distinct users in the configured bucket, for allocation diagnostics.
   * @property {number} exposedUsers Distinct users exposed across experiment placements.
   * @property {number} repeatAssignments Users with at least two eligible assignments under this version.
   * @property {number} sameModelUsers Repeat-assignment users who always kept their initial model.
   * @property {number} impressions Across experiment placements.
   * @property {number} clicks Across experiment placements.
   * @property {number} engagedReads Across experiment placements.
   *
   * @typedef {{date: string, eligibleUsers: number, models: {name: string, bucketUsers: number}[], placements: PlacementCounts[]}} DailyCounts
   * @typedef {{eventKey: string, model: string, impressions: number, clicks: number}} CtrCounts
   * @typedef {{bucketStart: string, placements: CtrCounts[]}} HourlyCounts
   * @typedef {Object} MonitoringCounts
   * @property {MonitoringPeriod} period
   * @property {number} eligibleUsers Distinct eligible users for the entire period.
   * @property {number} unassignedUsers Distinct eligible users with no model for the period.
   * @property {ModelCounts[]} models One rollup for each configured model.
   * @property {PlacementCounts[]} placements One period rollup per experiment event key and model.
   * @property {DailyCounts[]} daily Chronological points by Jakarta calendar date.
   * @property {HourlyCounts[]} hourly Chronological ISO timestamp buckets covering the same reporting dates. Missing observations use zero denominators.
   *
   * @typedef {Object} MonitoringProvider
   * @property {string} label Human-readable report provenance.
   * @property {function(): Promise<MonitoringExperiment[]>} listExperiments
   * @property {function(MonitoringQuery): Promise<MonitoringCounts|null>} getCounts
   * Providers supply deduplicated period counts independently of daily counts.
   *
   * @typedef {{model: string, exposedUsers: number, observedShare: MonitoringRate, ctr: MonitoringRate, readsPerThousand: MonitoringRate, ctrLift: number|null, readLift: number|null}} SummaryModel
   * Lift is relative percent change. Reads are scaled per 1,000 exposed users.
   * @typedef {{eligibleUsers: number, unassigned: MonitoringRate, ctr: MonitoringRate, engagedReads: number, models: SummaryModel[], largestGap: AllocationRow|null, ctrLeaders: string[], readLeaders: string[]}} MonitoringSummary
   * Leader arrays contain all tied models, or are empty when the rate is unavailable.
   * @typedef {{model: string|null, configuredWeight: number, expectedUsers: number, observedShare: MonitoringRate, gap: number|null}} AllocationRow
   * A null model denotes unassigned users. Gap is in percentage points.
   * @typedef {{model: string, rate: MonitoringRate}} ModelRate
   * @typedef {{date: string, models: ModelRate[]}} DailyRates
   * @typedef {{model: string, expectedUsers: number, exposedUsers: number, percentageExposed: number|null}} ModelExposure
   * Percentage exposed is distinct exposed users divided by expected users, multiplied by 100.
   * @typedef {{allocation: AllocationRow[], dailyShare: DailyRates[], exposure: ModelExposure[], consistency: ModelRate[]}} MonitoringBucketing
   * @typedef {{eventKey: string, model: string, exposedUsers: number, impressions: number, clicks: number, engagedReads: number, ctr: MonitoringRate, readsPerThousand: MonitoringRate}} MonitoringPlacement
   * @typedef {{bucketStart: string, models: ModelRate[]}} CtrPoint
   * ISO timestamp at the start of the Jakarta day or hour. Rates carry clicks and impressions.
   * @typedef {{eventKey: string|null, daily: CtrPoint[], hourly: CtrPoint[]}} CtrSeries
   * A null event key represents all experiment placements.
   * @typedef {{placements: MonitoringPlacement[], ctrTrends: CtrSeries[]}} MonitoringEngagement
   * @typedef {{experiment: MonitoringExperiment, period: MonitoringPeriod, provenance: string, summary: MonitoringSummary, bucketing: MonitoringBucketing, engagement: MonitoringEngagement}} MonitoringReport
   */

  /** @returns {Promise<MonitoringExperiment[]>} Available experiment versions. */
  async function listExperiments() {
    return structuredClone(await provider.listExperiments());
  }

  function rate(numerator, denominator, scale = 100) {
    return { numerator, denominator, value: denominator ? numerator / denominator * scale : null };
  }

  function lift(metric, baseline) {
    return metric.value === null || !baseline?.value ? null : (metric.value / baseline.value - 1) * 100;
  }

  function leaders(rows, key) {
    const best = Math.max(...rows.map((row) => row[key].value ?? -Infinity));
    return rows.filter((row) => row[key].value === best).map((row) => row.model);
  }

  function summarize(experiment, counts, allocation) {
    const models = counts.models.map((row) => ({
      model: row.name, exposedUsers: row.exposedUsers,
      observedShare: rate(row.bucketUsers, counts.eligibleUsers),
      ctr: rate(row.clicks, row.impressions),
      readsPerThousand: rate(row.engagedReads, row.exposedUsers, 1000)
    }));
    const baseline = models.find(({ model }) => model === experiment.baseline?.model);
    const gaps = allocation.filter((row) => row.model !== null && row.gap !== null);
    return {
      eligibleUsers: counts.eligibleUsers,
      unassigned: rate(counts.unassignedUsers, counts.eligibleUsers),
      ctr: rate(sum(counts.models, "clicks"), sum(counts.models, "impressions")),
      engagedReads: sum(counts.models, "engagedReads"),
      largestGap: gaps.reduce((largest, row) => !largest || Math.abs(row.gap) > Math.abs(largest.gap) ? row : largest, null),
      ctrLeaders: leaders(models, "ctr"),
      readLeaders: leaders(models, "readsPerThousand"),
      models: models.map((row) => ({
        ...row, ctrLift: lift(row.ctr, baseline?.ctr), readLift: lift(row.readsPerThousand, baseline?.readsPerThousand)
      }))
    };
  }

  function allocationRow(model, configuredWeight, users, eligibleUsers) {
    const observedShare = rate(users, eligibleUsers);
    return {
      model, configuredWeight, observedShare, expectedUsers: Math.round(eligibleUsers * configuredWeight / 100),
      gap: observedShare.value === null ? null : observedShare.value - configuredWeight
    };
  }

  function modelRates(rows, numerator, denominator) {
    return rows.map((row) => ({ model: row.name, rate: rate(row[numerator], row[denominator]) }));
  }

  function getBucketing(experiment, counts) {
    const allocation = experiment.models.map(({ name, weight }) => allocationRow(name, weight,
      counts.models.find((row) => row.name === name).bucketUsers, counts.eligibleUsers));
    allocation.push(allocationRow(null, Math.max(0, 100 - sum(experiment.models, "weight")),
      counts.unassignedUsers, counts.eligibleUsers));
    return {
      allocation,
      dailyShare: counts.daily.map(({ date, eligibleUsers, models }) => ({
        date, models: models.map(({ name, bucketUsers }) => ({ model: name, rate: rate(bucketUsers, eligibleUsers) }))
      })),
      exposure: counts.models.map(({ name, exposedUsers }) => {
        const { expectedUsers } = allocation.find(({ model }) => model === name);
        return { model: name, expectedUsers, exposedUsers, percentageExposed: rate(exposedUsers, expectedUsers).value };
      }),
      consistency: modelRates(counts.models, "sameModelUsers", "repeatAssignments")
    };
  }

  function ctrPoints(buckets, eventKey, models) {
    return buckets.map(({ bucketStart, placements }) => ({
      bucketStart,
      models: models.map(({ name }) => {
        const rows = placements.filter((row) => row.model === name && (eventKey === null || row.eventKey === eventKey));
        return { model: name, rate: rate(sum(rows, "clicks"), sum(rows, "impressions")) };
      })
    }));
  }

  function getEngagement(experiment, counts) {
    const dailyBuckets = counts.daily.map(({ date, placements }) => ({
      bucketStart: new Date(`${date}T00:00:00+07:00`).toISOString(),
      placements
    }));
    return {
      placements: counts.placements.map((row) => ({
        ...row, ctr: rate(row.clicks, row.impressions),
        readsPerThousand: rate(row.engagedReads, row.exposedUsers, 1000)
      })),
      ctrTrends: [null, ...experiment.eventKeys].map((eventKey) => ({
        eventKey,
        daily: ctrPoints(dailyBuckets, eventKey, experiment.models),
        hourly: ctrPoints(counts.hourly, eventKey, experiment.models)
      }))
    };
  }

  /**
   * @param {MonitoringQuery} query Trailing whole days for the selected version.
   * @returns {Promise<MonitoringReport|null>} Null means no observations, request failures reject.
   */
  async function getMonitoring(query) {
    if (!Number.isInteger(query.days) || query.days < 1) throw new RangeError("Invalid monitoring date range.");
    const experiments = await provider.listExperiments();
    const experiment = experiments.find(({ id, version }) => id === query.experimentId && version === query.version);
    if (!experiment) return null;
    const counts = await provider.getCounts(query);
    if (!counts || !counts.eligibleUsers) return null;
    const bucketing = getBucketing(experiment, counts);
    return structuredClone({
      experiment, period: counts.period, provenance: provider.label,
      summary: summarize(experiment, counts, bucketing.allocation),
      bucketing, engagement: getEngagement(experiment, counts)
    });
  }

  window.MonitoringService = { listExperiments, getMonitoring };
})();
