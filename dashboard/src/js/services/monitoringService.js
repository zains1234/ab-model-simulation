(function () {
  "use strict";

  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
  const millisecondsPerDay = 86400000;

  function isValidPeriod({ startDate, endDate }) {
    if (![startDate, endDate].every((date) => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date))) return false;
    const start = Date.parse(startDate);
    const end = Date.parse(endDate);
    return Number.isFinite(start) && Number.isFinite(end)
      && new Date(start).toISOString().slice(0, 10) === startDate
      && new Date(end).toISOString().slice(0, 10) === endDate
      && end >= start && end - start < 31 * millisecondsPerDay;
  }

  async function fetchMonitoring(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error("Elasticsearch monitoring data is unavailable.");
    return response.json();
  }

  let experimentRequest;
  /** @type {MonitoringProvider} */
  const apiProvider = {
    label: "Elasticsearch",
    listExperiments() {
      experimentRequest ??= fetchMonitoring("/api/monitoring/experiments").catch((error) => {
        experimentRequest = undefined;
        throw error;
      });
      return experimentRequest;
    },
    async getCounts({ experimentName, version, startDate, endDate }) {
      const query = new URLSearchParams({ experimentName, version, startDate, endDate });
      return fetchMonitoring(`/api/monitoring/counts?${query}`);
    }
  };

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
   * @typedef {{experimentName: string, version: string, startDate: string, endDate: string}} MonitoringQuery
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
   *
   * @typedef {Object} ModelCounts
   * @property {string} name
   * @property {number} exposedUsers Audience count across experiment placements in the report's audience unit.
   * @property {number} impressions Across experiment placements.
   * @property {number} clicks Across experiment placements.
   *
   * @typedef {{date: string, exposedUsers: number, models: {name: string, exposedUsers: number}[], placements: PlacementCounts[]}} DailyCounts
   * @typedef {{eventKey?: string, model: string, impressions: number, clicks: number}} CtrCounts
   * @typedef {{bucketStart: string, placements: CtrCounts[]}} HourlyCounts
   * @typedef {Object} MonitoringCounts
   * @property {MonitoringPeriod} period
   * @property {number} exposedUsers Audience count across all models and placements.
   * @property {MonitoringExperiment} experiment Metadata saved with the published report.
   * @property {'visitor-days'} [audienceUnit] Present when the audience is summed from daily distinct counts.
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
   * @typedef {{model: string, exposedUsers: number, ctr: MonitoringRate, ctrLift: number|null}} SummaryModel
   * CTR carries clicks as numerator and impressions as denominator. Lift is relative percent change.
   * @typedef {{exposedUsers: number, ctr: MonitoringRate, models: SummaryModel[], largestGap: AllocationRow|null, ctrLeaders: string[]}} MonitoringSummary
   * @typedef {{model: string, configuredWeight: number, expectedUsers: number, observedShare: MonitoringRate, gap: number|null}} AllocationRow
   * Observed share compares model and experiment distinct show visitors. Gap is in percentage points.
   * @typedef {{model: string, rate: MonitoringRate}} ModelRate
   * @typedef {{date: string, models: ModelRate[]}} DailyRates
   * @typedef {{allocation: AllocationRow[], dailyShare: DailyRates[]}} MonitoringBucketing
   * @typedef {PlacementCounts & {ctr: MonitoringRate}} MonitoringPlacement
   * @typedef {{bucketStart: string, models: ModelRate[]}} CtrPoint
   * ISO timestamp at the start of the Jakarta day or hour. Rates carry clicks and impressions.
   * @typedef {{eventKey: string|null, daily: CtrPoint[], hourly: CtrPoint[]}} CtrSeries
   * A null event key represents all experiment placements.
   * @typedef {{placements: MonitoringPlacement[], ctrTrends: CtrSeries[]}} MonitoringEngagement
   * @typedef {{experiment: MonitoringExperiment, period: MonitoringPeriod, provenance: string, coverageDays: number, audienceUnit: 'users'|'visitor-days', summary: MonitoringSummary, bucketing: MonitoringBucketing, engagement: MonitoringEngagement}} MonitoringReport
   */

  /** @returns {Promise<MonitoringExperiment[]>} Available experiment versions. */
  async function listExperiments() {
    return structuredClone(await apiProvider.listExperiments());
  }

  function rate(numerator, denominator) {
    return { numerator, denominator, value: denominator ? numerator / denominator * 100 : null };
  }

  function lift(metric, baseline) {
    return metric.value === null || !baseline?.value ? null : (metric.value / baseline.value - 1) * 100;
  }

  function summarize(experiment, counts, allocation) {
    const models = counts.models.map((row) => ({
      model: row.name, exposedUsers: row.exposedUsers,
      ctr: rate(row.clicks, row.impressions)
    }));
    const baseline = models.find(({ model }) => model === experiment.baseline?.model);
    const best = Math.max(...models.map((row) => row.ctr.value ?? -Infinity));
    const gaps = allocation.filter((row) => row.gap !== null);
    return {
      exposedUsers: counts.exposedUsers,
      ctr: rate(sum(counts.models, "clicks"), sum(counts.models, "impressions")),
      largestGap: gaps.reduce((largest, row) => !largest || Math.abs(row.gap) > Math.abs(largest.gap) ? row : largest, null),
      ctrLeaders: models.filter((row) => row.ctr.value === best).map((row) => row.model),
      models: models.map((row) => ({ ...row, ctrLift: lift(row.ctr, baseline?.ctr) }))
    };
  }

  function getBucketing(experiment, counts) {
    const allocation = experiment.models.map(({ name, weight }) => {
      const users = counts.models.find((row) => row.name === name).exposedUsers;
      const observedShare = rate(users, counts.exposedUsers);
      return {
        model: name, configuredWeight: weight, observedShare,
        expectedUsers: Math.round(counts.exposedUsers * weight / 100),
        gap: observedShare.value === null ? null : observedShare.value - weight
      };
    });
    return {
      allocation,
      dailyShare: counts.daily.map((day) => ({
        date: day.date, models: day.models.map((row) => ({ model: row.name, rate: rate(row.exposedUsers, day.exposedUsers) }))
      }))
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
    const dailyBuckets = counts.daily.map((day) => ({
      bucketStart: new Date(`${day.date}T00:00:00+07:00`).toISOString(),
      placements: day.placements
    }));
    return {
      placements: counts.placements.map((row) => ({
        ...row, ctr: rate(row.clicks, row.impressions)
      })),
      ctrTrends: [null, ...experiment.eventKeys].map((eventKey) => ({
        eventKey,
        daily: ctrPoints(dailyBuckets, eventKey, experiment.models),
        hourly: ctrPoints(counts.hourly.filter(bucket =>
          eventKey === null || bucket.placements.some(row => row.eventKey === eventKey)), eventKey, experiment.models)
      }))
    };
  }

  /**
   * @param {MonitoringQuery} query Inclusive Jakarta calendar dates for the selected version.
   * @returns {Promise<MonitoringReport|null>} Null means no observations, request failures reject.
   */
  async function getMonitoring(query) {
    if (!isValidPeriod(query)) throw new RangeError("Invalid monitoring date range.");
    const experiments = await apiProvider.listExperiments();
    const selection = experiments.find(({ name, version }) => name === query.experimentName && version === query.version);
    if (!selection) return null;
    const counts = await apiProvider.getCounts(query);
    if (!counts) return null;
    const experiment = counts.experiment ?? selection;
    const bucketing = getBucketing(experiment, counts);
    return structuredClone({
      experiment, period: counts.period, provenance: apiProvider.label,
      coverageDays: counts.daily.length, audienceUnit: counts.audienceUnit ?? "users",
      summary: summarize(experiment, counts, bucketing.allocation),
      bucketing, engagement: getEngagement(experiment, counts)
    });
  }

  window.MonitoringService = { listExperiments, getMonitoring, isValidPeriod };
})();
