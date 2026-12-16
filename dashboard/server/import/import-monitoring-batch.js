'use strict';

const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { importReport, importSettings, readReportFile } = require('./import-monitoring-report');

const INBOX = join(__dirname, 'inbox');
const FILENAME = /^monitoring-(\d{4}-\d{2}-\d{2})\.json$/;
const USAGE = 'Usage: npm run import:monitoring:batch -- [--apply]';

async function importBatch({ directory = INBOX, env, apply = false, request, log = console.log }) {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.json$/i.test(entry.name))
    .map(entry => entry.name)
    .sort();
  const summary = { created: 0, skipped: 0, failed: 0, ready: 0 };

  for (const file of files) {
    try {
      const match = FILENAME.exec(file);
      if (!match) throw new Error('Filename must use monitoring-YYYY-MM-DD.json.');

      const [, date] = match;
      const report = readReportFile(join(directory, file));
      const period = report?.counts?.period;
      if (report?.startDate !== date || report.endDate !== date ||
          period?.startDate !== date || period.endDate !== date) {
        throw new Error('Filename date must match the report and counts.period dates.');
      }

      const result = await importReport(report, { env, apply, request });
      if (result.status === 'created') summary.created++;
      else if (result.status === 'already exists') summary.skipped++;
      else summary.ready++;
      log(JSON.stringify({ file, ...result }));
    } catch (error) {
      summary.failed++;
      log(JSON.stringify({ file, status: 'failed', error: error.message }));
    }
  }

  log(JSON.stringify({ mode: apply ? 'apply' : 'dry run', files: files.length, ...summary }));
  return summary;
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(USAGE);
    return;
  }
  if (args.length > 1 || (args.length === 1 && args[0] !== '--apply')) throw new Error(USAGE);
  const summary = await importBatch({ env: importSettings(), apply: args[0] === '--apply' });
  if (summary.failed) process.exitCode = 1;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { importBatch };
