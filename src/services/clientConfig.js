const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const FILE_NAME = 'clientConfig.json';

function getConfigPath() {
  return path.join(app.getPath('userData'), FILE_NAME);
}

function loadConfig() {
  const p = getConfigPath();
  try {
    const raw = fs.readFileSync(p, 'utf-8');
    const cfg = JSON.parse(raw);
    return {
      mode: cfg.mode || 'LOCAL', // LOCAL | HOST | CLIENT
      serverUrl: cfg.serverUrl || 'http://127.0.0.1:4545',
      port: Number(cfg.port || 4545),
    };
  } catch {
    return { mode: 'LOCAL', serverUrl: 'http://127.0.0.1:4545', port: 4545 };
  }
}

function saveConfig(cfg) {
  const next = {
    mode: (cfg.mode || 'LOCAL').toUpperCase(),
    serverUrl: cfg.serverUrl || 'http://127.0.0.1:4545',
    port: Number(cfg.port || 4545),
  };
  fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

module.exports = { loadConfig, saveConfig };
