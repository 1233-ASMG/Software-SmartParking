const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const db = require('./services/db');
const auth = require('./services/auth');
const settings = require('./services/settings');
const parking = require('./services/parking');
const cash = require('./services/cash');
const clientConfig = require('./services/clientConfig');
const { startLanServer } = require('./services/lanServer');
const backup = require('./services/backup');
const license = require('./services/license');
const tariffs = require('./services/tariffs');
const { getHandlers } = require('./services/rpcHandlers');

let mainWindow;
let lanServerHandle = null;

function createWindow() {
  const appIcon = process.platform === 'win32'
    ? path.join(__dirname, '..', 'assets', 'icon.ico')
    : path.join(__dirname, '..', 'assets', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 760,
    minWidth: 1050,
    minHeight: 650,
    backgroundColor: '#0b0f1a',
    title: 'MR SMARTPARKING',
    icon: appIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Ocultar menú (File/Edit/View...)
  Menu.setApplicationMenu(null);
  mainWindow.setMenuBarVisibility(false);

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

async function startHostIfNeeded() {
  const cfg = clientConfig.loadConfig();
  if ((cfg.mode || 'LOCAL') !== 'HOST') return;

  const handlers = getHandlers();

  // Autenticación LAN: login devuelve token; el resto de métodos exigen token y se resuelve a email
  const tokenStore = new Map();
  const wrappedHandlers = {};
  for (const [method, fn] of Object.entries(handlers)) {
    if (method === 'auth:login') {
      wrappedHandlers[method] = async (u, p) => {
        const result = await fn(u, p);
        if (result && result.ok && result.user) {
          const token = uuidv4();
          tokenStore.set(token, { email: result.user.email });
          return { ...result, token };
        }
        return result;
      };
    } else if (method === 'settings:get' || method === 'parking:active' || method === 'parking:findActiveByPlate' || method === 'parking:calcExit' || method === 'shift:getActive') {
      // Métodos sin actor: se llaman igual
      wrappedHandlers[method] = fn;
    } else {
      wrappedHandlers[method] = async (...args) => {
        const [token, ...rest] = args;
        const session = tokenStore.get(token);
        if (!session || !session.email) return { ok: false, message: 'No autorizado. Inicia sesión de nuevo.' };
        return fn(session.email, ...rest);
      };
    }
  }

  try {
    lanServerHandle = await startLanServer({ port: cfg.port || 4545, handlers: wrappedHandlers });
    console.log('[LAN] Server running on port', lanServerHandle.port, 'IPs:', lanServerHandle.ips);
  } catch (e) {
    console.error('[LAN] Failed to start server:', e);
  }
}

app.whenReady().then(async () => {
  if (process.platform === 'win32') {
    // Ayuda a que Windows use correctamente el icono/identidad de la app
    app.setAppUserModelId('com.mr.smartparking');
  }
  await db.init();
  await settings.ensureDefaults();
  await auth.ensureAdmin();
  // Perfiles de tarifa por defecto
  const s = await settings.getSettings();
  tariffs.createDefaultIfNone(s.current_site_id || 'site-1');
  // Auto-backup diario (rotación 30)
  backup.dailyAutoBackup();
  setInterval(() => backup.dailyAutoBackup(), 60 * 60 * 1000);

  await startHostIfNeeded();
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  try { db.flushPersist(); } catch {}
});

ipcMain.handle('app:info', async () => ({
  version: app.getVersion(),
  userDataPath: app.getPath('userData'),
  dbPath: db.getDbPath(),
}));

// License (siempre local; no depende de LAN)
ipcMain.handle('license:machineId', async () => ({ ok: true, machine_id: license.getMachineId() }));
ipcMain.handle('license:status', async () => license.getStatus(app.getPath('userData')));
ipcMain.handle('license:activate', async (_e, token) => license.activate(app.getPath('userData'), token));

// Wizard primera instalación (pre-login)
ipcMain.handle('auth:getFirstRunWizardStatus', async () => auth.getFirstRunWizardStatus());
ipcMain.handle('auth:createFirstAdmin', async (_e, email, password) => auth.createFirstAdmin(email, password));
ipcMain.handle('auth:resetFirstAdminPassword', () => auth.resetFirstAdminPassword());

// Client config (LAN)
ipcMain.handle('clientConfig:get', async () => ({ ok: true, config: clientConfig.loadConfig() }));
ipcMain.handle('clientConfig:set', async (_e, cfg) => {
  const saved = clientConfig.saveConfig(cfg || {});
  return { ok: true, config: saved, message: 'Configuración guardada. Reinicia la app para aplicar.' };
});

// RPC compartido (IPC + LAN): un solo mapa de handlers
const rpcHandlers = getHandlers();
for (const [channel, fn] of Object.entries(rpcHandlers)) {
  ipcMain.handle(channel, async (_e, ...args) => await fn(...args));
}

// Backup (solo local)
ipcMain.handle('backup:list', async () => backup.listBackups());
ipcMain.handle('backup:export', async (_e, folderPath) => backup.exportToFolder(folderPath));
ipcMain.handle('backup:restore', async (_e, filePath) => backup.restoreFromFile(filePath));

// DB export/import (local)
ipcMain.handle('db:export', async () => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Exportar base de datos',
    defaultPath: 'mr-smartparking.db',
    filters: [{ name: 'DB', extensions: ['db'] }],
  });
  if (canceled || !filePath) return { ok: false, message: 'Cancelado' };
  await db.exportTo(filePath);
  return { ok: true };
});

ipcMain.handle('db:import', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Importar base de datos',
    filters: [{ name: 'DB', extensions: ['db'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths?.[0]) return { ok: false, message: 'Cancelado' };
  await db.importFrom(filePaths[0]);
  return { ok: true, message: 'DB importada. Reinicia la app.' };
});

// Dialog helpers for wizard (local UI)
ipcMain.handle('dialog:pickFolder', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Seleccionar carpeta',
    properties: ['openDirectory']
  });
  if (canceled || !filePaths?.[0]) return { ok:false, message:'Cancelado' };
  return { ok:true, path: filePaths[0] };
});

ipcMain.handle('dialog:pickFile', async (_e, filters) => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Seleccionar archivo',
    filters: Array.isArray(filters) ? filters : undefined,
    properties: ['openFile']
  });
  if (canceled || !filePaths?.[0]) return { ok:false, message:'Cancelado' };
  return { ok:true, path: filePaths[0] };
});

/** Guardar archivo Excel (buffer en base64) con diálogo "Guardar como". */
ipcMain.handle('dialog:saveFileWithDialog', async (_e, filename, bufferBase64) => {
  const win = BrowserWindow.getFocusedWindow();
  const { canceled, filePath } = await dialog.showSaveDialog(win || null, {
    title: 'Guardar reporte Excel',
    defaultPath: filename || 'reporte.xlsx',
    filters: [{ name: 'Excel', extensions: ['xlsx'] }],
  });
  if (canceled || !filePath) return { ok: false, cancelled: true };
  const buf = Buffer.from(bufferBase64 || '', 'base64');
  fs.writeFileSync(filePath, buf);
  return { ok: true };
});

// ----------------------
// IMPRESIÓN (Windows por defecto + ESC/POS opcional)
// ----------------------

ipcMain.handle('print:listPrinters', async () => {
  try {
    if (!mainWindow) return { ok: false, message: 'Sin ventana' };
    const printers = await mainWindow.webContents.getPrintersAsync();
    return { ok: true, printers: printers.map(p => ({
      name: p.name,
      displayName: p.displayName || p.name,
      isDefault: !!p.isDefault,
      status: p.status,
    })) };
  } catch (e) {
    return { ok: false, message: String(e?.message || e) };
  }
});

function wrapTicketHtml(html, paperWidth) {
  const width = paperWidth === '58' ? '58mm' : '80mm';
  // Estilos básicos para impresión en ticket
  return `<!doctype html><html><head><meta charset="utf-8" />
  <style>
    @page { margin: 6mm; }
    body { font-family: Arial, sans-serif; width: ${width}; }
    .line{display:flex; justify-content:space-between; gap:8px;}
    .sep{border-top:1px dashed #999; margin:8px 0;}
  </style></head><body>${html}</body></html>`;
}

const PRINT_TIMEOUT_MS = 120000;

async function printWindowsTicket({ html, printerName, paperWidth }) {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true },
  });

  const wrapped = wrapTicketHtml(html, paperWidth);
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(wrapped));

  return await new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      try { win.destroy(); } catch {}
      resolve(result);
    };
    const timeout = setTimeout(() => {
      done({ ok: false, message: 'Tiempo de impresión agotado. Comprueba la impresora.' });
    }, PRINT_TIMEOUT_MS);
    win.webContents.print({
      silent: false,
      deviceName: printerName || undefined,
      printBackground: true,
    }, (success, failureReason) => {
      clearTimeout(timeout);
      if (!success) return done({ ok: false, message: failureReason || 'No se pudo imprimir' });
      done({ ok: true });
    });
  });
}

function buildEscposText({ data, paperWidth }) {
  // 58mm ~32 chars, 80mm ~48 chars
  const cols = paperWidth === '58' ? 32 : 48;
  const pad = (left, right) => {
    const l = String(left || '');
    const r = String(right || '');
    const space = Math.max(1, cols - l.length - r.length);
    return l + ' '.repeat(space) + r;
  };

  const lines = [];
  const center = (t) => {
    const s = String(t || '').trim();
    const padLeft = Math.max(0, Math.floor((cols - s.length) / 2));
    return ' '.repeat(padLeft) + s;
  };

  lines.push(center(data.header || 'MR SMARTPARKING'));
  if (data.ticket_no) lines.push(center(`Ticket #${data.ticket_no}`));
  lines.push('-'.repeat(cols));
  lines.push(pad('Placa', data.plate));
  lines.push(pad('Tipo', data.vehicleType));
  lines.push('-'.repeat(cols));
  lines.push(pad('Entrada', data.entry));
  lines.push(pad('Salida', data.exit));
  lines.push(pad('Tiempo', data.duration));
  lines.push('-'.repeat(cols));
  lines.push(pad('Total', data.total));
  if (data.paymentMethod) lines.push(pad('Pago', data.paymentMethod));
  lines.push('-'.repeat(cols));
  if (data.footer) {
    lines.push(center(data.footer));
  }
  lines.push('');
  lines.push('');
  return lines.join('\n');
}

async function printEscposTicket({ conn, printerName, ip, port, text }) {
  try {
    const { ThermalPrinter, PrinterTypes } = require('node-thermal-printer');
    const iface = (String(conn || 'NETWORK').toUpperCase() === 'USB')
      ? `printer:${printerName || ''}`
      : `tcp://${ip}:${port || 9100}`;

    if (String(conn || '').toUpperCase() === 'USB' && !printerName) {
      return { ok: false, message: 'Selecciona una impresora (USB) en Configuración' };
    }

    const printer = new ThermalPrinter({
      type: PrinterTypes.EPSON,
      interface: iface,
      options: { timeout: 5000 },
    });

    const isConnected = await printer.isPrinterConnected();
    if (!isConnected) return { ok: false, message: 'No se pudo conectar a la impresora (ESC/POS)' };

    printer.println(text);
    printer.cut();
    await printer.execute();
    return { ok: true };
  } catch (e) {
    return { ok: false, message: String(e?.message || e) };
  }
}

ipcMain.handle('print:ticket', async (_e, payload) => {
  try {
    const s = await settings.getSettings();
    const mode = payload?.mode || s.print_mode || 'WINDOWS';
    const paperWidth = String(payload?.paperWidth || s.paper_width || '80');

    if (mode === 'ESCPOS') {
      const conn = (payload?.escposConn || s.escpos_conn || 'NETWORK').toUpperCase();
      const ip = payload?.escposIp || s.escpos_ip;
      const port = Number(payload?.escposPort || s.escpos_port || 9100);
      const printerName = payload?.windowsPrinter || s.windows_printer || '';
      if (conn === 'NETWORK' && !ip) return { ok: false, message: 'Falta IP de la impresora (ESC/POS LAN)' };

      const text = payload?.escposText;
      if (!text) return { ok: false, message: 'Ticket vacío' };

      return await printEscposTicket({ conn, printerName, ip, port, text });
    }

    // WINDOWS
    const html = payload?.html;
    if (!html) return { ok: false, message: 'Ticket vacío' };
    const printerName = payload?.printerName || payload?.windowsPrinter || s.windows_printer || '';
    return await printWindowsTicket({ html, printerName, paperWidth });
  } catch (e) {
    return { ok: false, message: String(e?.message || e) };
  }
});

// helper exported for renderer build (optional)
ipcMain.handle('print:buildEscposText', async (_e, payload) => {
  try {
    const txt = buildEscposText(payload || {});
    return { ok: true, text: txt };
  } catch (e) {
    return { ok: false, message: String(e?.message || e) };
  }
});
