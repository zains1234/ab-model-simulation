(function () {
  "use strict";

  const requestedSource = new URLSearchParams(window.location.search).get("source");
  const configuredSource = document.querySelector('meta[name="monitoring-source"]')?.content ?? "json";
  const DATA_SOURCE = ["json", "es", "mock"].includes(requestedSource) ? requestedSource : configuredSource;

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
    const exposedUsers = 1850 + day * 41 + (day % 3) * 95;
    const firstModelUsers = Math.round(exposedUsers * mockExperiment.models[0].weight / 100) + offset;
    const models = mockExperiment.models.map(({ name }, index) => ({
      name, exposedUsers: index === 0 ? firstModelUsers : exposedUsers - firstModelUsers
    }));
    // Some visitors see both placements. Their union covers each model's audience.
    const placements = mockExperiment.eventKeys.flatMap((eventKey, placement) => models.map((model, index) => {
      const exposedUsers = Math.round(model.exposedUsers * (0.78 - placement * 0.2 + day % 3 * 0.02));
      const impressions = Math.round(exposedUsers * (1.35 + day % 4 * 0.07));
      const clicks = Math.round(impressions * (0.041 + index * 0.009 - placement * 0.006 + offset / 8000));
      return { eventKey, model: model.name, exposedUsers, impressions, clicks };
    }));
    return { date, exposedUsers, models, placements };
  });

  // Mock a fixed returning cohort in every day of a series. The API supplies
  // actual period distinct counts directly, never a sum of daily uniques.
  function mockPeriodUsers(rows) {
    const returning = Math.floor(Math.min(...rows.map((row) => row.exposedUsers)) * 0.2);
    return sum(rows, "exposedUsers") - returning * (rows.length - 1);
  }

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

  function isValidPeriod({ startDate, endDate }) {
    if (![startDate, endDate].every((date) => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date))) return false;
    const start = Date.parse(startDate);
    const end = Date.parse(endDate);
    return Number.isFinite(start) && Number.isFinite(end)
      && new Date(start).toISOString().slice(0, 10) === startDate
      && new Date(end).toISOString().slice(0, 10) === endDate
      && end >= start && end - start < 31 * millisecondsPerDay;
  }

  /** @type {MonitoringProvider} */
  const mockProvider = {
    label: "Mock data preview",
    async listExperiments() {
      return [mockExperiment];
    },
    async getCounts({ experimentName, version, startDate, endDate }) {
      if (experimentName !== mockExperiment.name || version !== mockExperiment.version) {
        return null;
      }
      const daily = sampleDays.filter(({ date }) => date >= startDate && date <= endDate);
      if (daily[0]?.date !== startDate || daily.at(-1)?.date !== endDate) return null;
      const placements = mockExperiment.eventKeys.flatMap((eventKey) => mockExperiment.models.map(({ name }) => {
        const rows = daily.flatMap((day) => day.placements.filter((row) => row.eventKey === eventKey && row.model === name));
        return {
          eventKey, model: name, exposedUsers: mockPeriodUsers(rows), impressions: sum(rows, "impressions"),
          clicks: sum(rows, "clicks")
        };
      }));
      const models = mockExperiment.models.map(({ name }) => {
        const rows = daily.flatMap((day) => day.models.filter((row) => row.name === name));
        const engagement = placements.filter((row) => row.model === name);
        return {
          name, exposedUsers: mockPeriodUsers(rows),
          impressions: sum(engagement, "impressions"), clicks: sum(engagement, "clicks")
        };
      });
      return {
        period: { startDate: daily[0].date, endDate: daily.at(-1).date },
        // Mock models have mutually exclusive audiences.
        exposedUsers: sum(models, "exposedUsers"),
        models, placements, daily, hourly: daily.flatMap(mockHourlyCounts)
      };
    }
  };

  let previewRequest;
  function loadPreview() {
    previewRequest ??= fetch("/monitoring-preview.json").then((response) => {
      if (!response.ok) throw new Error("Workbook preview is unavailable.");
      return response.json();
    });
    return previewRequest;
  }

  /** @type {MonitoringProvider} */
  const jsonProvider = {
    label: "Workbook aggregate · configuration version assumed",
    async listExperiments() {
      const { experiment } = await loadPreview();
      return [experiment];
    },
    async getCounts({ experimentName, version, startDate, endDate }) {
      const { experiment, counts } = await loadPreview();
      return experiment.name === experimentName && experiment.version === version
        && counts.period.startDate === startDate && counts.period.endDate === endDate
        ? counts
        : null;
    }
  };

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

  const provider = { mock: mockProvider, json: jsonProvider, es: apiProvider }[DATA_SOURCE];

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
   * @property {number} exposedUsers Distinct users exposed across experiment placements.
   * @property {number} impressions Across experiment placements.
   * @property {number} clicks Across experiment placements.
   *
   * @typedef {{date: string, exposedUsers: number, models: {name: string, exposedUsers: number}[], placements: PlacementCounts[]}} DailyCounts
   * @typedef {{eventKey: string, model: string, impressions: number, clicks: number}} CtrCounts
   * @typedef {{bucketStart: string, placements: CtrCounts[]}} HourlyCounts
   * @typedef {Object} MonitoringCounts
   * @property {MonitoringPeriod} period
   * @property {number} exposedUsers Distinct show visitors across all models and placements.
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
   * @typedef {{experiment: MonitoringExperiment, period: MonitoringPeriod, provenance: string, summary: MonitoringSummary, bucketing: MonitoringBucketing, engagement: MonitoringEngagement}} MonitoringReport
   */

  /** @returns {Promise<MonitoringExperiment[]>} Available experiment versions. */
  async function listExperiments() {
    return structuredClone(await provider.listExperiments());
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
      dailyShare: counts.daily.map(({ date, exposedUsers, models }) => ({
        date, models: models.map((row) => ({ model: row.name, rate: rate(row.exposedUsers, exposedUsers) }))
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
    const dailyBuckets = counts.daily.map(({ date, placements }) => ({
      bucketStart: new Date(`${date}T00:00:00+07:00`).toISOString(),
      placements
    }));
    return {
      placements: counts.placements.map((row) => ({
        ...row, ctr: rate(row.clicks, row.impressions)
      })),
      ctrTrends: [null, ...experiment.eventKeys].map((eventKey) => ({
        eventKey,
        daily: ctrPoints(dailyBuckets, eventKey, experiment.models),
        hourly: ctrPoints(counts.hourly, eventKey, experiment.models)
      }))
    };
  }

  /**
   * @param {MonitoringQuery} query Inclusive Jakarta calendar dates for the selected version.
   * @returns {Promise<MonitoringReport|null>} Null means no observations, request failures reject.
   */
  async function getMonitoring(query) {
    if (!isValidPeriod(query)) throw new RangeError("Invalid monitoring date range.");
    const experiments = await provider.listExperiments();
    const experiment = experiments.find(({ name, version }) => name === query.experimentName && version === query.version);
    if (!experiment) return null;
    const counts = await provider.getCounts(query);
    if (!counts) return null;
    const bucketing = getBucketing(experiment, counts);
    return structuredClone({
      experiment, period: counts.period, provenance: provider.label,
      summary: summarize(experiment, counts, bucketing.allocation),
      bucketing, engagement: getEngagement(experiment, counts)
    });
  }

  window.MonitoringService = { listExperiments, getMonitoring, isValidPeriod };
})();
