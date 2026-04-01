/**
 * Mapa único de handlers RPC compartido por IPC (local) y servidor LAN.
 * Evita duplicar lógica y desincronización entre ambos canales.
 */

const auth = require('./auth');
const settings = require('./settings');
const parking = require('./parking');
const cash = require('./cash');
const subscribers = require('./subscribers');
const tariffs = require('./tariffs');
const sites = require('./sites');
const reservations = require('./reservations');

function getHandlers() {
  return {
    'auth:login': (u, p) => auth.login(u, p),
    'auth:changePassword': (u, oldP, newP) => auth.changePassword(u, oldP, newP),

    'users:list': (actorEmail) => auth.listUsers(actorEmail),
    'users:create': (actorEmail, payload) => auth.createUser(actorEmail, payload),
    'users:resetPassword': (actorEmail, userEmail) => auth.resetPassword(actorEmail, userEmail),

    'settings:get': () => settings.getSettings(),
    'settings:save': (actorEmail, payload) => settings.saveSettings(actorEmail, payload),

    'shift:getActive': () => cash.getActiveShift(),
    'shift:open': (actorEmail, openingCents) => cash.openShift(actorEmail, openingCents),
    'shift:close': (actorEmail, payload) => cash.closeShift(actorEmail, payload),

    'cash:summaryToday': (actorEmail) => cash.getTodaySummary(actorEmail),
    'cash:addMovement': (actorEmail, payload) => cash.addMovement(actorEmail, payload),
    'cash:listMovements': (actorEmail) => cash.listMovementsForShift(actorEmail),
    'cash:approveMovement': (actorEmail, movementId, approve) => cash.approveMovement(actorEmail, movementId, approve),

    'parking:active': () => parking.listActive(),
    'parking:registerEntry': (actorEmail, payload) => parking.registerEntry(actorEmail, payload),
    'parking:findActiveByPlate': (plate) => parking.findActiveByPlate(plate),
    'parking:calcExit': (vehicleId) => parking.calculateExit(vehicleId),
    'parking:confirmExit': (actorEmail, payload) => parking.confirmExit(actorEmail, payload),
    'parking:lastTransaction': (actorEmail) => parking.getLastTransaction(actorEmail),
    'parking:historyByPlate': (actorEmail, payload) => parking.historyByPlate(actorEmail, payload),

    'ticket:search': (actorEmail, payload) => parking.searchTickets(actorEmail, payload),
    'ticket:getById': (actorEmail, txId) => parking.getTicketById(actorEmail, txId),
    'ticket:void': (actorEmail, payload) => parking.voidTicket(actorEmail, payload),

    'report:tx': (actorEmail, range) => cash.reportTransactions(actorEmail, range),
    'report:mov': (actorEmail, range) => cash.reportMovements(actorEmail, range),
    'cash:dashboard': (actorEmail) => cash.getDashboard(actorEmail),
    'report:exportCsv': (actorEmail, payload) => cash.exportReportAsCsv(actorEmail, payload),
    'report:exportExcel': async (actorEmail, payload) => {
      const res = await cash.exportReportAsExcel(actorEmail, payload);
      if (!res.ok) return res;
      return { ok: true, filename: res.filename, bufferBase64: res.buffer.toString('base64') };
    },

    'reservations:list': (actorEmail, payload) => reservations.list(actorEmail, payload),
    'reservations:create': (actorEmail, payload) => reservations.create(actorEmail, payload),
    'reservations:cancel': (actorEmail, id) => reservations.cancel(actorEmail, id),
    'reservations:getPendingByPlate': (actorEmail, plate) => reservations.getPendingByPlate(actorEmail, plate),

    'sites:list': (actorEmail) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      return sites.list();
    },
    'sites:create': (actorEmail, payload) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      return sites.create(payload);
    },
    'sites:update': (actorEmail, id, payload) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      return sites.update(id, payload);
    },
    'sites:setCurrent': async (actorEmail, siteId) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      return settings.saveSettings(actorEmail, { current_site_id: siteId });
    },

    'subscribers:list': async (actorEmail) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      const siteId = await settings.getCurrentSiteId();
      return subscribers.list(siteId);
    },
    'subscribers:create': async (actorEmail, payload) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      const siteId = await settings.getCurrentSiteId();
      return subscribers.create(siteId, payload);
    },
    'subscribers:update': async (actorEmail, id, payload) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      const siteId = await settings.getCurrentSiteId();
      return subscribers.update(siteId, id, payload);
    },
    'subscribers:delete': async (actorEmail, id) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      const siteId = await settings.getCurrentSiteId();
      return subscribers.remove(siteId, id);
    },

    'tariffs:list': async (actorEmail, vehicleType) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      const siteId = await settings.getCurrentSiteId();
      return tariffs.list(siteId, String(vehicleType || 'CARRO').toUpperCase());
    },
    'tariffs:create': async (actorEmail, payload) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      const siteId = await settings.getCurrentSiteId();
      return tariffs.create(siteId, payload);
    },
    'tariffs:update': async (actorEmail, id, payload) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      const siteId = await settings.getCurrentSiteId();
      return tariffs.update(siteId, id, payload);
    },
    'tariffs:setActive': async (actorEmail, id) => {
      const perm = auth.requireAdmin(actorEmail);
      if (!perm.ok) return perm;
      const siteId = await settings.getCurrentSiteId();
      return tariffs.setActive(siteId, id);
    },
  };
}

module.exports = { getHandlers };
