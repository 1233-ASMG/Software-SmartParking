const fs = require('fs');
const path = require('path');
const db = require('./db');
const { app } = require('electron');

function ensureBackupDir() {
  const dir = path.join(app.getPath('userData'), 'backups');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function listBackups() {
  const dir = ensureBackupDir();
  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.db'))
    .map(f => {
      const fullPath = path.join(dir, f);
      const stat = fs.statSync(fullPath);
      return {
        name: f,
        file: f,
        path: fullPath,
        mtime: stat.mtimeMs,
        size: stat.size
      };
    })
    .sort((a, b) => b.mtime - a.mtime);
  return { ok: true, files, rows: files };
}

function rotate(dir, keep=30) {
  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.db'))
    .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a,b)=> b.t - a.t);
  for (const item of files.slice(keep)) {
    try { fs.unlinkSync(path.join(dir, item.f)); } catch {}
  }
}

function dailyAutoBackup() {
  const dir = ensureBackupDir();
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  const target = path.join(dir, `mr-smartparking-${stamp}.db`);
  if (!fs.existsSync(target)) {
    try {
      fs.copyFileSync(db.getDbPath(), target);
      rotate(dir, 30);
    } catch {}
  }
}

function exportToFolder(folderPath) {
  const stamp = Date.now();
  const out = path.join(folderPath, `MR_SMARTPARKING_backup_${stamp}.db`);
  fs.copyFileSync(db.getDbPath(), out);
  return { ok:true, file: out };
}

async function restoreFromFile(filePath) {
  await db.importFrom(filePath);
  return { ok:true };
}

module.exports = { dailyAutoBackup, listBackups, exportToFolder, restoreFromFile };
