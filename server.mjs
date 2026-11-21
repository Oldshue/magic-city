// server.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 17863);
const HOST = '127.0.0.1';
const API = 'http://127.0.0.1:17862/v1/chat/completions';
const PLACES = ['20th Street', 'Crown Lunch Counter', 'Walker Tailoring', 'Heaviest Corner Drug Co'];
const MIME = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const STATIC = { '/': 'index.html', '/index.html': 'index.html', '/main.mjs': 'main.mjs', '/world.mjs': 'world.mjs', '/simulation.mjs': 'simulation.mjs' };
const THREE = { '/three.module.js': 'three.module.js', '/three.core.js': 'three.core.js' };
const ACTIVITIES = ['sweep', 'deliver', 'linger'];
let inflight = false;

const send = (res, code, obj, type = 'application/json') => {
  const body = type === 'application/json' ? JSON.stringify(obj) : obj;
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  res.end(body);
};

const readBody = (req, limit) => new Promise((resolve, reject) => {
  let n = 0, data = '';
  req.on('data', c => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else data += c; });
  req.on('end', () => resolve(data));
  req.on('error', reject);
});

const validateBeat = (b) => {
  if (!b || typeof b !== 'object') return null;
  const period = typeof b.period === 'string' && ['morning', 'midday', 'evening'].includes(b.period.toLowerCase()) ? b.period.toLowerCase() : null;
  const nearby = typeof b.nearby === 'string' ? b.nearby.slice(0, 80) : null;
  if (!period || !nearby) return null;
  const parts = nearby.split(/[,;]/).map(s => s.trim()).filter(Boolean);
  if (!parts.length || parts.length > 4) return null;
  for (const p of parts) if (!PLACES.includes(p)) return null;
  return { period, nearby: parts.join(', ') };
};

const validateOut = (o) => {
  if (!o || typeof o !== 'object') return null;
  if (!ACTIVITIES.includes(o.activity)) return null;
  const cap = typeof o.caption === 'string' ? o.caption.trim() : '';
  const words = cap.split(/\s+/).filter(Boolean);
  if (words.length < 3 || words.length > 15 || /["'`]/.test(cap)) return null;
  return { activity: o.activity, caption: cap };
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const p = url.pathname;
    if (req.method === 'GET' && p === '/api/health') return send(res, 200, { ok: true, model: 'inkling-2-mini' });
    if (req.method === 'GET' && (STATIC[p] || THREE[p])) {
      const file = STATIC[p] || THREE[p];
      const filePath = STATIC[p] ? path.join(__dirname, file) : path.join(__dirname, 'node_modules', 'three', 'build', file);
      const ext = path.extname(file);
      const data = await fs.promises.readFile(filePath);
      return send(res, 200, data, MIME[ext] || 'application/octet-stream');
    }
    if (req.method === 'POST' && p === '/api/beat') {
      const origin = req.headers.origin;
      if (origin && origin !== `http://${HOST}:${PORT}` && origin !== `http://${HOST}:${PORT}/`) return send(res, 403, { error: 'forbidden origin' });
      let raw;
      try { raw = await readBody(req, 2048); } catch { return send(res, 413, { error: 'payload too large' }); }
      let parsed;
      try { parsed = JSON.parse(raw); } catch { return send(res, 400, { error: 'invalid JSON' }); }
      const v = validateBeat(parsed);
      if (!v) return send(res, 400, { error: 'invalid beat' });
      if (inflight) return send(res, 429, { error: 'busy' });
      inflight = true;
      try {
        const prompt = `Birmingham Alabama 1929. Period: ${v.period}. Nearby: ${v.nearby}. Pick one small believable everyday street activity (sweep, deliver, linger) a pedestrian will visibly do. Return JSON only: {"activity": "...", "caption": "3-15 words, plain, specific to the action, no quests/conflict/narrative, no named real people"}.`;
        const r = await fetch(API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'inkling-2-mini', max_tokens: 192, reasoning_budget_tokens: 32, temperature: 0.4, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }),
          signal: AbortSignal.timeout(100000)
        });
        if (!r.ok) return send(res, 502, { error: 'upstream error', status: r.status });
        const j = await r.json();
        const text = j?.choices?.[0]?.message?.content ?? '';
        let out;
        try { out = validateOut(JSON.parse(text)); } catch { out = null; }
        if (!out) return send(res, 502, { error: 'invalid model output' });
        return send(res, 200, out);
      } catch (e) {
        return send(res, 504, { error: 'upstream timeout' });
      } finally { inflight = false; }
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    return send(res, 500, { error: 'internal error' });
  }
});

server.listen(PORT, HOST, () => console.log(`ready: http://${HOST}:${PORT}/`));
