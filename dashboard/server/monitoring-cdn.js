'use strict';

const MANIFEST_URL = 'https://cdn.detik.net.id/analytic-model/config/production/index.json';
const metadataText = value => typeof value === 'string' && value.trim().length > 0;

function normalizeExperiment(experiment) {
  const { id, name, version, status, target, models, eventKeys, baseline } = experiment ?? {};
  const targetKeys = ['project', 'environment', 'platform', 'feature'];
  if (![id, name, version, status].every(metadataText) ||
      !target || !targetKeys.every(key => metadataText(target[key])) ||
      !Array.isArray(models) || !models.length ||
      models.some(row => !metadataText(row?.name) || !Number.isFinite(row.weight) || row.weight <= 0) ||
      new Set(models.map(row => row.name)).size !== models.length ||
      models.reduce((total, row) => total + row.weight, 0) > 100 ||
      !Array.isArray(eventKeys) || !eventKeys.length || !eventKeys.every(metadataText) ||
      new Set(eventKeys).size !== eventKeys.length ||
      (baseline !== undefined && (!models.some(row => row.name === baseline?.model) || !metadataText(baseline.label)))) {
    throw new Error('Invalid monitoring experiment metadata');
  }
  return {
    id, name, version, status,
    target: Object.fromEntries(targetKeys.map(key => [key, target[key]])),
    models: models.map(({ name, weight }) => ({ name, weight })),
    eventKeys,
    ...(baseline && { baseline: { model: baseline.model, label: baseline.label } })
  };
}

async function fetchCdnExperiments() {
  async function getJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!response.ok) throw new Error('Monitoring CDN configuration request failed');
    return response.json();
  }
  const index = await getJson(MANIFEST_URL);
  if (index.schema_version !== 3 || !Array.isArray(index.experiments)) {
    throw new Error('Invalid monitoring CDN manifest');
  }
  const base = new URL('.', MANIFEST_URL);
  const active = index.experiments.filter(entry => entry.status === 'active');
  return (await Promise.all(active.map(async entry => {
    const url = new URL(entry.config_url, base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname + 'experiments/') ||
        url.username || url.password || url.search || url.hash) {
      throw new Error('Invalid monitoring CDN config URL');
    }
    const config = await getJson(url);
    if (config.schema_version !== 2 || config.name !== entry.name ||
        config.id !== entry.id || config.version !== entry.version) {
      throw new Error('Monitoring CDN config does not match the manifest');
    }
    const eventKeys = Object.keys(config.events).filter(key => config.events[key].type === 'experiment');
    if (!eventKeys.length) return null;
    return normalizeExperiment({
      ...config, eventKeys,
      models: config.models.map(({ name, percentage }) => ({ name, weight: percentage }))
    });
  }))).filter(Boolean);
}

module.exports = { fetchCdnExperiments, normalizeExperiment, metadataText };
