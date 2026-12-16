'use strict';

const { isDeepStrictEqual } = require('node:util');
const { fetchCdnExperiments, normalizeExperiment, metadataText } = require('./monitoring-cdn');

const DAY_MS = 86400000;
const MAX_DAYS = 31;
const MAX_WINDOWS = MAX_DAYS * (MAX_DAYS + 1) / 2;
const schemaVersion = 1;
const scope = 'experiment_placements';

function periodLength(start, end) {
  if (![start, end].every(value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value))) return 0;
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0;
  if (new Date(startMs).toISOString().slice(0, 10) !== start ||
      new Date(endMs).toISOString().slice(0, 10) !== end) return 0;
  const days = (endMs - startMs) / DAY_MS + 1;
  return days >= 1 && days <= MAX_DAYS ? days : 0;
}

function normalizeCounts(counts, entry, experiment) {
  const modelNames = new Set(experiment.models.map(model => model.name));
  function number(value) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid monitoring count');
    return value;
  }
  function models(rows, withEvents) {
    if (!Array.isArray(rows) || rows.length !== modelNames.size ||
        new Set(rows.map(row => row.name)).size !== modelNames.size) throw new Error('Invalid monitoring models');
    return rows.map(({ name, exposedUsers, impressions, clicks }) => {
      if (!modelNames.has(name)) throw new Error('Unknown monitoring model');
      const row = { name, exposedUsers: number(exposedUsers) };
      return withEvents ? { ...row, impressions: number(impressions), clicks: number(clicks) } : row;
    });
  }
  function placements(rows, withAudience) {
    const expected = experiment.eventKeys.length * modelNames.size;
    if (!Array.isArray(rows) || rows.length !== expected ||
        new Set(rows.map(row => JSON.stringify([row.eventKey, row.model]))).size !== expected) {
      throw new Error('Invalid monitoring placements');
    }
    return rows.map(({ eventKey, model, impressions, clicks, exposedUsers }) => {
      if (!experiment.eventKeys.includes(eventKey) || !modelNames.has(model)) throw new Error('Unknown monitoring placement');
      const row = { eventKey, model, impressions: number(impressions), clicks: number(clicks) };
      return withAudience ? { ...row, exposedUsers: number(exposedUsers) } : row;
    });
  }
  const modelOnlyHours = Array.isArray(counts?.hourly) && counts.hourly.length > 0 &&
    Array.isArray(counts.hourly[0]?.placements) &&
    counts.hourly[0].placements.every(row => row?.eventKey === undefined);
  function hourlyRows(rows) {
    if (!modelOnlyHours) return placements(rows, false);
    if (!Array.isArray(rows) || rows.length !== modelNames.size ||
        new Set(rows.map(row => row.model)).size !== modelNames.size) {
      throw new Error('Invalid hourly monitoring models');
    }
    return rows.map(({ eventKey, model, impressions, clicks }) => {
      if (eventKey !== undefined || !modelNames.has(model)) throw new Error('Unknown hourly monitoring model');
      return { model, impressions: number(impressions), clicks: number(clicks) };
    });
  }
  if (counts?.period?.startDate !== entry.startDate || counts.period.endDate !== entry.endDate ||
      !Array.isArray(counts.daily) || counts.daily.length !== entry.days ||
      !Array.isArray(counts.hourly) || (counts.hourly.length !== 0 && counts.hourly.length !== entry.days * 24)) {
    throw new Error('Invalid monitoring period');
  }
  const midnight = Date.parse(`${entry.startDate}T00:00:00+07:00`);
  return {
    period: { startDate: entry.startDate, endDate: entry.endDate },
    exposedUsers: number(counts.exposedUsers),
    models: models(counts.models, true),
    placements: placements(counts.placements, true),
    daily: counts.daily.map(({ date, exposedUsers, models: modelRows, placements: placementRows }, index) => {
      const expectedDate = new Date(Date.parse(entry.startDate) + index * DAY_MS).toISOString().slice(0, 10);
      if (date !== expectedDate) throw new Error('Invalid monitoring day');
      return { date, exposedUsers: number(exposedUsers), models: models(modelRows, false), placements: placements(placementRows, true) };
    }),
    hourly: counts.hourly.map(({ bucketStart, placements: rows }, index) => {
      const expectedTime = midnight + index * 3600000;
      if (typeof bucketStart !== 'string' || Date.parse(bucketStart) !== expectedTime) {
        throw new Error('Invalid monitoring hour');
      }
      return { bucketStart: new Date(expectedTime).toISOString(), placements: hourlyRows(rows) };
    })
  };
}

function groupBy(rows, keyFor) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

function combineReports(reports, period) {
  // Pick the most covered days without counting overlapping reports twice.
  // When coverage ties, prefer fewer reports to retain published distinct counts.
  const reportsByStart = groupBy(reports, report => report.period.startDate);
  const start = Date.parse(period.startDate);
  const days = periodLength(period.startDate, period.endDate);
  const best = Array(days + 1);
  best[days] = { covered: 0, reports: [] };
  for (let offset = days - 1; offset >= 0; offset--) {
    const date = new Date(start + offset * DAY_MS).toISOString().slice(0, 10);
    let choice = best[offset + 1];
    for (const report of reportsByStart.get(date) ?? []) {
      const next = best[offset + report.daily.length];
      const candidate = { covered: report.daily.length + next.covered, reports: [report, ...next.reports] };
      if (candidate.covered > choice.covered ||
          (candidate.covered === choice.covered && candidate.reports.length < choice.reports.length)) {
        choice = candidate;
      }
    }
    best[offset] = choice;
  }

  const selected = best[0].reports;
  if (selected.length <= 1) return selected[0] ?? null;

  const daily = selected.flatMap(report => report.daily);
  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
  function rollup(rows, audienceRows, keyFor) {
    const audiences = groupBy(audienceRows, keyFor);
    return [...groupBy(rows, keyFor)].map(([key, group]) => ({
      ...group[0],
      exposedUsers: sum(audiences.get(key), 'exposedUsers'),
      impressions: sum(group, 'impressions'),
      clicks: sum(group, 'clicks')
    }));
  }
  return {
    period: { startDate: daily[0].date, endDate: daily.at(-1).date },
    audienceUnit: 'visitor-days',
    exposedUsers: sum(daily, 'exposedUsers'),
    models: rollup(selected.flatMap(report => report.models), daily.flatMap(day => day.models), row => row.name),
    placements: rollup(selected.flatMap(report => report.placements), daily.flatMap(day => day.placements),
      row => JSON.stringify([row.eventKey, row.model])),
    daily,
    hourly: selected.flatMap(report => report.hourly)
  };
}

function registerMonitoringRoutes(app, endpoint, apiKey) {
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || !url.pathname.endsWith('/_search') ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('MONITORING_ES_SEARCH_URL must point to an Elasticsearch _search endpoint.');
  }
  if (apiKey && url.protocol !== 'https:') throw new Error('MONITORING_ES_API_KEY requires an HTTPS endpoint.');

  async function search(body) {
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `ApiKey ${apiKey}`;
    const response = await fetch(url, {
      method: 'POST', headers, body: JSON.stringify({ ...body, timeout: '5s', track_total_hits: false }),
      signal: AbortSignal.timeout(7000), redirect: 'error'
    });
    if (!response.ok) throw new Error('Elasticsearch request failed');
    const result = await response.json();
    if (result.timed_out || result._shards?.failed || !Array.isArray(result.hits?.hits)) {
      throw new Error('Incomplete Elasticsearch response');
    }
    return result;
  }

  const reportFilters = [{ term: { scope } }, { term: { schemaVersion } }];
  const experimentKey = ({ name, version }) => JSON.stringify([name, version]);

  async function listPublishedExperiments() {
    const experiments = [];
    let after;
    do {
      const result = await search({
        size: 0,
        query: { bool: { filter: reportFilters } },
        aggs: { catalog: {
          composite: { size: 100, ...(after && { after }), sources: [
            { name: { terms: { field: 'experimentName.keyword' } } },
            { version: { terms: { field: 'configVersion' } } }
          ] },
          aggs: { latest: { top_hits: { size: 1, sort: [{ endDate: 'desc' }, { startDate: 'desc' }], _source: ['experiment'] } } }
        } }
      });
      const { buckets, after_key } = result.aggregations.catalog;
      for (const { key, latest } of buckets) {
        const experiment = normalizeExperiment(latest.hits.hits[0]?._source?.experiment);
        if (experimentKey(experiment) !== experimentKey(key)) throw new Error('Mismatched monitoring experiment');
        experiments.push(experiment);
      }
      after = buckets.length ? after_key : undefined;
    } while (after);
    return experiments;
  }

  async function findReports({ experimentName, version, startDate, endDate }) {
    const result = await search({
      size: MAX_WINDOWS + 1,
      sort: [{ startDate: 'asc' }, { endDate: 'desc' }],
      query: { bool: { filter: [
        { term: { 'experimentName.keyword': experimentName } },
        { term: { configVersion: version } },
        ...reportFilters,
        { range: { startDate: { gte: startDate } } },
        { range: { endDate: { lte: endDate } } }
      ] } },
      _source: ['counts', 'experiment']
    });
    const windows = new Set();
    let experiment;
    const reports = result.hits.hits.map(hit => {
      const metadata = normalizeExperiment(hit._source?.experiment);
      if (metadata.name !== experimentName || metadata.version !== version ||
          (experiment && !isDeepStrictEqual(experiment, metadata))) {
        throw new Error('Conflicting monitoring report metadata');
      }
      experiment = metadata;
      const counts = hit._source?.counts;
      const period = counts?.period;
      const days = periodLength(period?.startDate, period?.endDate);
      const key = JSON.stringify(period && [period.startDate, period.endDate]);
      if (!days || period.startDate < startDate || period.endDate > endDate || windows.has(key)) {
        throw new Error('Invalid or duplicate monitoring report window');
      }
      windows.add(key);
      return normalizeCounts(counts, { ...period, days }, experiment);
    });
    return { reports, experiment };
  }

  function localRoute(handler) {
    return async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (!['localhost', '127.0.0.1'].includes(req.hostname)) return res.sendStatus(403);
      try {
        await handler(req, res);
      } catch (error) {
        console.error('Monitoring data request failed:', error.message);
        res.status(502).json({ error: 'Elasticsearch monitoring data is unavailable.' });
      }
    };
  }

  app.get('/api/monitoring/experiments', localRoute(async (_, res) => {
    const [cdn, published] = await Promise.all([fetchCdnExperiments(), listPublishedExperiments()]);
    const catalog = new Map(cdn.map(experiment => [experimentKey(experiment), experiment]));
    for (const experiment of published) catalog.set(experimentKey(experiment), experiment);
    res.json([...catalog.values()]);
  }));

  app.get('/api/monitoring/counts', localRoute(async (req, res) => {
    const { experimentName, version, startDate, endDate } = req.query;
    const days = periodLength(startDate, endDate);
    if (!metadataText(experimentName) || experimentName.length > 256 || !metadataText(version) || version.length > 64 || !days) {
      return res.status(400).json({ error: 'Select a valid monitoring experiment and period of up to 31 calendar days.' });
    }
    const period = { startDate, endDate };
    const { reports, experiment } = await findReports({ experimentName, version, ...period });
    const counts = combineReports(reports, period);
    res.json(counts ? { ...counts, experiment } : null);
  }));
}

module.exports = { registerMonitoringRoutes, normalizeCounts, periodLength, schemaVersion, scope };
