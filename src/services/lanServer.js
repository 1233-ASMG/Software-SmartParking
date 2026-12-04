const http = require('http');
const os = require('os');

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

function getLanIps() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) ips.push(iface.address);
    }
  }
  return ips;
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

/**
 * Servidor JSON-RPC mínimo: POST /rpc { method, params }
 * `handlers[method](ctx, ...params)` recibe ctx = { token, ip }.
 * La autorización (token -> usuario) la hace quien construye los handlers (main.js).
 *
 * Nota: es HTTP plano dentro de la red local. Ver README → Seguridad LAN.
 */
function startLanServer({ port, handlers }) {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/rpc') return send(res, 404, { ok: false, message: 'Not found' });

      let body = '';
      let size = 0;
      let tooBig = false;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          tooBig = true;
          req.destroy();
          return;
        }
        body += chunk;
      });
      await new Promise((r) => {
        req.on('end', r);
        req.on('close', r);
      });
      if (tooBig) return;

      let payload;
      try {
        payload = JSON.parse(body || '{}');
      } catch {
        payload = {};
      }

      const method = payload.method;
      const params = Array.isArray(payload.params) ? payload.params : [];
      if (!method || typeof method !== 'string') return send(res, 400, { ok: false, message: 'Missing method' });
      const fn = Object.prototype.hasOwnProperty.call(handlers, method) ? handlers[method] : null;
      if (!fn) return send(res, 400, { ok: false, message: 'Unknown method' });

      const auth = String(req.headers['authorization'] || '');
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      const ip = req.socket?.remoteAddress || 'unknown';

      const result = await fn({ token, ip }, ...params);
      if (result && result.__status) {
        const { __status, ...rest } = result;
        return send(res, __status, rest);
      }
      return send(res, 200, result);
    } catch (e) {
      // No se filtran detalles internos (rutas, SQL) a otros PCs.
      console.error('[LAN] error:', e);
      return send(res, 500, { ok: false, message: 'Error interno del servidor' });
    }
  });

  server.requestTimeout = 15000;
  server.headersTimeout = 10000;

  return new Promise((resolve, reject) => {
    server.listen(port, '0.0.0.0', () => resolve({ server, port, ips: getLanIps() }));
    server.on('error', reject);
  });
}

module.exports = { startLanServer, getLanIps };
