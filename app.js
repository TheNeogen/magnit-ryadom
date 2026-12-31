/* Магнит Рядом — веб-версия (GitHub Pages + Cloudflare Worker).
   Логика повторяет нативное Android-приложение: поиск по ближайшим магазинам Магнита,
   подсказки, картинки, сортировки, быстрый список с проверкой цен, цена за кг. */
(function () {
  'use strict';

  // ---------------------------------------------------------------- константы

  var CONFIG = window.MAGNIT_CONFIG || {};
  var API_BASE = String(CONFIG.apiBase || '').replace(/\/+$/, '');
  var DEFAULT_LAT = 55.2582;
  var DEFAULT_LON = 61.4033;
  var MAX_STORES = 8;
  var WATCH_KEY = 'magnit_watch';
  var PREFS_KEY = 'magnit_app';

  var $ = function (id) { return document.getElementById(id); };
  var ui = {};

  function elem(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function uuid() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (e) {}
    var s = '';
    for (var i = 0; i < 32; i++) {
      if (i === 8 || i === 12 || i === 16 || i === 20) s += '-';
      s += Math.floor(Math.random() * 16).toString(16);
    }
    return s;
  }

  // ---------------------------------------------------------------- настройки (localStorage)

  function loadPrefs() {
    var p = {
      lat: DEFAULT_LAT,
      lon: DEFAULT_LON,
      radius: 3000,
      sortMode: 0,
      lastQ: '',
      deviceId: ''
    };
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && typeof o === 'object') {
          if (isFinite(Number(o.lat))) p.lat = Number(o.lat);
          if (isFinite(Number(o.lon))) p.lon = Number(o.lon);
          if ([1500, 3000, 5000, 8000].indexOf(Number(o.radius)) !== -1) p.radius = Number(o.radius);
          if (isFinite(Number(o.sortMode))) p.sortMode = Number(o.sortMode);
          if (typeof o.lastQ === 'string') p.lastQ = o.lastQ;
          if (typeof o.deviceId === 'string' && o.deviceId) p.deviceId = o.deviceId;
        }
      }
    } catch (e) {}
    if (!p.deviceId) p.deviceId = uuid();
    return p;
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        lat: state.lat,
        lon: state.lon,
        radius: state.radius,
        sortMode: state.sortMode,
        lastQ: state.lastQuery,
        deviceId: state.deviceId
      }));
    } catch (e) {}
  }

  // ---------------------------------------------------------------- быстрый список (localStorage)

  function watchList() {
    var out = [];
    try {
      var raw = localStorage.getItem(WATCH_KEY);
      if (!raw) return out;
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return out;
      arr.forEach(function (w) {
        if (!w || typeof w !== 'object') return;
        var id = Number(w.id || 0);
        if (!id) return;
        out.push({
          id: id,
          name: String(w.name || ''),
          image: String(w.image || ''),
          targetKop: Math.round(Number(w.targetKop || 0)),
          alerted: !!w.alerted,
          lastKop: Math.round(Number(w.lastKop || 0)),
          lastAddress: String(w.lastAddress || ''),
          updatedAt: Number(w.updatedAt || 0)
        });
      });
    } catch (e) {}
    return out;
  }

  function watchSave(items) {
    try { localStorage.setItem(WATCH_KEY, JSON.stringify(items)); } catch (e) {}
  }

  function watchFind(id) {
    id = Number(id);
    var items = watchList();
    for (var i = 0; i < items.length; i++) if (items[i].id === id) return items[i];
    return null;
  }

  function watchAddOrReplace(item) {
    var items = watchList();
    var found = false;
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === Number(item.id)) { items[i] = item; found = true; break; }
    }
    if (!found) items.push(item);
    watchSave(items);
  }

  function watchRemove(id) {
    id = Number(id);
    var items = watchList().filter(function (w) { return w.id !== id; });
    watchSave(items);
  }

  function watchUpdateTarget(id, kop) {
    id = Number(id);
    var items = watchList();
    for (var i = 0; i < items.length; i++) {
      if (items[i].id !== id) continue;
      items[i].targetKop = kop;
      items[i].alerted = items[i].lastKop > 0 && items[i].lastKop <= kop;
      watchSave(items);
      return;
    }
  }

  // ---------------------------------------------------------------- состояние

  var prefs = loadPrefs();
  var state = {
    lat: prefs.lat,
    lon: prefs.lon,
    radius: prefs.radius,
    sortMode: prefs.sortMode,
    lastQuery: prefs.lastQ || '',
    deviceId: prefs.deviceId,
    rawProducts: [],
    sorted: [],
    busy: false,
    watchChecking: false,
    watchStatusText: '',
    currentView: 'main',
    pendingBanner: [],
    suggestTimer: null,
    suggestSeq: 0,
    toastTimer: null
  };

  var collator;
  try { collator = new Intl.Collator('ru'); } catch (e) { collator = { compare: function (a, b) { return String(a).localeCompare(String(b)); } }; }

  // ---------------------------------------------------------------- утилиты форматирования

  function money(kop) {
    return (kop / 100).toFixed(2).replace('.', ',') + ' ₽';
  }

  function formatKopInput(kop) {
    return (kop / 100).toFixed(2).replace('.', ',');
  }

  function distanceText(m) {
    if (!isFinite(m)) return '';
    if (m < 1000) return Math.round(m) + ' м';
    return (m / 1000).toFixed(1).replace('.', ',') + ' км';
  }

  function haversine(lat1, lon1, lat2, lon2) {
    if (lat2 === null || lat2 === undefined || lon2 === null || lon2 === undefined ||
        !isFinite(lat2) || !isFinite(lon2)) return Infinity;
    var r = 6371000;
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLon = (lon2 - lon1) * Math.PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * r * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function cleanAddress(raw) {
    if (!raw) return '';
    var a = String(raw).replace(', д ', ', ').replace(', дом ', ', ').replace(', д. ', ', ');
    var parts = a.split(',');
    var keep = [];
    parts.forEach(function (part) {
      var t = part.trim();
      if (!t) return;
      var low = t.toLowerCase();
      var isCityOnly = /^г\.?\s+\S+/.test(low) && low.indexOf('ул') === -1 && low.indexOf('пр') === -1;
      if (low.indexOf('обл') !== -1 || low.indexOf('край') !== -1 || isCityOnly) return;
      if (low === 'россия') return;
      keep.push(t);
    });
    if (!keep.length) return a;
    return keep.join(', ');
  }

  function mapsUrl(lat, lon) {
    return 'https://yandex.ru/maps/?pt=' + lon + ',' + lat + '&z=17&l=map';
  }

  function perKgKop(o) {
    if (!o || !o.weighted) return 0;
    if (o.unitPriceKop > 0) return o.unitPriceKop;
    if (o.priceKop > 0 && o.shelfWeightG > 0) return Math.round(o.priceKop * 1000 / o.shelfWeightG);
    return 0;
  }

  function weightLabel(grams, fallbackLabel) {
    if (grams >= 1000) {
      var kg = grams / 1000;
      if (Math.abs(kg - Math.round(kg)) < 0.005) return kg.toFixed(0) + ' кг';
      var s = kg.toFixed(2);
      if (s.charAt(s.length - 1) === '0') s = s.slice(0, -1);
      return s.replace('.', ',') + ' кг';
    }
    if (grams > 0) return grams + ' г';
    if (fallbackLabel && String(fallbackLabel).trim()) return String(fallbackLabel).trim();
    return '';
  }

  function productPriceText(p) {
    if (p.minPriceKop <= 0) return 'цена уточняется';
    var base = p.maxPriceKop > p.minPriceKop
      ? 'от ' + money(p.minPriceKop) + ' до ' + money(p.maxPriceKop)
      : money(p.minPriceKop);
    if (p.weighted) {
      var wl = weightLabel(p.shelfWeightG, p.shelfLabel);
      if (wl) base += ' / ' + wl;
    }
    return base;
  }

  // ---------------------------------------------------------------- API к Worker

  function apiFetch(path, opts) {
    opts = opts || {};
    // Без лишних заголовков GET-запросы становятся «простыми» и не требуют CORS-preflight.
    var headers = {};
    var init = { method: opts.method || 'GET', headers: headers, cache: 'no-store' };
    if (opts.body !== undefined && opts.body !== null) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    // Ограничение времени: если прокси/сеть тормозит, запрос не должен «висеть» вечно.
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = null;
    if (ctrl) {
      init.signal = ctrl.signal;
      timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, opts.timeoutMs || 12000);
    }
    function done() { if (timer) { clearTimeout(timer); timer = null; } }
    return fetch(API_BASE + path, init).then(function (r) {
      if (!r.ok) {
        return r.text().then(function (t) {
          done();
          throw new Error('HTTP ' + r.status + (t ? ' ' + t.slice(0, 120) : ''));
        });
      }
      return r.json().then(function (data) { done(); return data; }, function (e) { done(); throw e; });
    }, function (err) {
      done();
      throw err;
    });
  }

  // ---------------------------------------------------------------- подсказки

  function fetchSuggestions(term) {
    return apiFetch('/webgate/v3/suggestions?term=' + encodeURIComponent(term)).then(function (data) {
      var out = [];
      var blocks = (data && data.blocks) || [];
      blocks.forEach(function (block) {
        var items = (block && block.textSuggestions) || [];
        items.forEach(function (it) {
          if (!it) return;
          var value = String(it.value || it.title || '').trim();
          if (value && out.indexOf(value) === -1) out.push(value);
        });
      });
      return out;
    });
  }

  function scheduleSuggest(text) {
    var q = String(text || '').trim();
    clearTimeout(state.suggestTimer);
    if (q.length < 2) { hideSuggest(); return; }
    var seq = ++state.suggestSeq;
    state.suggestTimer = setTimeout(function () { fetchSuggest(q, seq); }, 250);
  }

  function fetchSuggest(q, seq) {
    fetchSuggestions(q).catch(function () { return []; }).then(function (items) {
      if (seq !== state.suggestSeq) return;
      if (q !== ui.searchInput.value.trim()) return;
      showSuggest(items);
    });
  }

  function showSuggest(items) {
    var box = ui.suggestBox;
    box.innerHTML = '';
    var n = 0;
    (items || []).forEach(function (s) {
      if (n >= 6) return;
      if (!s || !String(s).trim()) return;
      var row = elem('div', 'suggest-item', s);
      row.setAttribute('role', 'option');
      row.addEventListener('click', function () {
        ui.searchInput.value = s;
        hideSuggest();
        doSearch();
      });
      box.appendChild(row);
      n++;
    });
    if (n > 0) box.classList.remove('hidden'); else box.classList.add('hidden');
  }

  function hideSuggest() {
    ui.suggestBox.classList.add('hidden');
    ui.suggestBox.innerHTML = '';
  }

  // ---------------------------------------------------------------- магазины и поиск (как Api.java)

  function addShops(map, lat, lon) {
    return apiFetch('/webgate/shops/v1/shop_by_point?x=' + lat + '&y=' + lon).then(function (data) {
      var shops = (data && data.shops) || [];
      shops.forEach(function (s) {
        if (!s) return;
        var code = String(s.xml_id || s.id || '');
        if (!code || map.has(code)) return;
        var addr = s.formatted_address || s.name || '';
        var co = s.coordinates || {};
        var la = Number(co.x);
        var lo = Number(co.y);
        map.set(code, {
          code: code,
          address: cleanAddress(addr),
          type: Number(s.store_type || 0),
          lat: isFinite(la) ? la : NaN,
          lon: isFinite(lo) ? lo : NaN,
          dist: Infinity
        });
      });
    }).catch(function () {});
  }

  var storesCache = { key: '', ts: 0, list: null };

  function storesNear(lat, lon, radiusM) {
    var key = lat.toFixed(4) + ',' + lon.toFixed(4) + ',' + radiusM;
    var now = Date.now();
    if (storesCache.key === key && storesCache.list && now - storesCache.ts < 10 * 60 * 1000) {
      return Promise.resolve(storesCache.list);
    }
    var map = new Map();
    var tasks = [addShops(map, lat, lon)];
    var ringM = Math.max(1200, Math.min(radiusM * 0.6, 2400));
    for (var i = 0; i < 8; i++) {
      var ang = i * 45 * Math.PI / 180;
      var dlat = ringM * Math.cos(ang) / 111000;
      var dlon = ringM * Math.sin(ang) / (111000 * Math.cos(lat * Math.PI / 180));
      tasks.push(addShops(map, lat + dlat, lon + dlon));
    }
    return Promise.all(tasks).then(function () {
      var list = Array.from(map.values());
      list.forEach(function (s) { s.dist = haversine(lat, lon, s.lat, s.lon); });
      list.sort(function (a, b) { return a.dist - b.dist; });
      if (list.length) {
        storesCache = { key: key, ts: Date.now(), list: list };
      }
      return list;
    });
  }

  function searchStore(storeCode, term) {
    var body = {
      storeCode: storeCode,
      storeType: '1',
      catalogType: '1',
      categories: [],
      term: term,
      pagination: { limit: 40, offset: 0 },
      includeAdultGoods: true,
      sort: { order: 'asc', type: 'price' }
    };
    return apiFetch('/webgate/v2/goods/search', { method: 'POST', body: body }).then(function (data) {
      return (data && data.items) || [];
    });
  }

  function itemPriceAt(storeCode, itemId) {
    return apiFetch('/webgate/v2/goods/' + itemId + '/stores/' + encodeURIComponent(storeCode) +
      '?storetype=1&catalogtype=1').then(function (o) {
      if (!o || o.isMissing) return 0;
      var price = Number(o.price || 0);
      return price > 0 ? price : 0;
    });
  }

  function firstImageUrl(item) {
    var gallery = item && item.gallery;
    if (!Array.isArray(gallery)) return '';
    for (var i = 0; i < gallery.length; i++) {
      var g = gallery[i];
      if (!g) continue;
      var url = g.url || g.src || '';
      if (!url) continue;
      var type = String(g.type || 'IMAGE').toUpperCase();
      if (!type || type === 'IMAGE') return url;
    }
    return '';
  }

  function pickStores(all, radiusM, maxStores) {
    var out = [];
    for (var i = 0; i < all.length; i++) {
      if (out.length >= maxStores) break;
      var s = all[i];
      if (s.dist > radiusM) continue;
      if (s.type === 3) continue;
      if (String(s.address || '').toLowerCase().indexOf('косметик') !== -1) continue;
      out.push(s);
    }
    return out;
  }

  function searchNearby(term, lat, lon, radiusM, maxStores) {
    return storesNear(lat, lon, radiusM).then(function (all) {
      var stores = pickStores(all, radiusM, maxStores);
      var byId = new Map();
      var checked = 0;
      var errors = 0;

      function processItems(s, items) {
        items.forEach(function (it) {
          if (!it) return;
          var id = Number(it.id || 0);
          if (!id) return;
          var p = byId.get(id);
          var promo = it.promotion || null;
          var isPromo = !!(promo && promo.isPromotion);
          var disc = 0;
          if (isPromo) {
            disc = Number(promo.discountPercent || 0);
            var oldP = Number(promo.oldPrice || 0);
            var curP = Number(it.price || 0);
            if (disc <= 0 && oldP > curP && curP > 0) disc = Math.round((oldP - curP) * 100 / oldP);
          }
          var w = it.weighted || null;
          var isW = !!(w && w.isWeighted);
          var shelfWeightG = w ? Number(w.shelfWeight || 0) : 0;
          var unitPriceKop = w ? Number(w.unitPrice || 0) : 0;
          var shelfLabel = w ? String(w.shelfLabel || '') : '';
          var unitLabel = w ? String(w.unitLabel || '') : '';

          if (!p) {
            p = {
              id: id,
              name: String(it.name || '').trim(),
              imageUrl: firstImageUrl(it),
              promo: '',
              discountPercent: 0,
              offers: [],
              best: null,
              minPriceKop: 0,
              maxPriceKop: 0,
              weighted: isW,
              shelfWeightG: shelfWeightG,
              shelfLabel: shelfLabel,
              unitLabel: unitLabel,
              unitPriceKop: unitPriceKop,
              minUnitPriceKop: 0,
              maxUnitPriceKop: 0
            };
            byId.set(id, p);
          }
          if (isPromo) {
            if (disc > p.discountPercent) {
              p.discountPercent = disc;
              p.promo = disc > 0 ? ('−' + disc + '%') : 'акция';
            } else if (!p.promo) {
              p.promo = 'акция';
            }
          }

          var offer = {
            storeCode: s.code,
            address: s.address,
            lat: s.lat,
            lon: s.lon,
            dist: s.dist,
            priceKop: Number(it.price || 0),
            oldPriceKop: 0,
            badge: '',
            cardPrice: false,
            weighted: isW,
            shelfWeightG: shelfWeightG,
            unitPriceKop: unitPriceKop,
            shelfLabel: shelfLabel,
            unitLabel: unitLabel
          };
          var pr = it.promotion;
          if (pr && pr.isPromotion) offer.oldPriceKop = Number(pr.oldPrice || 0);
          if (Array.isArray(it.badges)) {
            var parts = [];
            it.badges.forEach(function (b) {
              var t = String((b && b.text) || '');
              if (t.toLowerCase().indexOf('карт') !== -1) offer.cardPrice = true;
              parts.push(t);
            });
            offer.badge = parts.join(' · ');
          }
          p.offers.push(offer);
        });
      }

      // Опрашиваем магазины параллельно (раньше было последовательно + пауза 200 мс,
      // из-за чего поиск через прокси занимал 10-15 секунд).
      var tasks = stores.map(function (s) {
        return searchStore(s.code, term).then(function (items) {
          processItems(s, items);
          checked++;
        }).catch(function () {
          errors++;
        });
      });

      return Promise.all(tasks).then(function () {
        var products = [];
        byId.forEach(function (p) {
          if (!p.offers.length) return;
          p.offers.sort(function (a, b) {
            var c = a.priceKop - b.priceKop;
            return c !== 0 ? c : (a.dist - b.dist);
          });
          p.best = p.offers[0];
          p.minPriceKop = Infinity;
          p.maxPriceKop = 0;
          p.minUnitPriceKop = Infinity;
          p.maxUnitPriceKop = 0;
          p.offers.forEach(function (o) {
            if (o.priceKop < p.minPriceKop) p.minPriceKop = o.priceKop;
            if (o.priceKop > p.maxPriceKop) p.maxPriceKop = o.priceKop;
            if (o.weighted) {
              p.weighted = true;
              if (p.shelfWeightG <= 0 && o.shelfWeightG > 0) {
                p.shelfWeightG = o.shelfWeightG;
                p.shelfLabel = o.shelfLabel;
                p.unitLabel = o.unitLabel;
                p.unitPriceKop = o.unitPriceKop;
              }
              var pk = perKgKop(o);
              if (pk > 0) {
                if (pk < p.minUnitPriceKop) p.minUnitPriceKop = pk;
                if (pk > p.maxUnitPriceKop) p.maxUnitPriceKop = pk;
              }
            }
          });
          if (p.minPriceKop === Infinity) p.minPriceKop = 0;
          if (p.minUnitPriceKop === Infinity) p.minUnitPriceKop = 0;
          if (p.unitPriceKop <= 0) p.unitPriceKop = perKgKop(p.best);
          products.push(p);
        });
        return { products: products, checkedStores: checked, errors: errors };
      });
    });
  }

  // ---------------------------------------------------------------- сортировка

  function byName(a, b) {
    var c = collator.compare(a.name || '', b.name || '');
    return c !== 0 ? c : (a.minPriceKop - b.minPriceKop);
  }

  function nearest(p) {
    var d = Infinity;
    if (p.best && p.best.dist > 0) d = p.best.dist;
    p.offers.forEach(function (o) { if (o.dist > 0 && o.dist < d) d = o.dist; });
    return d;
  }

  function sortProducts(list, mode) {
    var sorted = list.slice();
    sorted.sort(function (a, b) {
      switch (mode) {
        case 1: { // сначала дешёвые
          var pa = a.minPriceKop > 0 ? a.minPriceKop : Infinity;
          var pb = b.minPriceKop > 0 ? b.minPriceKop : Infinity;
          if (pa !== pb) return pa - pb;
          return byName(a, b);
        }
        case 2: { // сначала дорогие
          if (a.minPriceKop !== b.minPriceKop) return b.minPriceKop - a.minPriceKop;
          return byName(a, b);
        }
        case 3: return byName(a, b); // название
        case 4: { // скидка
          if (a.discountPercent !== b.discountPercent) return b.discountPercent - a.discountPercent;
          return byName(a, b);
        }
        case 5: { // разброс цены
          var sa = a.maxPriceKop > a.minPriceKop ? a.maxPriceKop - a.minPriceKop : 0;
          var sb = b.maxPriceKop > b.minPriceKop ? b.maxPriceKop - b.minPriceKop : 0;
          if (sa !== sb) return sb - sa;
          return byName(a, b);
        }
        case 6: { // ближе всего
          var na = nearest(a), nb = nearest(b);
          if (na < nb) return -1;
          if (na > nb) return 1;
          return byName(a, b);
        }
        default: { // по умолчанию: с ценой, затем дешевле, затем по названию
          var ha = a.minPriceKop > 0 ? 0 : 1;
          var hb = b.minPriceKop > 0 ? 0 : 1;
          if (ha !== hb) return ha - hb;
          if (a.minPriceKop !== b.minPriceKop) return a.minPriceKop - b.minPriceKop;
          return byName(a, b);
        }
      }
    });
    return sorted;
  }

  function applySortAndRender() {
    state.sorted = sortProducts(state.rawProducts, state.sortMode);
    renderResults();
  }

  // ---------------------------------------------------------------- отрисовка результатов

  function renderResults() {
    var box = ui.results;
    box.innerHTML = '';
    var frag = document.createDocumentFragment();

    state.sorted.forEach(function (p) {
      var card = elem('div', 'product-card');

      var img = document.createElement('img');
      img.className = 'product-img';
      img.alt = '';
      img.loading = 'lazy';
      if (p.imageUrl) {
        img.src = p.imageUrl;
        img.addEventListener('error', function () { img.classList.add('empty'); });
      } else {
        img.classList.add('empty');
      }
      card.appendChild(img);

      var info = elem('div', 'product-info');

      var nameRow = elem('div', 'name-row');
      var nameCol = elem('div', 'name-col');
      nameCol.appendChild(elem('div', 'chain-lbl', 'Магнит'));
      nameCol.appendChild(elem('div', 'product-name', p.name));
      nameRow.appendChild(nameCol);
      if (p.promo) nameRow.appendChild(elem('span', 'promo-badge', p.promo));
      info.appendChild(nameRow);

      var priceRow = elem('div', 'price-row');
      priceRow.appendChild(elem('div', 'price-main', productPriceText(p)));

      var inList = !!watchFind(p.id);
      var wbtn = elem('button', 'watch-toggle' + (inList ? ' in-list' : ''), inList ? '✓ В списке' : '＋ В список');
      wbtn.type = 'button';
      wbtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        openPriceDialog('Желаемая цена: «' + p.name + '»',
          inList ? watchFind(p.id).targetKop : p.minPriceKop,
          function (kop) {
            var existing = watchFind(p.id);
            var isNew = !existing;
            var w;
            if (isNew) {
              w = {
                id: p.id,
                name: p.name,
                image: p.imageUrl || '',
                targetKop: kop,
                alerted: false,
                lastKop: p.minPriceKop,
                lastAddress: p.best ? p.best.address : '',
                updatedAt: Date.now()
              };
            } else {
              w = existing;
              w.targetKop = kop;
              w.alerted = w.lastKop > 0 && w.lastKop <= kop;
            }
            watchAddOrReplace(w);
            updateWatchCount();
            renderResults();
            if (state.currentView === 'watch') renderWatchList();
            showToast(isNew ? 'Добавлено в список' : 'Желаемая цена обновлена');
          });
      });
      priceRow.appendChild(wbtn);
      info.appendChild(priceRow);

      if (p.weighted) {
        var minU = p.minUnitPriceKop > 0 ? p.minUnitPriceKop : perKgKop(p.best);
        var maxU = p.maxUnitPriceKop > 0 ? p.maxUnitPriceKop : minU;
        if (minU > 0) {
          var perKgText;
          if (maxU > minU) {
            perKgText = 'Цена за кг: от ' + money(minU).replace(' ₽', '') + ' до ' + money(maxU) + '/кг';
          } else {
            perKgText = 'Цена за кг: ' + money(minU) + '/кг';
          }
          info.appendChild(elem('div', 'per-kg', perKgText));
        }
      }

      p.offers.forEach(function (o) {
        var a = document.createElement('a');
        a.className = 'offer-row';
        a.target = '_blank';
        a.rel = 'noopener';
        if (o.lat || o.lon) a.href = mapsUrl(o.lat, o.lon); else a.href = '#';

        var priceStr;
        if (o.priceKop > 0) {
          priceStr = money(o.priceKop);
          if (o.weighted) {
            var wl = weightLabel(o.shelfWeightG, o.shelfLabel);
            if (wl) priceStr += ' / ' + wl;
          }
          if (o.oldPriceKop > o.priceKop) priceStr += '  (было ' + money(o.oldPriceKop) + ')';
        } else {
          priceStr = 'Цена в магазине';
        }
        a.appendChild(elem('span', 'offer-price-line', priceStr));

        var addr = o.address || 'Магнит';
        if (o.dist > 0 && isFinite(o.dist)) addr += ' · ' + distanceText(o.dist);
        if (o.cardPrice) addr += ' · по карте';
        else if (o.badge) addr += ' · ' + o.badge;
        a.appendChild(elem('span', 'offer-addr-line', addr));
        info.appendChild(a);
      });

      card.appendChild(info);
      frag.appendChild(card);
    });

    box.appendChild(frag);
  }

  // ---------------------------------------------------------------- поиск (UI)

  function setBusy(b) {
    state.busy = b;
    ui.searchBtn.disabled = b;
    ui.searchBtn.textContent = b ? '…' : 'Найти';
  }

  function setStatus(text) {
    ui.status.textContent = text;
  }

  function doSearch() {
    var q = ui.searchInput.value.trim();
    if (!q) {
      setStatus('Введите название товара, например «сыр» или «молоко 3,2%».');
      return;
    }
    if (state.busy) return;
    setBusy(true);
    hideSuggest();
    state.suggestSeq++;
    clearTimeout(state.suggestTimer);
    state.lastQuery = q;
    savePrefs();

    var radius = state.radius;
    var qLat = state.lat;
    var qLon = state.lon;

    state.rawProducts = [];
    state.sorted = [];
    renderResults();
    setStatus('Ищу «' + q + '» в Магните…');

    searchNearby(q, qLat, qLon, radius, MAX_STORES).then(function (res) {
      setBusy(false);
      showResult(q, res.products, res.checkedStores, res.errors);
    }).catch(function () {
      setBusy(false);
      showResult(q, [], 0, 1);
    });
  }

  function showResult(q, products, checkedStores, errors) {
    state.rawProducts = products || [];
    applySortAndRender();
    if (!state.rawProducts.length) {
      setStatus(checkedStores > 0
        ? 'По запросу «' + q + '» ничего не найдено. Попробуйте короче.'
        : 'Не удалось получить данные. Проверьте интернет/геолокацию.');
      return;
    }
    var s = 'Найдено: ' + state.rawProducts.length + ' · проверено магазинов: ' + checkedStores;
    if (errors > 0) s += ' · ошибок: ' + errors;
    setStatus(s);
  }

  // ---------------------------------------------------------------- геолокация

  function locateNow() {
    if (!navigator.geolocation) {
      setStatus('Геолокация недоступна в этом браузере.');
      return;
    }
    ui.geoBtn.disabled = true;
    setStatus('Определяю местоположение…');
    navigator.geolocation.getCurrentPosition(function (pos) {
      ui.geoBtn.disabled = false;
      state.lat = pos.coords.latitude;
      state.lon = pos.coords.longitude;
      savePrefs();
      setStatus('Моё местоположение: ' + state.lat.toFixed(4) + ', ' + state.lon.toFixed(4));
      if (state.lastQuery && !state.busy) doSearch();
    }, function () {
      ui.geoBtn.disabled = false;
      setStatus('Не удалось получить координаты. Разрешите геолокацию в браузере и попробуйте снова.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }

  // ---------------------------------------------------------------- плашка уведомления

  function hideBanner() {
    ui.banner.classList.add('hidden');
    ui.banner.innerHTML = '';
  }

  function showBanner(items) {
    if (!items || !items.length) return;
    var b = ui.banner;
    b.innerHTML = '';

    var close = elem('button', 'banner-close', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Закрыть');
    close.addEventListener('click', function (ev) {
      ev.stopPropagation();
      hideBanner();
    });
    b.appendChild(close);

    b.appendChild(elem('div', 'banner-title', '🔔 Цена достигнута'));
    items.slice(0, 3).forEach(function (w) {
      var text = w.name + ' — ' + money(w.lastKop);
      if (w.lastAddress) text += ' · ' + w.lastAddress;
      b.appendChild(elem('div', 'banner-item', text));
    });
    b.onclick = function () {
      hideBanner();
      if (state.currentView !== 'watch') location.hash = 'watch';
    };
    b.classList.remove('hidden');
  }

  function drainPendingToBanner() {
    if (state.pendingBanner.length) {
      var items = state.pendingBanner.slice();
      state.pendingBanner = [];
      showBanner(items);
    }
  }

  // ---------------------------------------------------------------- быстрый список (UI)

  function updateWatchCount() {
    var n = watchList().length;
    ui.watchBtn.textContent = state.currentView === 'watch' ? '← На главную' : ('Список (' + n + ')');
  }

  function renderWatchList() {
    var items = watchList();
    ui.watchList.innerHTML = '';
    var empty = items.length === 0;
    ui.watchEmpty.classList.toggle('hidden', !empty);
    ui.watchList.classList.toggle('hidden', empty);
    ui.watchRefreshBtn.disabled = empty || state.watchChecking;
    ui.watchStatus.textContent = empty ? '' : (state.watchStatusText || '');

    var frag = document.createDocumentFragment();
    items.forEach(function (w) {
      var card = elem('div', 'watch-card');

      var img = document.createElement('img');
      img.className = 'watch-img';
      img.alt = '';
      img.loading = 'lazy';
      if (w.image) {
        img.src = w.image;
        img.addEventListener('error', function () { img.style.visibility = 'hidden'; });
      } else {
        img.style.visibility = 'hidden';
      }
      card.appendChild(img);

      var col = elem('div', 'watch-col');
      col.appendChild(elem('div', 'chain-lbl', 'Магнит'));
      col.appendChild(elem('div', 'watch-name', w.name));

      var price;
      if (w.lastKop > 0) {
        var ps = 'Сейчас: от ' + money(w.lastKop);
        if (w.lastAddress) ps += ' · ' + w.lastAddress;
        price = elem('div', 'watch-price', ps);
      } else {
        price = elem('div', 'watch-price muted', w.updatedAt > 0
          ? 'Сейчас: не найден в ближайших магазинах'
          : 'Сейчас: ещё не проверялось');
      }
      col.appendChild(price);

      var hit = w.lastKop > 0 && w.lastKop <= w.targetKop;
      var target;
      if (hit) {
        target = elem('div', 'watch-target hit', '✓ Цель достигнута: ' + money(w.lastKop) + ' ≤ ' + money(w.targetKop));
      } else {
        var ts = 'Цель: ≤ ' + money(w.targetKop);
        if (w.lastKop > 0) ts += ' · выше на ' + money(w.lastKop - w.targetKop);
        target = elem('div', 'watch-target', ts);
      }
      col.appendChild(target);

      var actions = elem('div', 'watch-actions');
      var edit = elem('button', 'link-btn', 'Изменить цену');
      edit.type = 'button';
      edit.addEventListener('click', function () {
        openPriceDialog('Желаемая цена: «' + w.name + '»', w.targetKop, function (kop) {
          watchUpdateTarget(w.id, kop);
          renderWatchList();
          showToast('Желаемая цена обновлена');
        });
      });
      actions.appendChild(edit);

      var del = elem('button', 'link-btn danger', 'Удалить');
      del.type = 'button';
      del.addEventListener('click', function () {
        openConfirm('Удалить из списка?', w.name, function () {
          watchRemove(w.id);
          renderWatchList();
          updateWatchCount();
        });
      });
      actions.appendChild(del);
      col.appendChild(actions);

      card.appendChild(col);
      frag.appendChild(card);
    });
    ui.watchList.appendChild(frag);
  }

  function checkWatchPrices(viaPending, fromWatchView) {
    if (state.watchChecking) return Promise.resolve([]);
    var items = watchList();
    if (!items.length) {
      if (fromWatchView) renderWatchList();
      return Promise.resolve([]);
    }
    state.watchChecking = true;
    if (fromWatchView) {
      state.watchStatusText = 'Проверяю цены в ближайших магазинах…';
      renderWatchList();
    }

    var triggered = [];
    var lat = state.lat, lon = state.lon, radiusM = state.radius;

    return storesNear(lat, lon, radiusM).then(function (all) {
      var stores = pickStores(all, radiusM, MAX_STORES);
      var chain = Promise.resolve();
      items.forEach(function (w) {
        chain = chain.then(function () {
          var minKop = 0;
          var minAddr = '';
          return Promise.all(stores.map(function (s) {
            return itemPriceAt(s.code, w.id).then(function (price) {
              if (price > 0 && (minKop === 0 || price < minKop)) {
                minKop = price;
                minAddr = s.address;
              }
            }).catch(function () {});
          })).then(function () {
            var now = Date.now();
            w.updatedAt = now;
            w.lastKop = minKop;
            w.lastAddress = minKop > 0 ? minAddr : '';
            if (minKop > 0) {
              if (minKop <= w.targetKop) {
                if (!w.alerted) {
                  w.alerted = true;
                  triggered.push({
                    id: w.id, name: w.name, image: w.image, targetKop: w.targetKop,
                    alerted: w.alerted, lastKop: w.lastKop, lastAddress: w.lastAddress,
                    updatedAt: w.updatedAt
                  });
                }
              } else {
                w.alerted = false;
              }
            }
          });
        });
      });
      return chain.then(function () {
        watchSave(items);
        state.watchChecking = false;
        if (fromWatchView) {
          var d = new Date();
          var hh = String(d.getHours()); if (hh.length < 2) hh = '0' + hh;
          var mm = String(d.getMinutes()); if (mm.length < 2) mm = '0' + mm;
          var s = 'Цены обновлены в ' + hh + ':' + mm;
          if (triggered.length) {
            s += ' · цель достигнута: ' + triggered.length +
              ' — уведомление появится на главном экране';
          }
          state.watchStatusText = s;
          renderWatchList();
        }
        if (viaPending && triggered.length) {
          if (state.currentView === 'main') {
            showBanner(triggered);
          } else {
            state.pendingBanner = state.pendingBanner.concat(triggered);
          }
        }
        return triggered;
      });
    }).catch(function () {
      state.watchChecking = false;
      if (fromWatchView) {
        state.watchStatusText = 'Не удалось проверить цены. Проверьте интернет и попробуйте ещё раз.';
        renderWatchList();
      }
      return [];
    });
  }

  // ---------------------------------------------------------------- модальные окна

  var priceCb = null;

  function openPriceDialog(title, initialKop, cb) {
    priceCb = cb;
    ui.priceTitle.textContent = title;
    ui.priceInput.value = initialKop > 0 ? formatKopInput(initialKop) : '';
    ui.priceError.classList.add('hidden');
    ui.priceError.textContent = '';
    ui.priceOverlay.classList.remove('hidden');
    setTimeout(function () {
      ui.priceInput.focus();
      try { ui.priceInput.select(); } catch (e) {}
    }, 30);
  }

  function closePriceDialog() {
    priceCb = null;
    ui.priceOverlay.classList.add('hidden');
  }

  function submitPriceDialog() {
    var raw = ui.priceInput.value.trim()
      .replace(',', '.').replace(/\s+/g, '').replace(/₽/g, '');
    var val = parseFloat(raw);
    if (!raw || !isFinite(val) || val <= 0 || val > 1000000) {
      ui.priceError.textContent = 'Введите цену, например 149,99';
      ui.priceError.classList.remove('hidden');
      ui.priceInput.focus();
      return;
    }
    var kop = Math.round(val * 100);
    var cb = priceCb;
    closePriceDialog();
    if (cb) cb(kop);
  }

  var confirmCb = null;

  function openConfirm(title, text, cb) {
    confirmCb = cb;
    ui.confirmTitle.textContent = title;
    ui.confirmText.textContent = text;
    ui.confirmOverlay.classList.remove('hidden');
  }

  function closeConfirm() {
    confirmCb = null;
    ui.confirmOverlay.classList.add('hidden');
  }

  function showToast(text) {
    clearTimeout(state.toastTimer);
    ui.toast.textContent = text;
    ui.toast.classList.remove('hidden');
    state.toastTimer = setTimeout(function () {
      ui.toast.classList.add('hidden');
    }, 2400);
  }

  // ---------------------------------------------------------------- маршрутизация видов

  function applyView() {
    var isWatch = state.currentView === 'watch';
    ui.mainView.classList.toggle('hidden', isWatch);
    ui.watchView.classList.toggle('hidden', !isWatch);
    if (isWatch) {
      hideBanner();
      renderWatchList();
    } else {
      drainPendingToBanner();
    }
    updateWatchCount();
  }

  function routeFromHash() {
    var isWatch = location.hash === '#watch';
    var changed = (state.currentView === 'watch') !== isWatch;
    state.currentView = isWatch ? 'watch' : 'main';
    applyView();
    if (changed) window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------- инициализация

  function init() {
    ui = {
      watchBtn: $('watchBtn'),
      banner: $('banner'),
      mainView: $('mainView'),
      watchView: $('watchView'),
      searchInput: $('searchInput'),
      suggestBox: $('suggestBox'),
      searchBtn: $('searchBtn'),
      geoBtn: $('geoBtn'),
      radiusSelect: $('radiusSelect'),
      sortSelect: $('sortSelect'),
      status: $('status'),
      results: $('results'),
      watchBackBtn: $('watchBackBtn'),
      watchRefreshBtn: $('watchRefreshBtn'),
      watchStatus: $('watchStatus'),
      watchEmpty: $('watchEmpty'),
      watchList: $('watchList'),
      priceOverlay: $('priceOverlay'),
      priceTitle: $('priceTitle'),
      priceInput: $('priceInput'),
      priceError: $('priceError'),
      priceCancel: $('priceCancel'),
      priceSave: $('priceSave'),
      confirmOverlay: $('confirmOverlay'),
      confirmTitle: $('confirmTitle'),
      confirmText: $('confirmText'),
      confirmCancel: $('confirmCancel'),
      confirmOk: $('confirmOk'),
      toast: $('toast')
    };

    // восстановление настроек
    ui.searchInput.value = state.lastQuery || '';
    ui.radiusSelect.value = String([1500, 3000, 5000, 8000].indexOf(state.radius) !== -1 ? state.radius : 3000);
    ui.sortSelect.value = String(state.sortMode);
    setStatus('Введите запрос и нажмите «Найти».');

    // обработчики поиска
    ui.searchBtn.addEventListener('click', doSearch);
    ui.searchInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); doSearch(); }
      if (ev.key === 'Escape') hideSuggest();
    });
    ui.searchInput.addEventListener('input', function () { scheduleSuggest(ui.searchInput.value); });
    ui.searchInput.addEventListener('search', function () {
      if (!ui.searchInput.value) { hideSuggest(); clearTimeout(state.suggestTimer); state.suggestSeq++; }
    });
    document.addEventListener('click', function (ev) {
      if (!ui.searchInput.parentNode.contains(ev.target)) hideSuggest();
    });

    ui.geoBtn.addEventListener('click', locateNow);
    ui.radiusSelect.addEventListener('change', function () {
      state.radius = Number(ui.radiusSelect.value) || 3000;
      savePrefs();
    });
    ui.sortSelect.addEventListener('change', function () {
      state.sortMode = Number(ui.sortSelect.value) || 0;
      savePrefs();
      applySortAndRender();
    });

    // быстрый список
    ui.watchBtn.addEventListener('click', function () {
      if (state.currentView === 'watch') {
        if (location.hash === '#watch') location.hash = '';
        else { state.currentView = 'main'; applyView(); }
      } else {
        location.hash = 'watch';
      }
    });
    ui.watchBackBtn.addEventListener('click', function () {
      if (location.hash === '#watch') location.hash = '';
      else { state.currentView = 'main'; applyView(); }
    });
    ui.watchRefreshBtn.addEventListener('click', function () {
      checkWatchPrices(true, true);
    });

    // диалог цены
    ui.priceSave.addEventListener('click', submitPriceDialog);
    ui.priceCancel.addEventListener('click', closePriceDialog);
    ui.priceInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); submitPriceDialog(); }
    });
    ui.priceOverlay.addEventListener('click', function (ev) {
      if (ev.target === ui.priceOverlay) closePriceDialog();
    });

    // подтверждение удаления
    ui.confirmOk.addEventListener('click', function () {
      var cb = confirmCb;
      closeConfirm();
      if (cb) cb();
    });
    ui.confirmCancel.addEventListener('click', closeConfirm);
    ui.confirmOverlay.addEventListener('click', function (ev) {
      if (ev.target === ui.confirmOverlay) closeConfirm();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      if (!ui.priceOverlay.classList.contains('hidden')) closePriceDialog();
      if (!ui.confirmOverlay.classList.contains('hidden')) closeConfirm();
    });

    window.addEventListener('hashchange', routeFromHash);

    state.currentView = 'main';
    routeFromHash();
    state.lastQuery = ui.searchInput.value.trim();
    applyView();

    // фоновая проверка быстрого списка, как onResume в Android-приложении
    if (watchList().length) {
      if (state.currentView === 'watch') checkWatchPrices(true, true);
      else checkWatchPrices(true, false);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
