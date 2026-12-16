'use strict';

const { isDeepStrictEqual } = require('node:util');
const { normalizeCounts, periodLength, schemaVersion, scope: reportScope } = require('../monitoring-elasticsearch');
const { normalizeExperiment } = require('../monitoring-cdn');
const reportFields = new Set([
  'schemaVersion', 'experimentName', 'configVersion', 'scope', 'startDate', 'endDate',
  'sourceChecksum', 'experiment', 'counts'
]);

function validateReport(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report) ||
      Object.keys(report).some(key => !reportFields.has(key))) {
    throw new Error('Expected an aggregate monitoring JSON object with mapped fields only.');
  }
  const { experimentName, configVersion, scope, startDate, endDate, experiment, counts, sourceChecksum } = report;
  const metadata = normalizeExperiment(experiment);
  if (report.schemaVersion !== schemaVersion || scope !== reportScope ||
      experimentName !== metadata.name || configVersion !== metadata.version) {
    throw new Error('Unsupported experiment, version, scope, or report schema.');
  }
  if (periodLength(startDate, endDate) !== 1) {
    throw new Error('The report must cover exactly one valid WIB calendar date.');
  }
  if (!isDeepStrictEqual(experiment, metadata)) {
    throw new Error('Experiment metadata contains fields outside the monitoring report schema.');
  }
  if (sourceChecksum !== undefined && (typeof sourceChecksum !== 'string' || !/^[a-f0-9]{64}$/i.test(sourceChecksum))) {
    throw new Error('sourceChecksum must be a SHA-256 hex digest when supplied.');
  }

  const normalized = normalizeCounts(counts, { startDate, endDate, days: 1 }, metadata);
  // Normalization drops unmapped fields and canonicalizes hour timestamps.
  // Compare the input to catch stray fields while accepting valid offset timestamps.
  const canonicalInput = {
    ...counts,
    hourly: counts.hourly.map((hour, i) => ({ ...hour, bucketStart: normalized.hourly[i].bucketStart }))
  };
  if (!isDeepStrictEqual(canonicalInput, normalized)) {
    throw new Error('Counts contain fields outside the monitoring report schema.');
  }

  const [day] = counts.daily;
  if (day.exposedUsers !== counts.exposedUsers) throw new Error('Daily audience must match the period audience.');
  const eventTotalsMatch = (row, rows) => ['impressions', 'clicks'].every(key =>
    rows.reduce((total, value) => total + value[key], 0) === row[key]);
  const modelOnlyHours = counts.hourly[0]?.placements.every(row => row.eventKey === undefined);
  for (const row of counts.placements) {
    const samePlacement = ({ eventKey, model }) => eventKey === row.eventKey && model === row.model;
    const dailyRow = day.placements.find(samePlacement);
    const hourlyRows = counts.hourly.flatMap(hour => hour.placements.filter(samePlacement));
    if (!isDeepStrictEqual(dailyRow, row) || (counts.hourly.length > 0 && !modelOnlyHours && !eventTotalsMatch(row, hourlyRows))) {
      throw new Error('Hourly, daily, and period placement totals must reconcile.');
    }
  }
  for (const row of counts.models) {
    const placements = counts.placements.filter(placement => placement.model === row.name);
    if (day.models.find(model => model.name === row.name).exposedUsers !== row.exposedUsers ||
        !eventTotalsMatch(row, placements) ||
        (modelOnlyHours && !eventTotalsMatch(row, counts.hourly.flatMap(hour =>
          hour.placements.filter(value => value.model === row.name))))) {
      throw new Error('Model totals must reconcile with daily and placement counts.');
    }
  }

  return { ...report, counts: normalized };
}

module.exports = { validateReport };
