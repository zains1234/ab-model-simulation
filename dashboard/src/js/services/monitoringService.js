(function () {
  "use strict";

  const experiment = {
    id: "recommendation_detikcom_001",
    name: "Rekomendasi",
    version: "1.3",
    status: "active",
    target: { project: "detikcom", environment: "production", platform: "wp/detail/search", feature: "recommendation" },
    models: [{ name: "modelA", weight: 60 }, { name: "modelB", weight: 40 }],
    eventKeys: ["boxrekomendasi", "beritarekomendasi"],
    baselineModel: "modelA" // Mock comparison baseline; the exported config has no control field.
  };

  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
  const lastSampleDate = Date.UTC(2026, 10, 26);
  const observationCutoff = Date.UTC(2026, 10, 30);
  const millisecondsPerDay = 86400000;
  const offsets = [22, -26, 5, 31, -13, 19, -8, 35, 17, -20, 12, -4, 29, -24];
  const sampleDays = offsets.map((offset, day) => {
    const date = new Date(lastSampleDate - (offsets.length - day - 1) * millisecondsPerDay).toISOString().slice(0, 10);
    const eligibleUsers = 1850 + day * 41 + (day % 3) * 95;
    const unassignedUsers = day === 9 ? 3 : 0;
    const firstModelUsers = Math.round(eligibleUsers * experiment.models[0].weight / 100) + offset;
    const modelCounts = [firstModelUsers, eligibleUsers - firstModelUsers - unassignedUsers];
    const models = experiment.models.map(({ name }, index) => {
      const assignedUsers = modelCounts[index];
      const repeatAssignments = Math.round(assignedUsers * (0.21 + day % 3 * 0.02));
      const sessions = Math.round(assignedUsers * (1.28 + index * 0.09));
      // Only cohorts with seven elapsed days at the observation cutoff can enter this rate.
      const followUpUsers = Date.parse(date) + 7 * millisecondsPerDay <= observationCutoff ? assignedUsers : 0;
      return {
        name, assignedUsers, repeatAssignments,
        sameModelUsers: repeatAssignments - (day === 9 ? index + 1 : 0),
        sessions, articleViews: Math.round(sessions * (2.1 + index * 0.22 + day % 4 * 0.07)),
        followUpUsers, returnedUsers: Math.round(followUpUsers * (0.24 + index * 0.03 + day % 4 * 0.008))
      };
    });
    const placements = experiment.eventKeys.flatMap((eventKey, placement) => models.map(({ name, assignedUsers }, index) => {
      const exposedUsers = Math.round(assignedUsers * (0.74 - placement * 0.2 + day % 3 * 0.02));
      const impressions = Math.round(exposedUsers * (1.35 + day % 4 * 0.07));
      const clicks = Math.round(impressions * (0.041 + index * 0.009 - placement * 0.006 + offset / 8000));
      return { eventKey, model: name, exposedUsers, impressions, clicks, engagedReads: Math.round(clicks * (0.52 + index * 0.06)) };
    }));
    return { date, eligibleUsers, unassignedUsers, models, placements };
  });

  /** Lists experiment metadata and the event keys that participate in model comparisons. */
  async function listExperiments() {
    return [structuredClone(experiment)];
  }

  /**
   * Read monitoring data for an experiment and a trailing number of days.
   * Dates are inclusive ISO calendar dates, anchored to the last sample assignment day.
   * eligibleUsers, unassignedUsers, assignedUsers, exposedUsers and retention/consistency
   * user fields are distinct counts at the returned grain. The mock uses disjoint daily
   * cohorts. A real source should supply deduplicated period counts independently of daily rows.
   * repeatAssignments counts users with >=2 eligible assignments under this version.
   * sameModelUsers counts those who kept their initial model at every observation.
   * followUpUsers counts assigned users observed for seven full days after cohort entry.
   * returnedUsers counts those with a subsequent visit within those seven days.
   * Impressions, clicks, engagedReads, articleViews and sessions count events.
   * Period placement rows cover one event key and model. Period model rows include counts
   * across all experiment placements. Daily rows provide denominators for the trend charts.
   */
  async function getMonitoring({ experimentId, days }) {
    if (experimentId !== experiment.id || !Number.isInteger(days) || days < 1 || days > sampleDays.length) {
      throw new RangeError("Unknown experiment or unavailable date range.");
    }

    const daily = sampleDays.slice(-days);
    const placements = experiment.eventKeys.flatMap((eventKey) => experiment.models.map(({ name }) => {
      const rows = daily.flatMap((day) => day.placements.filter((row) => row.eventKey === eventKey && row.model === name));
      return {
        eventKey, model: name, exposedUsers: sum(rows, "exposedUsers"), impressions: sum(rows, "impressions"),
        clicks: sum(rows, "clicks"), engagedReads: sum(rows, "engagedReads")
      };
    }));
    const models = experiment.models.map(({ name }) => {
      const rows = daily.flatMap((day) => day.models.filter((row) => row.name === name));
      const engagement = placements.filter((row) => row.model === name);
      return {
        name, assignedUsers: sum(rows, "assignedUsers"), repeatAssignments: sum(rows, "repeatAssignments"),
        sameModelUsers: sum(rows, "sameModelUsers"), sessions: sum(rows, "sessions"), articleViews: sum(rows, "articleViews"),
        followUpUsers: sum(rows, "followUpUsers"), returnedUsers: sum(rows, "returnedUsers"),
        impressions: sum(engagement, "impressions"), clicks: sum(engagement, "clicks"), engagedReads: sum(engagement, "engagedReads")
      };
    });
    return structuredClone({
      period: { startDate: daily[0].date, endDate: daily.at(-1).date },
      eligibleUsers: sum(daily, "eligibleUsers"),
      unassignedUsers: sum(daily, "unassignedUsers"),
      models, placements, daily
    });
  }

  window.MonitoringService = { listExperiments, getMonitoring };
})();
