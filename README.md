# Магнит Рядом — веб-версия

Поиск товаров по ближайшим магазинам Магнита: полочные цены, адреса, сортировки,
радиус, геолокация, быстрый список с желаемой ценой и уведомлением, цена за кг
для весовых товаров. Полный аналог Android-приложения «Магнит Рядом» (v1.6).

Сайт статический (HTML/CSS/JS без сборки) и лежит на **GitHub Pages**:
<https://theneogen.github.io/magnit-ryadom/>.
Запросы к API Магнита идут через прокси: браузер не может обращаться к
`magnit.ru` напрямую из-за CORS, а прокси добавляет нужные заголовки и CORS-ответы.

Прокси развёрнут как **Netlify Function** (`netlify/functions/proxy.mjs`,
`https://magnit-ryadom.netlify.app/api`), потому что домен `*.workers.dev`
не открывается из российских сетей. Тот же код для Cloudflare Worker лежит в
`worker/` (на случай своего домена на Cloudflare). Полная копия сайта также
опубликована на Netlify: <https://magnit-ryadom.netlify.app/>.

## Файлы

```
index.html                      страница
styles.css                      стили
app.js                          вся логика (поиск, сортировки, быстрый список, цена за кг)
config.js                       адрес прокси (apiBase)
manifest.webmanifest            PWA-манифест
icon-192.png, icon-512.png
netlify.toml                    конфиг Netlify
netlify/functions/proxy.mjs     прокси для Netlify Functions (/api/*)
worker/src/index.js             тот же прокси для Cloudflare Worker (альтернатива)
worker/wrangler.toml            конфиг Worker
local-server.mjs                локальный сервер для разработки (статика + прокси)
```

## Локальный запуск

```powershell
node local-server.mjs
# открыть http://localhost:8787
```

Для локального запуска в `config.js` можно поставить `apiBase: ''` — запросы
пойдут на тот же `localhost:8787`, который проксирует `/webgate/*` на `magnit.ru`.
Перед коммитом верните адрес Netlify: `https://magnit-ryadom.netlify.app/api`.

## Деплой (как сделано сейчас)

1. **GitHub Pages** — репозиторий `TheNeogen/magnit-ryadom`, ветка `main`,
   Settings → Pages → Deploy from a branch → `main` / `/ (root)`.
   URL: <https://theneogen.github.io/magnit-ryadom/>.

2. **Netlify Function (API-прокси)**:

   ```powershell
   npx netlify-cli login
   npx netlify-cli deploy --prod --dir .
   ```

   Netlify Function доступна по `https://magnit-ryadom.netlify.app/api/webgate/...`.

3. **config.js** — `apiBase: 'https://magnit-ryadom.netlify.app/api'`.

### Вариант с Cloudflare Worker

Код в `worker/` готов, но `*.workers.dev` в РФ блокируется (TLS handshake
failure). Если подключить к Worker свой домен на Cloudflare и он будет
доступен, можно поставить в `config.js` его адрес:

```powershell
cd worker
npx wrangler deploy
```

**Важно:** после создания нового сайта Netlify включил SSO-защиту
(`sso_login: true`) — сайт отдавал 401. Лечится отключением:
`netlify api updateSite --data '{"site_id":"<id>","body":{"sso_login":false}}'`.

## Что умеет

- Поиск по ближайшим магазинам Магнита (до 8 магазинов: центр + кольцо точек).
- Подсказки в строке поиска (debounce 250 мс).
- Картинки товаров, бейджи акций, цена «от … до …», старые цены, «по карте».
- **Весовые товары**: цена с весом («132,99 ₽ / 700 г») и строка «Цена за кг: 189,99 ₽/кг».
- Сортировки: по умолчанию, дешёвые, дорогие, название, акции, разброс цены, ближе всего.
- Радиус 1,5 / 3 / 5 / 8 км; кнопка «Рядом со мной» (геолокация браузера).
- Быстрый список (localStorage): желаемая цена, проверка минимальной цены по
  магазинам, плашка «🔔 Цена достигнута» один раз при достижении цели.
- Тап по магазину — открыть точку в Яндекс.Картах.
