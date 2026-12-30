// Адрес прокси к API Магнита.
// Основной вариант — Netlify Function (домен *.netlify.app доступен из РФ,
// в отличие от *.workers.dev, который блокируется провайдерами).
// Путь /api/* обслуживает netlify/functions/proxy.mjs.
// Для локальной разработки (node local-server.mjs) можно поставить пустую строку ''.
window.MAGNIT_CONFIG = {
  apiBase: 'https://magnit-ryadom.netlify.app/api',
};
