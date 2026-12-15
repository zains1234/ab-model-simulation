'use strict';

const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const monitoringJsonPreview = process.env.MONITORING_JSON_PREVIEW === '1';

app.disable('x-powered-by');
app.use('/css', express.static(path.join(ROOT, 'src', 'css'), { maxAge: '1h' }));
app.use('/js', express.static(path.join(ROOT, 'src', 'js'), { maxAge: '1h' }));
app.use('/components', express.static(path.join(ROOT, 'src', 'components'), { maxAge: '1h' }));
app.use('/assets', express.static(path.join(ROOT, 'public', 'assets'), { maxAge: '1d' }));

// Express only serves the application. Experiment data is loaded from the CDN
// and temporary changes are stored in the user's browser localStorage.
app.get('/', (req, res) => res.sendFile(path.join(ROOT, 'src', 'pages', 'index.html')));
app.get('/configuration/:name', (req, res) => res.sendFile(path.join(ROOT, 'src', 'pages', 'configuration.html')));
app.get('/simulation/:name', (req, res) => res.sendFile(path.join(ROOT, 'src', 'pages', 'simulation.html')));

if (monitoringJsonPreview) {
  app.get('/api/monitoring/preview', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.sendFile(path.join(ROOT, 'monitoring-preview.json'));
  });
}

app.get('/monitoring', (req, res) => res.sendFile(path.join(ROOT, 'src', 'pages', 'monitoring.html')));

app.use((req, res) => res.status(404).send('Page not found'));

app.listen(PORT, monitoringJsonPreview ? '127.0.0.1' : undefined, () => {
  console.log(`ABTEST Dashboard running at http://localhost:${PORT}`);
});
