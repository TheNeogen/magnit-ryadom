# Магнит Рядом — веб-версия

Поиск товаров по ближайшим магазинам Магнита: полочные цены, адреса, сортировки,
радиус, геолокация, быстрый список с желаемой ценой и уведомлением, цена за кг
для весовых товаров. Полный аналог Android-приложения «Магнит Рядом» (v1.6).

Сайт статический (HTML/CSS/JS без сборки) и лежит на **GitHub Pages**.
Запросы к API Магнита идут через **Cloudflare Worker** (`worker/`): браузер не
может обращаться к `magnit.ru` напрямую из-за CORS, а Worker добавляет нужные
заголовки и CORS-ответы.

## Файлы

```
index.html               страница
styles.css               стили
app.js                   вся логика (поиск, сортировки, быстрый список, цена за кг)
config.js                адрес Worker (apiBase)
manifest.webmanifest     PWA-манифест
icon-192.png, icon-512.png
worker/src/index.js      Cloudflare Worker (прокси /webgate/*)
worker/wrangler.toml     конфиг Worker
local-server.mjs         локальный сервер для разработки (статика + прокси)
```

## Локальный запуск

```powershell
node local-server.mjs
# открыть http://localhost:8787
```

В `config.js` при локальном запуске `apiBase: ''` — запросы идут на тот же
`localhost:8787`, который проксирует `/webgate/*` на `magnit.ru`.

## Деплой

1. **Cloudflare Worker**

   ```powershell
   cd worker
   npx wrangler login
   npx wrangler deploy
   ```

   Wrangler выведет адрес вида `https://magnit-proxy.<subdomain>.workers.dev`.

2. **config.js** — прописать этот адрес:

   ```js
   window.MAGNIT_CONFIG = { apiBase: 'https://magnit-proxy.<subdomain>.workers.dev' };
   ```

3. **GitHub Pages** — залить репозиторий на GitHub и включить Pages:
   Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)`.
   Сайт будет доступен по адресу `https://<username>.github.io/<repo>/`.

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
