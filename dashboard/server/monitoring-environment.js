'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { parseEnv } = require('node:util');

const profiles = new Set(['local', 'development', 'production']);
const sources = new Set(['json', 'mock', 'es']);

function monitoringEnvironment(profile, env = process.env) {
  if (!profiles.has(profile)) throw new Error(`Unknown dashboard environment: ${profile}`);

  function readSettings(filename) {
    try {
      return parseEnv(readFileSync(join(__dirname, '..', filename), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
  }

  const legacy = profile === 'local' ? readSettings('.env') : {};
  const settings = { ...legacy, ...readSettings(`.env.${profile}`), ...env };
  const source = settings.MONITORING_SOURCE ?? (profile === 'local' && settings.MONITORING_ES_SEARCH_URL ? 'es' : 'json');
  if (!sources.has(source)) throw new Error('MONITORING_SOURCE must be json, mock, or es.');

  return { settings, source };
}

function renderMonitoringSource(html, source) {
  return html.replace(
    '<meta name="monitoring-source" content="json">',
    `<meta name="monitoring-source" content="${source}">`
  );
}

module.exports = { monitoringEnvironment, renderMonitoringSource };
