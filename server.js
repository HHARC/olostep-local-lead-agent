// Zero-dependency web server for the Local Lead Agent.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { runAgent } = require('./agent');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const jobs = new Map();

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', c => { d += c; if (d.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
  });
}

function toCsv(leads) {
  const cols = ['score', 'name', 'category', 'address', 'phone', 'email', 'website', 'hasWebsite', 'rating', 'reviews', 'services', 'issues', 'hook', 'message'];
  const esc = v => `"${String(Array.isArray(v) ? v.join('; ') : v ?? '').replace(/"/g, '""')}"`;
  return [cols.join(','), ...leads.map(l => cols.map(c => esc(l[c])).join(','))].join('\n');
}

function savedRuns() {
  return fs.readdirSync(DATA_DIR).filter(f => f.endsWith('.json')).sort().reverse().map(f => {
    const j = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8'));
    return { id: f.replace('.json', ''), category: j.category, area: j.area, count: j.leads.length, createdAt: j.createdAt };
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'POST' && url.pathname === '/api/run') {
      const { category, area, limit, senderName, offer } = await readBody(req);
      if (!category || !area) return send(res, 400, { error: 'category and area are required' });
      const id = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const job = { id, status: 'running', logs: [], leads: [], category, area };
      jobs.set(id, job);
      const log = m => { job.logs.push(`${new Date().toLocaleTimeString()}  ${m}`); console.log(m); };
      runAgent({ category, area, limit, senderName, offer }, log, lead => job.leads.push(lead))
        .then(result => {
          job.status = 'done'; job.leads = result.leads; job.source = result.source;
          fs.writeFileSync(path.join(DATA_DIR, `${id}.json`), JSON.stringify(result, null, 2));
        })
        .catch(e => { job.status = 'error'; job.error = e.message; log(`ERROR: ${e.message}`); });
      return send(res, 200, { id });
    }
    let m;
    if ((m = url.pathname.match(/^\/api\/jobs\/([\w-]+)$/))) {
      const job = jobs.get(m[1]);
      if (job) return send(res, 200, job);
      const file = path.join(DATA_DIR, `${m[1]}.json`);
      if (fs.existsSync(file)) { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return send(res, 200, { id: m[1], status: 'done', logs: [], ...j }); }
      return send(res, 404, { error: 'not found' });
    }
    if ((m = url.pathname.match(/^\/api\/jobs\/([\w-]+)\/csv$/))) {
      const job = jobs.get(m[1]) || (fs.existsSync(path.join(DATA_DIR, `${m[1]}.json`)) && JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${m[1]}.json`), 'utf8')));
      if (!job) return send(res, 404, { error: 'not found' });
      res.setHeader('Content-Disposition', `attachment; filename="leads-${m[1]}.csv"`);
      return send(res, 200, toCsv(job.leads), 'text/csv');
    }
    if (url.pathname === '/api/runs') return send(res, 200, savedRuns());
    if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'index.html')), 'text/html; charset=utf-8');
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

server.listen(PORT, () => {
  console.log(`Local Lead Agent running at http://localhost:${PORT}`);
  if (!process.env.OLOSTEP_API_KEY) console.log('WARNING: OLOSTEP_API_KEY is not set. Copy .env.example to .env and add your key.');
});
