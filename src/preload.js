const { contextBridge, ipcRenderer } = require('electron');

async function getClientConfig() {
  try {
    const res = await ipcRenderer.invoke('clientConfig:get');
    return (res && res.ok && res.config) ? res.config : { mode:'LOCAL' };
  } catch {
    return { mode:'LOCAL' };
  }
}

// Token de sesión LAN. Vive solo aquí (preload), no en el renderer ni en localStorage.
let lanToken = null;

async function rpcInvoke(method, params) {
  try {
    const cfg = await getClientConfig();
    if ((cfg.mode || 'LOCAL') === 'CLIENT') {
      const url = (cfg.serverUrl || 'http://127.0.0.1:4545') + '/rpc';
      const headers = { 'Content-Type': 'application/json' };
      if (lanToken) headers['Authorization'] = 'Bearer ' + lanToken;
      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ method, params }),
      });

      // Si el servidor devuelve HTML/otro formato o un status != 200,
      // evitamos que reviente el renderer y devolvemos un error manejable.
      const text = await resp.text();
      try {
        const json = JSON.parse(text || '{}');
        if (method === 'auth:login') {
          lanToken = json && json.ok && json.token ? String(json.token) : null;
          if (json && json.token) delete json.token; // el renderer no necesita verlo
        }
        if (!resp.ok && json && typeof json === 'object') {
          return { ok:false, message: json.message || ('HTTP ' + resp.status) };
        }
        return json;
      } catch {
        return { ok:false, message: (!resp.ok ? ('HTTP ' + resp.status + ' ' + resp.statusText) : 'Respuesta inválida del servidor') };
      }
    }
    // LOCAL/HOST: use IPC local handlers
    return await ipcRenderer.invoke(method, ...(params || []));
  } catch (e) {
    return { ok:false, message: String(e && e.message ? e.message : e) };
  }
}

contextBridge.exposeInMainWorld('api', {
  // License (siempre local)
  getMachineId: () => ipcRenderer.invoke('license:machineId'),
  getLicenseStatus: () => ipcRenderer.invoke('license:status'),
  activateLicense: (token) => ipcRenderer.invoke('license:activate', token),
  activateLicenseOnline: (clave) => ipcRenderer.invoke('license:activateOnline', clave),
  releaseLicense: () => ipcRenderer.invoke('license:release'),

  // Client config (LAN)
  getClientConfig: () => ipcRenderer.invoke('clientConfig:get'),
  setClientConfig: (cfg) => ipcRenderer.invoke('clientConfig:set', cfg),

  getAppInfo: () => ipcRenderer.invoke('app:info'),

  getFirstRunWizardStatus: () => ipcRenderer.invoke('auth:getFirstRunWizardStatus'),
  createFirstAdmin: (email, password) => ipcRenderer.invoke('auth:createFirstAdmin', email, password),
  resetFirstAdminPassword: (codigo) => ipcRenderer.invoke('auth:resetFirstAdminPassword', codigo),
  hasRecoveryCode: () => ipcRenderer.invoke('auth:hasRecoveryCode'),
  generateRecoveryCode: () => ipcRenderer.invoke('auth:generateRecoveryCode'),

  login: (u,p) => rpcInvoke('auth:login', [u,p]),
  logout: async () => { lanToken = null; try { await ipcRenderer.invoke('auth:logout'); } catch {} return { ok: true }; },
  changePassword: (u, oldP, newP) => rpcInvoke('auth:changePassword', [u, oldP, newP]),

  listUsers: (actorEmail) => rpcInvoke('users:list', [actorEmail]),
  createUser: (actorEmail, payload) => rpcInvoke('users:create', [actorEmail, payload]),
  resetUserPassword: (actorEmail, userEmail) => rpcInvoke('users:resetPassword', [actorEmail, userEmail]),

  getSettings: () => rpcInvoke('settings:get', []),
  saveSettings: (actorEmail, payload) => rpcInvoke('settings:save', [actorEmail, payload]),

  getActiveShift: () => rpcInvoke('shift:getActive', []),
  openShift: (actorEmail, payload) => rpcInvoke('shift:open', [actorEmail, payload]),
  closeShift: (actorEmail, payload) => rpcInvoke('shift:close', [actorEmail, payload]),

  getCashSummaryToday: (actorEmail) => rpcInvoke('cash:summaryToday', [actorEmail]),
  addMovement: (actorEmail, payload) => rpcInvoke('cash:addMovement', [actorEmail, payload]),
  listMovements: (actorEmail) => rpcInvoke('cash:listMovements', [actorEmail]),
  approveMovement: (actorEmail, movementId, approve) => rpcInvoke('cash:approveMovement', [actorEmail, movementId, approve]),

  getActive: () => rpcInvoke('parking:active', []),
  registerEntry: (actorEmail, payload) => rpcInvoke('parking:registerEntry', [actorEmail, payload]),
  findActiveByPlate: (plate) => rpcInvoke('parking:findActiveByPlate', [plate]),
  calcExit: (vehicleId) => rpcInvoke('parking:calcExit', [vehicleId]),
  confirmExit: (actorEmail, payload) => rpcInvoke('parking:confirmExit', [actorEmail, payload]),
  getLastTransaction: (actorEmail) => rpcInvoke('parking:lastTransaction', [actorEmail]),

  getReportTx: (actorEmail, range) => rpcInvoke('report:tx', [actorEmail, range]),
  getReportMov: (actorEmail, range) => rpcInvoke('report:mov', [actorEmail, range]),
  getDashboard: (actorEmail) => rpcInvoke('cash:dashboard', [actorEmail]),
  exportReportCsv: (actorEmail, payload) => rpcInvoke('report:exportCsv', [actorEmail, payload]),
  exportReportExcel: async (actorEmail, payload) => {
    const res = await rpcInvoke('report:exportExcel', [actorEmail, payload]);
    if (!res.ok) return res;
    if (res.bufferBase64 && res.filename) {
      const saveRes = await ipcRenderer.invoke('dialog:saveFileWithDialog', res.filename, res.bufferBase64);
      if (saveRes && saveRes.cancelled) return { ok: false, cancelled: true };
      if (!saveRes || !saveRes.ok) return { ok: false, message: 'No se pudo guardar el archivo.' };
    }
    return res;
  },

  historyByPlate: (actorEmail, payload) => rpcInvoke('parking:historyByPlate', [actorEmail, payload]),

  listReservations: (actorEmail, payload) => rpcInvoke('reservations:list', [actorEmail, payload]),
  createReservation: (actorEmail, payload) => rpcInvoke('reservations:create', [actorEmail, payload]),
  cancelReservation: (actorEmail, id) => rpcInvoke('reservations:cancel', [actorEmail, id]),
  getReservationPendingByPlate: (actorEmail, plate) => rpcInvoke('reservations:getPendingByPlate', [actorEmail, plate]),

  // Tickets
  searchTickets: (actorEmail, payload) => rpcInvoke('ticket:search', [actorEmail, payload]),
  getTicketById: (actorEmail, txId) => rpcInvoke('ticket:getById', [actorEmail, txId]),
  voidTicket: (actorEmail, payload) => rpcInvoke('ticket:void', [actorEmail, payload]),

  // Abonados
  listSubscribers: (actorEmail) => rpcInvoke('subscribers:list', [actorEmail]),
  createSubscriber: (actorEmail, payload) => rpcInvoke('subscribers:create', [actorEmail, payload]),
  updateSubscriber: (actorEmail, id, payload) => rpcInvoke('subscribers:update', [actorEmail, id, payload]),
  deleteSubscriber: (actorEmail, id) => rpcInvoke('subscribers:delete', [actorEmail, id]),

  // Tarifas
  listTariffs: (actorEmail, vehicleType) => rpcInvoke('tariffs:list', [actorEmail, vehicleType]),
  createTariff: (actorEmail, payload) => rpcInvoke('tariffs:create', [actorEmail, payload]),
  updateTariff: (actorEmail, id, payload) => rpcInvoke('tariffs:update', [actorEmail, id, payload]),
  setActiveTariff: (actorEmail, id) => rpcInvoke('tariffs:setActive', [actorEmail, id]),

  // Sedes
  listSites: (actorEmail) => rpcInvoke('sites:list', [actorEmail]),
  createSite: (actorEmail, payload) => rpcInvoke('sites:create', [actorEmail, payload]),
  updateSite: (actorEmail, id, payload) => rpcInvoke('sites:update', [actorEmail, id, payload]),
  setCurrentSite: (actorEmail, siteId) => rpcInvoke('sites:setCurrent', [actorEmail, siteId]),

  // Backups (siempre local: en CLIENT no se envían al servidor)
  listBackups: () => ipcRenderer.invoke('backup:list'),
  exportBackupTo: (folderPath) => ipcRenderer.invoke('backup:export', folderPath),
  restoreBackupFrom: (filePath) => ipcRenderer.invoke('backup:restore', filePath),

  // Dialog helpers (local only)
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  pickFile: (filters) => ipcRenderer.invoke('dialog:pickFile', filters || null),
  // Convenience: used by UI backup restore button
  pickDbFile: () => ipcRenderer.invoke('dialog:pickFile', [
    { name: 'Backup / DB', extensions: ['zip','sqlite','db'] },
    { name: 'Todos', extensions: ['*'] }
  ]),

  exportDb: () => ipcRenderer.invoke('db:export'),
  importDb: () => ipcRenderer.invoke('db:import'),

  // Printing (local only; even in LAN CLIENT mode, imprime en esta PC)
  listPrinters: () => ipcRenderer.invoke('print:listPrinters'),
  printTicket: (payload) => ipcRenderer.invoke('print:ticket', payload),
  buildEscposText: (payload) => ipcRenderer.invoke('print:buildEscposText', payload),
});
