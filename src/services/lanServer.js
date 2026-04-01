const http = require('http');
const os = require('os');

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

/**
 * Starts a minimal JSON-RPC server:
 * POST /rpc { method: string, params: any[] }
 */
function startLanServer({ port, handlers }) {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/rpc') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok:false, message:'Not found' }));
        return;
      }
      let body = '';
      req.on('data', chunk => body += chunk);
      await new Promise(r => req.on('end', r));
      let payload;
      try { payload = JSON.parse(body || '{}'); } catch { payload = {}; }

      const method = payload.method;
      const params = Array.isArray(payload.params) ? payload.params : [];
      if (!method || typeof method !== 'string') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok:false, message:'Missing method' }));
        return;
      }
      const fn = handlers[method];
      if (!fn) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok:false, message:'Unknown method: ' + method }));
        return;
      }
      const result = await fn(...params);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok:false, message: String(e && e.message ? e.message : e) }));
    }
  });

  return new Promise((resolve, reject) => {
    server.listen(port, '0.0.0.0', () => resolve({ server, port, ips: getLanIps() }));
    server.on('error', reject);
  });
}

module.exports = { startLanServer, getLanIps };
