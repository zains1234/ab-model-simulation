'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { parseEnv } = require('node:util');

const profiles = new Set(['local', 'development', 'production']);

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
  return { ...legacy, ...readSettings(`.env.${profile}`), ...env };
}

module.exports = { monitoringEnvironment };
