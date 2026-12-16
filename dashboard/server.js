'use strict';

const express = require('express');
const path = require('path');
const { readFile } = require('node:fs/promises');
const { monitoringEnvironment, renderMonitoringSource } = require('./server/monitoring-environment');

const ROOT = __dirname;
const { settings, source } = monitoringEnvironment(process.env.APP_ENV || process.argv[2] || 'local');
const app = express();
const PORT = Number(settings.PORT) || 3000;
const monitoringEndpoint = settings.MONITORING_ES_SEARCH_URL;
if (source === 'es' && !monitoringEndpoint) {
  throw new Error('Set MONITORING_ES_SEARCH_URL to use Elasticsearch with Express.');
}

app.disable('x-powered-by');
app.use('/css', express.static(path.join(ROOT, 'src', 'css'), { maxAge: '1h' }));
app.use('/js', express.static(path.join(ROOT, 'src', 'js'), { maxAge: '1h' }));
app.use('/components', express.static(path.join(ROOT, 'src', 'components'), { maxAge: '1h' }));
app.use('/assets', express.static(path.join(ROOT, 'public', 'assets'), { maxAge: '1d' }));

// Experiment config comes from the CDN. Temporary edits stay in browser localStorage.
app.get('/', (req, res) => res.sendFile(path.join(ROOT, 'src', 'pages', 'index.html')));
app.get('/configuration/:name', (req, res) => res.sendFile(path.join(ROOT, 'src', 'pages', 'configuration.html')));
app.get('/simulation/:name', (req, res) => res.sendFile(path.join(ROOT, 'src', 'pages', 'simulation.html')));

app.get('/monitoring-preview.json', (req, res) => {
  res.sendFile(path.join(ROOT, 'server', 'data', 'monitoring-preview.json'));
});

if (monitoringEndpoint) {
  const { registerMonitoringRoutes } = require('./server/monitoring-elasticsearch');
  registerMonitoringRoutes(app, monitoringEndpoint, settings.MONITORING_ES_API_KEY);
}

app.get('/monitoring', async (req, res, next) => {
  try {
    const html = await readFile(path.join(ROOT, 'src', 'pages', 'monitoring.html'), 'utf8');
    res.set('Cache-Control', 'no-store').type('html').send(renderMonitoringSource(html, source));
  } catch (error) {
    next(error);
  }
});

app.use((req, res) => res.status(404).send('Page not found'));

app.listen(PORT, monitoringEndpoint ? '127.0.0.1' : undefined, () => {
  console.log(`ABTEST Dashboard running at http://localhost:${PORT}`);
});
