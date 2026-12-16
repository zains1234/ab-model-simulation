'use strict';

const DAY_MS = 86400000;
const MAX_DAYS = 31;
const SCOPE = 'experiment_placements';
const { experiment: configuredExperiment } = require('./data/monitoring-preview.json');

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

function normalizeCounts(counts, entry) {
  const experiment = configuredExperiment;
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
  if (counts?.period?.startDate !== entry.startDate || counts.period.endDate !== entry.endDate ||
      !Array.isArray(counts.daily) || counts.daily.length !== entry.days ||
      !Array.isArray(counts.hourly) || counts.hourly.length !== entry.days * 24) {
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
      return { bucketStart: new Date(expectedTime).toISOString(), placements: placements(rows, false) };
    })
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
    return result.hits.hits;
  }

  async function findReport({ experimentName, version, startDate, endDate }) {
    const [hit] = await search({
      size: 1,
      query: { bool: { filter: [
        { term: { 'experimentName.keyword': experimentName } },
        { term: { configVersion: version } },
        { term: { scope: SCOPE } },
        { term: { schemaVersion: 1 } },
        { term: { startDate } },
        { term: { endDate } }
      ] } },
      _source: ['counts']
    });
    return hit;
  }

  function localRoute(handler) {
    return async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (!['localhost', '127.0.0.1'].includes(req.hostname)) return res.sendStatus(403);
      try {
        await handler(req, res);
      } catch (error) {
        console.error('Monitoring Elasticsearch request failed:', error.message);
        res.status(502).json({ error: 'Elasticsearch monitoring data is unavailable.' });
      }
    };
  }

  app.get('/api/monitoring/experiments', localRoute(async (_, res) => {
    res.json([configuredExperiment]);
  }));

  app.get('/api/monitoring/counts', localRoute(async (req, res) => {
    const { experimentName, version, startDate, endDate } = req.query;
    const days = periodLength(startDate, endDate);
    if (experimentName !== configuredExperiment.name || version !== configuredExperiment.version || !days) {
      return res.status(400).json({ error: 'Select a valid monitoring experiment and period of up to 31 calendar days.' });
    }
    const hit = await findReport({ experimentName, version, startDate, endDate });
    res.json(hit ? normalizeCounts(hit._source?.counts, { startDate, endDate, days }) : null);
  }));
}

module.exports = { registerMonitoringRoutes, normalizeCounts, periodLength };
