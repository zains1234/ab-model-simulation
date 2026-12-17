'use strict';

const { createHash } = require('node:crypto');
const { readFileSync, statSync } = require('node:fs');
const { resolve } = require('node:path');
const { parseEnv } = require('node:util');
const { validateReport } = require('./validate-monitoring-report');
const { periodLength, schemaVersion, scope: reportScope } = require('../monitoring-elasticsearch');

const USAGE = 'Usage: npm run import:monitoring -- /path/to/report.json [--apply]';
const DASHBOARD_ENV = resolve(__dirname, '../../.env.import');
const MAX_REPORT_BYTES = 1024 * 1024;

function importSettings() {
  let local = {};
  try {
    local = parseEnv(readFileSync(DASHBOARD_ENV, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { ...local, ...process.env };
}

function targetUrl(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Set ${label} to an Elasticsearch index or alias URL.`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      !/^\/[a-z0-9][a-z0-9._-]*\/?$/.test(url.pathname)) {
    throw new Error(`${label} must point to one Elasticsearch index or alias.`);
  }
  return url.href.replace(/\/$/, '');
}

function importConnection(env, request) {
  const write = targetUrl(env.MONITORING_IMPORT_INDEX_URL, 'MONITORING_IMPORT_INDEX_URL');
  const read = env.MONITORING_IMPORT_SEARCH_TARGET_URL
    ? targetUrl(env.MONITORING_IMPORT_SEARCH_TARGET_URL, 'MONITORING_IMPORT_SEARCH_TARGET_URL') : write;
  if (new URL(read).origin !== new URL(write).origin) {
    throw new Error('The duplicate-check and write targets must use the same Elasticsearch origin.');
  }

  const headers = { 'Content-Type': 'application/json' };
  if (env.MONITORING_IMPORT_API_KEY) {
    if (!write.startsWith('https:')) throw new Error('The import API key requires HTTPS.');
    headers.Authorization = `ApiKey ${env.MONITORING_IMPORT_API_KEY}`;
  }
  const send = (url, method, body) => request(url, {
    method, headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000)
  });

  return { write, read, send };
}

async function findMatchingReports({ write, read, send }, fields, size) {
  const filter = Object.entries(fields).map(([field, value]) => ({ term: { [field]: value } }));
  // Check the destination as well as the read alias if they differ.
  const hits = new Map();
  for (const target of new Set([write, read])) {
    const response = await send(`${target}/_search`, 'POST', {
      size, _source: false, track_total_hits: false, query: { bool: { filter } }
    });
    if (!response.ok) throw new Error(`Elasticsearch duplicate check failed (HTTP ${response.status}).`);
    const result = await response.json();
    if (result.timed_out || result._shards?.failed || !Array.isArray(result.hits?.hits)) {
      throw new Error('Elasticsearch duplicate check returned incomplete results.');
    }
    for (const hit of result.hits.hits) hits.set(JSON.stringify([hit._index, hit._id]), hit._id);
  }
  return hits;
}

async function reportExistsForDay(experimentName, date, { env, request = fetch }) {
  if (!experimentName?.trim() || periodLength(date, date) !== 1) {
    throw new Error('Expected an experiment name and one valid WIB date.');
  }
  const hits = await findMatchingReports(importConnection(env, request), {
    'experimentName.keyword': experimentName, scope: reportScope, schemaVersion, startDate: date, endDate: date
  }, 1);
  return hits.size > 0;
}

async function importReport(input, { env, apply = false, request = fetch }) {
  const report = validateReport(input);
  const connection = importConnection(env, request);
  const { experimentName, configVersion, scope, startDate, endDate } = report;
  const key = [experimentName, configVersion, scope, startDate, endDate];
  const id = createHash('sha256').update(JSON.stringify(key)).digest('hex');
  const hits = await findMatchingReports(connection, {
    'experimentName.keyword': experimentName, configVersion, scope, startDate, endDate
  }, 2);
  if (hits.size > 1) throw new Error('Multiple matching reports exist. Ask the data team to reconcile them before importing.');
  if (hits.size === 1) return { status: 'already exists', id: hits.values().next().value, startDate };
  if (!apply) return { status: 'ready to create (dry run)', id, startDate };

  const created = await connection.send(`${connection.write}/_create/${id}`, 'PUT', report);
  if (created.status === 409) return { status: 'already exists', id, startDate };
  if (!created.ok) throw new Error(`Elasticsearch create failed (HTTP ${created.status}).`);
  return { status: 'created', id, startDate };
}

function readReportFile(file) {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > MAX_REPORT_BYTES) throw new Error('Use an aggregate JSON file up to 1 MiB.');
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('The file does not contain valid JSON.');
    throw error;
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(USAGE);
    return;
  }
  if (args[0] === '--check-day' && args.length === 3) {
    const exists = await reportExistsForDay(args[1], args[2], { env: importSettings() });
    console.log(JSON.stringify({ exists }));
    return;
  }
  const [file, option] = args;
  if (!file || file.startsWith('--') || args.length > 2 || (option !== undefined && option !== '--apply')) {
    throw new Error(USAGE);
  }
  const report = readReportFile(file);
  const result = await importReport(report, { env: importSettings(), apply: option === '--apply' });
  console.log(JSON.stringify(result));
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { importReport, importSettings, readReportFile, reportExistsForDay };
