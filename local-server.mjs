// Локальный сервер для разработки: раздаёт статику и проксирует /webgate/* на magnit.ru.
// Запуск: node local-server.mjs  (открыть http://localhost:8787)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const MAGNIT = 'https://magnit.ru';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ALLOW = [
  /^\/webgate\/shops\/v1\/shop_by_point$/,
  /^\/webgate\/v3\/suggestions$/,
  /^\/webgate\/v2\/goods\/search$/,
  /^\/webgate\/v2\/goods\/\d+\/stores\/[A-Za-z0-9_-]+$/,
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname.startsWith('/webgate/')) {
      if (!ALLOW.some((re) => re.test(url.pathname))) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
        return;
      }
      const headers = {
        accept: 'application/json',
        'accept-language': 'ru-RU,ru;q=0.9',
        'user-agent': UA,
        origin: MAGNIT,
        referer: MAGNIT + '/',
        'x-device-id': req.headers['x-device-id'] || 'local-dev-device',
      };
      const init = { method: req.method, headers };
      if (req.method === 'POST') {
        headers['content-type'] = 'application/json';
        init.body = (await readBody(req)).toString('utf8');
      }
      const up = await fetch(MAGNIT + url.pathname + url.search, init);
      const buf = Buffer.from(await up.arrayBuffer());
      res.writeHead(up.status, {
        'Content-Type': up.headers.get('content-type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(buf);
      return;
    }

    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = normalize(join(ROOT, rel));
    if (!file.startsWith(normalize(ROOT))) {
      res.writeHead(403); res.end('Forbidden'); return;
    }
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found: ' + e.message);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Магнит Рядом (local): http://localhost:${PORT}`);
});
