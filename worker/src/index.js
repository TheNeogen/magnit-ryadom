/**
 * Cloudflare Worker: прокси к публичному API magnit.ru для сайта «Магнит Рядом».
 * Пропускает только нужные пути /webgate/*, добавляет обязательные заголовки
 * (Origin/Referer/X-Device-Id — браузер не даёт их подменить) и CORS-заголовки.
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
  // CORS открыт для GitHub Pages (и локальной отладки). Данные публичные, прокси только читает каталог.
  const allowOrigin = origin || '*';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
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

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method !== 'GET' && request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405, origin);
    }

    if (!ALLOWED_PATHS.some((re) => re.test(url.pathname))) {
      return jsonResponse({ error: 'Not found' }, 404, origin);
    }

    const upstreamUrl = MAGNIT_ORIGIN + url.pathname + url.search;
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
  },
};
