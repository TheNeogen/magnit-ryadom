/**
 * Netlify Function (v2): прокси к публичному API magnit.ru для сайта «Магнит Рядом».
 * Тот же код, что и Cloudflare Worker (worker/src/index.js), но на Netlify —
 * домен *.workers.dev не открывается из российских сетей, а *.netlify.app работает.
 * Пропускает только нужные пути /webgate/*, добавляет заголовки Origin/Referer/X-Device-Id
 * и CORS-ответы.
 */

const MAGNIT_ORIGIN = 'https://magnit.ru';

const ALLOWED_PATHS = [
  /^\/webgate\/shops\/v1\/shop_by_point$/,
  /^\/webgate\/v3\/suggestions$/,
  /^\/webgate\/v2\/goods\/search$/,
  /^\/webgate\/v2\/goods\/\d+\/stores\/[A-Za-z0-9_-]+$/,
];

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/131.0.0.0 Safari/537.36';

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function jsonResponse(obj, status, origin) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      ...corsHeaders(origin),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

// Вытаскивает путь /webgate/... независимо от того, как Netlify переписал URL
// (/api/..., /.netlify/functions/proxy/... или исходный путь).
function extractWebgatePath(pathname) {
  const idx = pathname.indexOf('/webgate/');
  return idx >= 0 ? pathname.slice(idx) : pathname;
}

export default async (request) => {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin') || '';
  const cors = corsHeaders(origin);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== 'GET' && request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, origin);
  }

  const path = extractWebgatePath(url.pathname);
  if (!ALLOWED_PATHS.some((re) => re.test(path))) {
    return jsonResponse({ error: 'Not found' }, 404, origin);
  }

  const upstreamUrl = MAGNIT_ORIGIN + path + url.search;
  const headers = {
    'accept': 'application/json',
    'accept-language': 'ru-RU,ru;q=0.9',
    'user-agent': UA,
    'origin': MAGNIT_ORIGIN,
    'referer': MAGNIT_ORIGIN + '/',
    'x-device-id': request.headers.get('X-Device-Id') || crypto.randomUUID(),
  };

  const init = { method: request.method, headers };
  if (request.method === 'POST') {
    headers['content-type'] = 'application/json';
    init.body = await request.text();
  }

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, init);
  } catch (e) {
    return jsonResponse({ error: 'Upstream unavailable' }, 502, origin);
  }

  const body = await upstream.arrayBuffer();
  const responseHeaders = new Headers(cors);
  responseHeaders.set('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
  responseHeaders.set('Cache-Control', 'no-store');
  return new Response(body, { status: upstream.status, headers: responseHeaders });
};

export const config = {
  path: ['/api/*', '/.netlify/functions/proxy/*', '/.netlify/functions/proxy'],
};
