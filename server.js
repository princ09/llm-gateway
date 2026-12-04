import http from 'node:http';
import { Gateway, defaultProviders } from './docs/gateway.js';
const gw = new Gateway({ providers: defaultProviders(), ratePerMin: 30, burst: 8, budgetTokens: 2000 });
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type,x-api-key' };
const send = (res, c, o) => { res.writeHead(c, { 'content-type': 'application/json', ...CORS }); res.end(JSON.stringify(o)); };
export const handler = (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (u.pathname === '/health') return send(res, 200, { ok: true });
  if (u.pathname === '/v1/stats') return send(res, 200, gw.stats());
  if (u.pathname === '/v1/providers' && req.method === 'GET') return send(res, 200, { strategy: gw.strategy, providers: gw.providers.map(p => ({ name: p.name, costPer1k: p.costPer1k, latencyMs: p.latencyMs, down: p.down })) });
  if (u.pathname === '/v1/admin' && req.method === 'POST') return body(req, res, b => {
    if (['cheapest', 'fastest', 'order'].includes(b.strategy)) gw.strategy = b.strategy;
    for (const p of gw.providers) if (b.down && p.name in b.down) p.down = !!b.down[p.name];
    send(res, 200, { strategy: gw.strategy, down: gw.providers.filter(p => p.down).map(p => p.name) });
  });
  if (u.pathname === '/v1/complete' && req.method === 'POST') return body(req, res, async b => {
    const key = String(req.headers['x-api-key'] || 'anonymous').slice(0, 40);
    const r = await gw.complete(key, b.prompt && String(b.prompt).slice(0, 2000));
    const { status, ...rest } = r; send(res, status, rest);
  });
  send(res, 404, { error: 'not found' });
};
function body(req, res, fn) {
  let d = '', n = 0;
  req.on('data', c => { n += c.length; if (n > 20000) { send(res, 413, { error: 'too large' }); req.destroy(); } else d += c; });
  req.on('end', () => { if (n > 20000) return; try { fn(JSON.parse(d || '{}')); } catch { send(res, 400, { error: 'invalid JSON' }); } });
}
if (process.argv[1] === new URL(import.meta.url).pathname) http.createServer(handler).listen(process.env.PORT || 3000, () => console.log('listening'));
