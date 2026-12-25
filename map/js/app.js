/* Широта — интерактивная карта России. Логика приложения. */
(function () {
  'use strict';

  const DATA = window.RUSSIA_TRAVEL_DATA;
  if (!DATA) {
    console.error('Не загружены данные городов (js/data.js).');
    return;
  }

  const CITIES = DATA.cities;
  const ROAD = DATA.road;
  const RAIL = DATA.rail;
  const AIR = DATA.air;
  const BY_ID = new Map(CITIES.map((c) => [c.id, c]));

  // ---------- Утилиты ----------
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const NBSP = '\u00A0';
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatInt(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  }

  function normalize(str) {
    return String(str == null ? '' : str)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[–—-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  CITIES.forEach((c) => {
    c._nameN = normalize(c.name);
    c._extraN = [c.region].concat(c.aliases || []).map(normalize).filter(Boolean);
  });

  const REDUCED_MOTION = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const IS_MOBILE = () => window.innerWidth <= 980;

  /** Время в формате «X ч Y мин» до суток и «N сут X ч» от суток. */
  function formatDuration(hours) {
    if (hours == null || !isFinite(hours)) return '—';
    const totalMin = Math.max(5, Math.round((hours * 60) / 5) * 5);
    if (totalMin >= 1440) {
      let days = Math.floor(totalMin / 1440);
      let remH = Math.round((totalMin - days * 1440) / 60);
      if (remH >= 24) {
        days += 1;
        remH = 0;
      }
      return remH ? days + ' сут ' + remH + ' ч' : days + ' сут';
    }
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h === 0) return m + ' мин';
    return m ? h + ' ч ' + pad2(m) + ' мин' : h + ' ч';
  }

  // ---------- Геометрия ----------
  const R_EARTH = 6371.0088;
  const toRad = (deg) => (deg * Math.PI) / 180;

  function haversine(a, b) {
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const dLat = lat2 - lat1;
    const dLon = toRad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  /** Точки дуги большого круга (сферическая интерполяция) для условной линии на карте. */
  function greatCirclePoints(a, b, segments) {
    const lat1 = toRad(a.lat);
    const lon1 = toRad(a.lon);
    const lat2 = toRad(b.lat);
    const lon2 = toRad(b.lon);
    const dLat = lat2 - lat1;
    const dLon = lon2 - lon1;
    const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const d = 2 * Math.asin(Math.min(1, Math.sqrt(h)));
    if (d < 1e-6) {
      return [
        [a.lat, a.lon],
        [b.lat, b.lon],
      ];
    }
    const sinD = Math.sin(d);
    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const f = i / segments;
      const A = Math.sin((1 - f) * d) / sinD;
      const B = Math.sin(f * d) / sinD;
      const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
      const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
      const z = A * Math.sin(lat1) + B * Math.sin(lat2);
      const lat = Math.atan2(z, Math.sqrt(x * x + y * y));
      const lon = Math.atan2(y, x);
      pts.push([(lat * 180) / Math.PI, (lon * 180) / Math.PI]);
    }
    return pts;
  }

  // ---------- Модель расчёта ----------
  const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);

  // Железнодорожный граф: города и скрытые узлы (станции/развязки).
  const railAdj = new Map();
  (function buildRailGraph() {
    RAIL.edges.forEach(([a, b, w]) => {
      if (!railAdj.has(a)) railAdj.set(a, []);
      if (!railAdj.has(b)) railAdj.set(b, []);
      railAdj.get(a).push([b, w]);
      railAdj.get(b).push([a, w]);
    });
  })();

  function dijkstra(source, target) {
    if (source === target) return 0;
    const dist = new Map([[source, 0]]);
    const visited = new Set();
    for (;;) {
      let u = null;
      let best = Infinity;
      for (const [id, d] of dist) {
        if (!visited.has(id) && d < best) {
          best = d;
          u = id;
        }
      }
      if (u === null) return null;
      if (u === target) return best;
      visited.add(u);
      const edges = railAdj.get(u) || [];
      for (let i = 0; i < edges.length; i++) {
        const v = edges[i][0];
        const w = edges[i][1];
        if (visited.has(v)) continue;
        const nd = best + w;
        const prev = dist.get(v);
        if (prev === undefined || nd < prev) dist.set(v, nd);
      }
    }
  }

  const RAIL_NORTH = new Set(['murmansk', 'syktyvkar', 'naryan-mar', 'salekhard', 'khanty-mansiysk']);
  const RAIL_OVERRIDES = new Map([
    ['moscow|saint-petersburg', 4.25], // «Сапсан»
    ['moscow|nizhny-novgorod', 3.75], // «Стриж» / «Ласточка»
    ['moscow|simferopol', 22.5],
    ['moscow|sevastopol', 24.0],
  ]);
  const trainCache = new Map();

  /** «автобус 35 км» + «автобус 100 км» → «автобус 35 км и 100 км». */
  function joinTransfers(first, second) {
    if (first === second) return first;
    const a = /^автобус\s+(.+)$/.exec(first);
    const b = /^автобус\s+(.+)$/.exec(second);
    if (a && b) return 'автобус ' + a[1] + ' и ' + b[1];
    return first + ' и ' + second;
  }

  function railEndpoint(city) {
    const hub = RAIL.hubs[city.id];
    if (!hub) return { node: city.id, extra: 0, hub: null, hubCity: city, unavailable: false };
    if (hub.unavailable) return { unavailable: true, note: hub.note || 'У города нет железнодорожного сообщения с материком.' };
    return { node: hub.hub, extra: hub.extraHours || 0, hub: hub, hubCity: city, unavailable: false };
  }

  function computeTrain(a, b) {
    const ea = railEndpoint(a);
    const eb = railEndpoint(b);
    if (ea.unavailable || eb.unavailable) {
      return {
        available: false,
        hours: null,
        meta: ea.unavailable ? ea.note : eb.note,
        notes: [],
      };
    }

    const key = pairKey(a.id, b.id);
    let cached = trainCache.get(key);
    if (cached === undefined) {
      const km = dijkstra(ea.node, eb.node);
      if (km == null) {
        cached = null;
      } else {
        let hours;
        const override = RAIL_OVERRIDES.get(key);
        if (override != null) {
          hours = override;
        } else {
          const speed = 64 + 48 * Math.exp(-km / 800) - 2.5 * clamp((km - 4500) / 4500, 0, 1);
          let railHours = km / speed;
          if ((RAIL_NORTH.has(a.id) || RAIL_NORTH.has(b.id)) && km > 800) railHours *= 1.08;
          hours = railHours + 0.75 + ea.extra + eb.extra;
        }
        cached = { km: km, hours: hours };
      }
      trainCache.set(key, cached);
    }

    if (!cached) {
      return { available: false, hours: null, meta: 'Железнодорожный путь между этими городами не найден.', notes: [] };
    }

    const km = cached.km;
    const hubs = [];
    if (ea.hub) hubs.push({ hub: ea.hub, city: a });
    if (eb.hub) hubs.push({ hub: eb.hub, city: b });

    let meta;
    if (hubs.length === 0) {
      meta = '≈ ' + formatInt(km) + NBSP + 'км по железной дороге';
    } else if (hubs.length === 1) {
      const h = hubs[0].hub;
      meta = km === 0 ? 'Без поезда: ' + h.transfer : '≈ ' + formatInt(km) + NBSP + 'км поездом до станции ' + h.hubName + ', затем ' + h.transfer;
    } else {
      meta =
        '≈ ' +
        formatInt(km) +
        NBSP +
        'км поездом (' +
        hubs[0].hub.hubName +
        ' — ' +
        hubs[1].hub.hubName +
        '), затем ' +
        joinTransfers(hubs[0].hub.transfer, hubs[1].hub.transfer);
    }

    const notes = [];
    if (km === 0 && hubs.length === 1) {
      const h = hubs[0];
      notes.push('Железнодорожного вокзала в городе ' + h.city.name + ' нет, поэтому поезд не нужен: ' + h.hub.transfer + '.');
    } else {
      hubs.forEach((h) => {
        const text = h.hub.note || 'Железной дороги до города нет: поезд идёт до станции ' + h.hub.hubName + ', затем — ' + h.hub.transfer + '.';
        if (notes.indexOf(text) === -1) notes.push(text);
      });
    }
    if (a.id === 'kaliningrad' || b.id === 'kaliningrad') {
      notes.push('Калининград — анклав: поезд идёт транзитом через другие страны, возможны дополнительные проверки.');
    }
    if (km > 6500 && hubs.length === 0) {
      notes.push('Больше 6 500 км: оценка предполагает сквозной поезд без длинных пересадок.');
    }

    return { available: true, hours: cached.hours, meta: meta, notes: notes };
  }

  function computePlane(a, b, gcd) {
    const flightHours = (gcd * AIR.routeFactor) / AIR.cruiseKmh + 0.45;
    const hubA = AIR.hubs.indexOf(a.id) !== -1;
    const hubB = AIR.hubs.indexOf(b.id) !== -1;
    const needsConnection = !hubA && !hubB && gcd >= 600;
    const hours = flightHours + AIR.airportHours + (needsConnection ? AIR.connectionHours : 0);

    let meta =
      '≈ ' + formatInt(gcd) + NBSP + 'км по прямой · ' + formatDuration(flightHours) + ' в воздухе + 2 ч в аэропорту';
    if (needsConnection) meta += ' + 3 ч на пересадку';

    const notes = [];
    if (needsConnection) {
      notes.push('Скорее всего, прямого рейса нет: в оценку добавлено 3 часа на пересадку.');
    }
    if (gcd < 350) {
      notes.push('На таком расстоянии самолёт вряд ли удобнее наземного транспорта: почти всё время уйдёт на аэропорты.');
    }
    return { available: true, hours: hours, meta: meta, notes: notes };
  }

  function computeBus(a, b) {
    const km = ROAD.distancesKm[a.index][b.index];
    const carMin = ROAD.durationsMin[a.index][b.index];
    if (km == null || carMin == null) {
      return {
        available: false,
        hours: null,
        meta: 'Город не связан с материком автомобильной дорогой — добраться можно только самолётом.',
        notes: [],
      };
    }

    const factor = 1.12 + 0.08 * clamp((km - 800) / 4000, 0, 1);
    const hours = (carMin / 60) * factor + 0.5;
    const meta = '≈ ' + formatInt(km) + NBSP + 'км по автомобильным дорогам';
    const notes = [];

    if (km > 2500) {
      notes.push('Теоретическая оценка: прямых автобусных маршрутов на таком расстоянии нет — понадобятся пересадки.');
    }
    if (a.id === 'kaliningrad' || b.id === 'kaliningrad') {
      notes.push('Калининград — анклав: наземный путь проходит транзитом через другие страны, возможны ограничения и длинные проверки.');
    }
    if (a.id === 'yuzhno-sakhalinsk' || b.id === 'yuzhno-sakhalinsk') {
      notes.push('Сахалин не связан с материком автодорогой: путь включает паром Ванино — Холмск.');
    }
    if (a.id === 'yakutsk' || b.id === 'yakutsk') {
      notes.push('Подъезд к Якутску зависит от парома через Лену летом или ледовой переправы зимой.');
    }
    if (a.id === 'naryan-mar' || b.id === 'naryan-mar') {
      notes.push('Круглогодичной дороги в Нарьян-Мар нет: часть пути возможна только по зимнику.');
    }
    return { available: true, hours: hours, meta: meta, notes: notes, km: km };
  }

  CITIES.forEach((c, i) => {
    c.index = i;
  });

  function computeRoute(fromCity, toCity) {
    const gcd = haversine(fromCity, toCity);
    return {
      from: fromCity,
      to: toCity,
      gcd: gcd,
      modes: {
        plane: computePlane(fromCity, toCity, gcd),
        train: computeTrain(fromCity, toCity),
        bus: computeBus(fromCity, toCity),
      },
    };
  }

  // ---------- Поиск городов ----------
  function rankCity(city, q) {
    const name = city._nameN;
    if (name === q) return 0;
    if (name.indexOf(q) === 0) return 1;
    if (name.split(' ').some((w) => w.indexOf(q) === 0)) return 2;
    if (name.indexOf(q) !== -1) return 3;
    const extra = city._extraN;
    if (extra.some((s) => s === q)) return 4;
    if (extra.some((s) => s.indexOf(q) === 0)) return 5;
    if (extra.some((s) => s.split(' ').some((w) => w.indexOf(q) === 0))) return 6;
    if (extra.some((s) => s.indexOf(q) !== -1)) return 7;
    return 99;
  }

  function searchCities(query) {
    const q = normalize(query);
    if (!q) return CITIES.slice();
    const matched = [];
    CITIES.forEach((c, i) => {
      const r = rankCity(c, q);
      if (r < 99) matched.push({ city: c, rank: r, order: i });
    });
    matched.sort((x, y) => x.rank - y.rank || x.order - y.order);
    return matched.map((m) => m.city);
  }

  /** Точное совпадение или однозначное начало названия/псевдонима. */
  function resolveLoose(text) {
    const q = normalize(text);
    if (!q) return null;
    let found = CITIES.find((c) => c._nameN === q);
    if (found) return found;
    const extraExact = CITIES.filter((c) => c._extraN.indexOf(q) !== -1);
    if (extraExact.length === 1) return extraExact[0];
    const pref = CITIES.filter((c) => c._nameN.indexOf(q) === 0);
    if (pref.length === 1) return pref[0];
    const wordPref = CITIES.filter((c) => c._nameN.split(' ').some((w) => w.indexOf(q) === 0));
    if (wordPref.length === 1) return wordPref[0];
    return null;
  }

  // ---------- Отрисовка результатов ----------
  const resultsEl = $('#results');
  const MODE_ORDER = ['plane', 'train', 'bus'];
  const MODE_INFO = {
    plane: { name: 'Самолёт', icon: 'i-plane', unavailable: 'Нет сообщения' },
    train: { name: 'Поезд', icon: 'i-train', unavailable: 'Нет ж/д сообщения' },
    bus: { name: 'Автобус', icon: 'i-bus', unavailable: 'Нет сообщения' },
  };
  const RESULTS_FOOT =
    '<p class="result-foot"><svg class="icon" aria-hidden="true"><use href="#i-clock"></use></svg>' +
    '<span>Оценка «от двери до двери», а не расписание: реальное время зависит от рейсов, сезона и пересадок.</span></p>';

  function modeCardHtml(key, mode, isFastest) {
    const info = MODE_INFO[key];
    const classes = ['mode-card', 'mode-card--' + key];
    if (isFastest) classes.push('mode-card--fastest');
    if (!mode.available) classes.push('mode-card--unavailable');

    const badge = isFastest
      ? '<span class="mode-card__badge"><svg class="icon" aria-hidden="true"><use href="#i-bolt"></use></svg>Быстрее всего</span>'
      : '';

    let bodyHtml;
    if (!mode.available) {
      bodyHtml =
        '<p class="mode-card__time mode-card__time--na">' + info.unavailable + '</p>' +
        '<p class="mode-card__meta">' + esc(mode.meta) + '</p>';
    } else {
      bodyHtml =
        '<p class="mode-card__time"><span class="approx" aria-hidden="true">≈</span><span>' + formatDuration(mode.hours) + '</span></p>' +
        '<p class="mode-card__meta">' + esc(mode.meta) + '</p>';
      (mode.notes || []).forEach((note) => {
        bodyHtml +=
          '<p class="mode-card__note"><span class="mode-card__note-mark" aria-hidden="true">!</span><span>' + esc(note) + '</span></p>';
      });
    }

    return (
      '<article class="' + classes.join(' ') + '" aria-label="' + info.name + '">' +
        '<div class="mode-card__icon" aria-hidden="true"><svg class="icon"><use href="#' + info.icon + '"></use></svg></div>' +
        '<div class="mode-card__body">' +
          '<div class="mode-card__top"><span class="mode-card__name">' + info.name + '</span>' + badge + '</div>' +
          bodyHtml +
        '</div>' +
      '</article>'
    );
  }

  function renderResults(route) {
    const modes = route.modes;
    let fastestKey = null;
    MODE_ORDER.forEach((key) => {
      const m = modes[key];
      if (!m.available || m.hours == null) return;
      if (fastestKey === null || m.hours < modes[fastestKey].hours - 1e-9) fastestKey = key;
    });

    const head =
      '<div class="result-head">' +
        '<div class="result-kicker">' +
          '<span>Примерное время в пути</span>' +
          '<span class="result-kicker__dist">≈ ' + formatInt(route.gcd) + NBSP + 'км по прямой</span>' +
        '</div>' +
        '<h2 class="result-route">' +
          '<span class="result-route__city">' + esc(route.from.name) + '</span>' +
          '<svg class="icon result-route__arrow" aria-hidden="true"><use href="#i-arrow"></use></svg>' +
          '<span class="result-route__city">' + esc(route.to.name) + '</span>' +
        '</h2>' +
      '</div>';

    const cards = MODE_ORDER.map((key) => modeCardHtml(key, modes[key], key === fastestKey)).join('');

    resultsEl.classList.remove('is-fresh');
    void resultsEl.offsetWidth;
    resultsEl.innerHTML = head + '<div class="mode-cards">' + cards + '</div>' + RESULTS_FOOT;
    resultsEl.classList.add('is-fresh');
  }

  // ---------- Комбобокс выбора города ----------
  function createCombobox(els, options) {
    const field = els.field;
    const input = els.input;
    const list = els.list;
    const clearBtn = els.clear;
    let selected = null;
    let items = [];
    let activeIndex = -1;
    let isOpen = false;

    function updateClear() {
      field.classList.toggle('has-value', input.value.length > 0);
    }

    function setActive(idx) {
      const nodes = $$('.option', list);
      if (!nodes.length || !items.length) {
        activeIndex = -1;
        input.removeAttribute('aria-activedescendant');
        nodes.forEach((n) => n.classList.remove('is-active'));
        return;
      }
      activeIndex = ((idx % items.length) + items.length) % items.length;
      nodes.forEach((n, i) => n.classList.toggle('is-active', i === activeIndex));
      const el = nodes[activeIndex];
      input.setAttribute('aria-activedescendant', el.id);
      const lr = list.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      if (er.top < lr.top + 6) list.scrollTop -= lr.top + 6 - er.top;
      else if (er.bottom > lr.bottom - 6) list.scrollTop += er.bottom - lr.bottom + 6;
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      field.classList.remove('is-open');
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      activeIndex = -1;
      input.removeAttribute('aria-activedescendant');
    }

    function show(query, activateFirst) {
      const q = normalize(query);
      if (!q) {
        items = CITIES.slice();
      } else {
        const matched = [];
        CITIES.forEach((c, i) => {
          const r = rankCity(c, q);
          if (r < 99) matched.push({ city: c, rank: r, order: i });
        });
        matched.sort((x, y) => x.rank - y.rank || x.order - y.order);
        items = matched.map((m) => m.city);
      }

      if (!items.length) {
        list.innerHTML =
          '<li class="options__empty" role="presentation">Ничего не нашлось. Попробуйте название города или региона — например, «Казань» или «Крым».</li>';
      } else {
        let html = '';
        items.forEach((c, i) => {
          const isSel = selected && selected.id === c.id;
          html +=
            '<li class="option" id="' + list.id + '-opt-' + i + '" role="option" data-index="' + i + '" aria-selected="' + (isSel ? 'true' : 'false') + '">' +
              '<span class="option__name">' + esc(c.name) + '</span>' +
              '<span class="option__region">' + esc(c.region) + '</span>' +
            '</li>';
        });
        list.innerHTML = html;
      }

      if (!isOpen) {
        isOpen = true;
        field.classList.add('is-open');
        list.hidden = false;
        input.setAttribute('aria-expanded', 'true');
      }

      activeIndex = -1;
      input.removeAttribute('aria-activedescendant');
      if (items.length) {
        if (activateFirst) {
          setActive(0);
        } else if (!q && selected) {
          const idx = items.findIndex((c) => c.id === selected.id);
          if (idx !== -1) setActive(idx);
        }
      }

      // Панель прокручивается: если список не помещается снизу, подкручиваем её,
      // чтобы варианты не обрезались краем экрана (особенно на телефоне).
      keepListInView();
    }

    function keepListInView() {
      const panel = panelEl;
      if (!panel) return;
      const pr = panel.getBoundingClientRect();
      const lr = list.getBoundingClientRect();
      const fr = field.getBoundingClientRect();
      const pad = 10;
      const overflowBottom = lr.bottom - (pr.bottom - pad);
      if (overflowBottom <= 0) return;
      const roomAbove = fr.top - (pr.top + pad);
      if (roomAbove <= 0) return;
      panel.scrollTop += Math.min(overflowBottom, roomAbove);
    }

    function shouldShowAll() {
      return !input.value.trim() || (selected && input.value === selected.name);
    }

    function openCurrent(activateFirst) {
      show(shouldShowAll() ? '' : input.value, activateFirst);
    }

    function choose(city) {
      selected = city;
      input.value = city.name;
      updateClear();
      close();
      if (options.onSelect) options.onSelect(city);
    }

    function setCity(city) {
      selected = city || null;
      input.value = city ? city.name : '';
      updateClear();
      close();
    }

    function setText(text) {
      selected = null;
      input.value = text || '';
      updateClear();
      close();
    }

    // Если город уже выбран, при фокусе выделяем название: набор текста сразу заменяет его
    function selectChosenText() {
      if (selected && input.value === selected.name) {
        try {
          input.select();
        } catch (err) {
          /* некоторые браузеры могут не поддерживать select() на input */
        }
      }
    }

    input.addEventListener('focus', () => {
      openCurrent(false);
      selectChosenText();
    });

    input.addEventListener('click', () => {
      if (!isOpen) openCurrent(false);
      selectChosenText();
    });

    input.addEventListener('input', () => {
      updateClear();
      if (selected && input.value !== selected.name) {
        selected = null;
        if (options.onDeselect) options.onDeselect('type');
      }
      if (options.onInput) options.onInput();
      show(input.value, input.value.trim().length > 0);
    });

    input.addEventListener('keydown', (e) => {
      const key = e.key;
      if (key === 'ArrowDown') {
        e.preventDefault();
        if (!isOpen) {
          openCurrent(false);
          if (items.length) setActive(0);
        } else {
          setActive(activeIndex + 1);
        }
      } else if (key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen) {
          openCurrent(false);
          if (items.length) setActive(items.length - 1);
        } else {
          setActive(activeIndex === -1 ? items.length - 1 : activeIndex - 1);
        }
      } else if ((key === 'Home' || key === 'End') && isOpen && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setActive(key === 'Home' ? 0 : items.length - 1);
      } else if (key === 'Enter') {
        if (isOpen && activeIndex >= 0 && items[activeIndex]) {
          e.preventDefault();
          choose(items[activeIndex]);
        }
      } else if (key === 'Escape') {
        if (isOpen) {
          e.preventDefault();
          close();
        }
      } else if (key === 'Tab') {
        close();
      }
    });

    input.addEventListener('blur', () => {
      close();
      if (options.onBlur) options.onBlur();
    });

    // mousedown + preventDefault сохраняет фокус в поле, поэтому список не «прыгает»
    list.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const li = e.target && e.target.closest ? e.target.closest('.option') : null;
      if (!li) return;
      const idx = Number(li.getAttribute('data-index'));
      if (items[idx]) choose(items[idx]);
    });

    clearBtn.addEventListener('click', () => {
      input.value = '';
      selected = null;
      updateClear();
      close();
      if (options.onClear) options.onClear();
      input.focus();
      if (!isOpen) openCurrent(false);
    });

    updateClear();

    return {
      focus: () => input.focus(),
      close: close,
      getText: () => input.value,
      setCity: setCity,
      setText: setText,
    };
  }

  function renderPlaceholder() {
    let title = 'Начните с выбора городов';
    let text = 'Укажите, откуда и куда вы хотите поехать, и нажмите «Рассчитать маршрут».';
    if (state.from && state.to) {
      title = 'Города выбраны';
      text = 'Нажмите «Рассчитать маршрут», чтобы увидеть примерное время в пути.';
    } else if (state.from) {
      title = 'Куда едем?';
      text = 'Выберите город назначения и нажмите «Рассчитать маршрут».';
    } else if (state.to) {
      title = 'Откуда едем?';
      text = 'Выберите город отправления и нажмите «Рассчитать маршрут».';
    }
    resultsEl.classList.remove('is-fresh');
    resultsEl.innerHTML =
      '<div class="results-placeholder">' +
        '<span class="results-placeholder__icon" aria-hidden="true"><svg class="icon"><use href="#i-arrow"></use></svg></span>' +
        '<div><b>' + title + '</b>' + text + '</div>' +
      '</div>';
  }

  // ---------- Состояние и элементы управления ----------
  const state = { from: null, to: null, route: null };

  const formEl = $('#planner-form');
  const formErrorEl = $('#form-error');
  const swapBtn = $('#swap-btn');
  const submitSubEl = $('#submit-sub');
  const fromInput = $('#from-input');
  const toInput = $('#to-input');
  const hintEl = $('#map-hint');
  const hintTextEl = $('#map-hint-text');
  const fitRussiaBtn = $('#fit-russia-btn');
  const tileWarningEl = $('#tile-warning');
  const panelEl = $('.panel');

  let hintTimer = null;
  let swapTimer = null;

  const fromCombo = createCombobox(
    { field: $('#from-field'), input: fromInput, list: $('#from-list'), clear: $('#from-clear') },
    {
      onSelect: (city) => onComboSelect('from', city),
      onDeselect: () => onComboDeselect('from'),
      onInput: () => {
        hideError();
        syncSwapDisabled();
      },
      onBlur: () => onComboBlur('from'),
      onClear: () => onComboDeselect('from'),
    }
  );

  const toCombo = createCombobox(
    { field: $('#to-field'), input: toInput, list: $('#to-list'), clear: $('#to-clear') },
    {
      onSelect: (city) => onComboSelect('to', city),
      onDeselect: () => onComboDeselect('to'),
      onInput: () => {
        hideError();
        syncSwapDisabled();
      },
      onBlur: () => onComboBlur('to'),
      onClear: () => onComboDeselect('to'),
    }
  );

  // ---------- Карта ----------
  const map = L.map('map', {
    zoomControl: true,
    attributionControl: true,
    // minZoom должен быть целым: markercluster иначе теряет одиночные маркеры на верхнем уровне
    minZoom: 1,
    maxZoom: 12,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 100,
    zoomAnimation: !REDUCED_MOTION,
    fadeAnimation: !REDUCED_MOTION,
    markerZoomAnimation: !REDUCED_MOTION,
  });

  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    minZoom: 0,
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);

  let tileLoaded = 0;
  let tileErrors = 0;
  tiles.on('tileload', () => {
    tileLoaded += 1;
    tileErrors = 0;
    tileWarningEl.hidden = true;
  });
  tiles.on('tileerror', () => {
    tileErrors += 1;
    if (tileLoaded === 0 && tileErrors >= 4) tileWarningEl.hidden = false;
  });

  // Границы России по всем городам + небольшой запас
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  CITIES.forEach((c) => {
    minLat = Math.min(minLat, c.lat);
    maxLat = Math.max(maxLat, c.lat);
    minLon = Math.min(minLon, c.lon);
    maxLon = Math.max(maxLon, c.lon);
  });
  const RUSSIA_BOUNDS = L.latLngBounds([minLat - 1.8, minLon - 3.2], [maxLat + 2.4, Math.min(179.6, maxLon + 2.2)]);

  function fitRussia(animate) {
    const mobile = IS_MOBILE();
    map.fitBounds(RUSSIA_BOUNDS, {
      paddingTopLeft: mobile ? [6, 56] : [14, 64],
      paddingBottomRight: mobile ? [6, 6] : [14, 14],
      animate: animate !== false && !REDUCED_MOTION,
      duration: 0.6,
    });
  }

  function fitRoute(a, b, gcd) {
    const mobile = IS_MOBILE();
    const landscape = mobile && window.innerHeight <= 560 && window.innerWidth > window.innerHeight;
    // На узком экране и на дальних маршрутах большие отступы лишний раз уменьшают масштаб
    const pad = mobile ? 0.06 : gcd >= 4500 ? 0.08 : 0.16;
    const bounds = L.latLngBounds([a.lat, a.lon], [b.lat, b.lon]).pad(pad);
    map.fitBounds(bounds, {
      paddingTopLeft: mobile ? (landscape ? [56, 92] : [44, 76]) : [76, 84],
      paddingBottomRight: mobile ? (landscape ? [56, 40] : [44, 46]) : [76, 76],
      maxZoom: 8,
      animate: !REDUCED_MOTION,
      duration: 0.7,
    });
  }

  function clusterIcon(cluster) {
    const count = cluster.getChildCount();
    let size = 40;
    let tier = 'sm';
    if (count >= 30) {
      size = 54;
      tier = 'lg';
    } else if (count >= 8) {
      size = 46;
      tier = 'md';
    }
    return L.divIcon({
      html:
        '<div class="cluster cluster--' + tier + '">' +
          '<span aria-hidden="true">' + count + '</span>' +
          '<span class="sr-only">городов: ' + count + '</span>' +
        '</div>',
      className: 'cluster-wrap',
      iconSize: L.point(size, size),
      iconAnchor: [size / 2, size / 2],
    });
  }

  const clusterGroup = L.markerClusterGroup({
    showCoverageOnHover: false,
    zoomToBoundsOnClick: true,
    spiderfyOnMaxZoom: false,
    disableClusteringAtZoom: 7,
    maxClusterRadius: (zoom) => (zoom < 4 ? 44 : 50),
    animate: true,
    animateAddingMarkers: false,
    chunkedLoading: false,
    removeOutsideVisibleBounds: true,
    iconCreateFunction: clusterIcon,
  });
  map.addLayer(clusterGroup);

  const cityMarkers = new Map();
  const allCityMarkers = [];
  CITIES.forEach((city) => {
    const icon = L.divIcon({
      className: 'city-marker',
      html: '<span class="city-marker__dot"></span><span class="sr-only">' + esc(city.name) + '</span>',
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
    const marker = L.marker([city.lat, city.lon], {
      icon: icon,
      riseOnHover: true,
      keyboard: true,
    });
    marker.bindTooltip(city.name, { direction: 'top', offset: [0, -8], className: 'city-tooltip', opacity: 1 });
    marker.on('click', () => onMapCityClick(city));
    cityMarkers.set(city.id, marker);
    allCityMarkers.push(marker);
  });
  clusterGroup.addLayers(allCityMarkers);

  const selectionLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);

  function pinIcon(city, kind) {
    const letter = kind === 'from' ? 'А' : 'Б';
    return L.divIcon({
      className: 'pin-marker pin-marker--' + kind,
      html:
        '<span class="pin-marker__pulse"></span>' +
        '<span class="pin-marker__badge">' + letter + '</span>' +
        '<span class="pin-marker__name">' + esc(city.name) + '</span>',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    });
  }

  function addPin(city, kind) {
    L.marker([city.lat, city.lon], {
      icon: pinIcon(city, kind),
      interactive: false,
      keyboard: false,
      zIndexOffset: kind === 'from' ? 1200 : 1100,
    }).addTo(selectionLayer);
  }

  function updateMapSelection() {
    selectionLayer.clearLayers();
    const selectedIds = new Set();
    if (state.from) selectedIds.add(state.from.id);
    if (state.to) selectedIds.add(state.to.id);

    CITIES.forEach((city) => {
      const marker = cityMarkers.get(city.id);
      const isSelected = selectedIds.has(city.id);
      const inCluster = clusterGroup.hasLayer(marker);
      if (isSelected && inCluster) clusterGroup.removeLayer(marker);
      else if (!isSelected && !inCluster) clusterGroup.addLayer(marker);
    });

    if (state.to) addPin(state.to, 'to');
    if (state.from) addPin(state.from, 'from');
  }

  function drawRoute(fromCity, toCity, gcd) {
    routeLayer.clearLayers();
    const segments = clamp(Math.round(gcd / 80), 24, 96);
    const pts = greatCirclePoints(fromCity, toCity, segments);

    L.polyline(pts, { color: '#fcfaf5', weight: 8, opacity: 0.82, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(routeLayer);
    L.polyline(pts, { color: '#13293d', weight: 2.6, opacity: 0.88, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(routeLayer);
    L.polyline(pts, {
      color: '#e4572e',
      weight: 3.6,
      opacity: 1,
      dashArray: '0.5 11.5',
      lineCap: 'round',
      lineJoin: 'round',
      className: 'route-flow',
      interactive: false,
    }).addTo(routeLayer);

    const mid = pts[Math.floor(pts.length / 2)];
    L.marker(mid, {
      icon: L.divIcon({
        className: 'route-pill',
        html: '<span class="route-pill__inner">≈ ' + formatInt(gcd) + NBSP + 'км по прямой</span>',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      }),
      interactive: false,
      keyboard: false,
      zIndexOffset: 900,
    }).addTo(routeLayer);

    routeLayer.eachLayer((layer) => {
      if (layer._path) layer._path.setAttribute('aria-hidden', 'true');
    });
  }

  // ---------- Подсказки, ошибки, URL ----------
  function updateHint(text, variant) {
    if (text == null) {
      if (hintTimer) {
        clearTimeout(hintTimer);
        hintTimer = null;
      }
      if (state.route) {
        text = 'Кликните по городу, чтобы выбрать новый маршрут';
        variant = 'route';
      } else if (state.from && state.to) {
        text = 'Осталось нажать «Рассчитать маршрут»';
        variant = 'action';
      } else if (state.from) {
        text = 'Теперь выберите, куда ехать';
        variant = 'action';
      } else if (state.to) {
        text = 'Теперь выберите, откуда ехать';
        variant = 'action';
      } else {
        text = 'Кликните по городу на карте';
        variant = '';
      }
    }
    hintTextEl.textContent = text;
    hintEl.classList.toggle('map-hint--action', variant === 'action');
    hintEl.classList.toggle('map-hint--route', variant === 'route');
  }

  function flashHint(text) {
    if (hintTimer) clearTimeout(hintTimer);
    updateHint(text, 'action');
    hintTimer = setTimeout(() => {
      hintTimer = null;
      updateHint();
    }, 2600);
  }

  const fieldEls = { from: $('#from-field'), to: $('#to-field') };

  function setInvalid(kind) {
    Object.keys(fieldEls).forEach((key) => {
      const invalid = key === kind;
      fieldEls[key].classList.toggle('is-invalid', invalid);
    });
    fromInput.setAttribute('aria-invalid', kind === 'from' ? 'true' : 'false');
    toInput.setAttribute('aria-invalid', kind === 'to' ? 'true' : 'false');
  }

  function showError(message, kind) {
    formErrorEl.textContent = message;
    formErrorEl.hidden = false;
    setInvalid(kind || null);
  }

  function hideError() {
    if (!formErrorEl.hidden) formErrorEl.hidden = true;
    formErrorEl.textContent = '';
    setInvalid(null);
  }

  function syncSubmitSub() {
    let text = 'Выберите два города';
    if (state.from && state.to) text = state.from.name + ' → ' + state.to.name;
    else if (state.from) text = state.from.name + ' → выберите город';
    else if (state.to) text = 'Выберите город → ' + state.to.name;
    submitSubEl.textContent = text;
  }

  function syncSwapDisabled() {
    const hasAny = !!(state.from || state.to || fromCombo.getText().trim() || toCombo.getText().trim());
    swapBtn.disabled = !hasAny;
  }

  function updateUrl(fromCity, toCity) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('from', fromCity.id);
      url.searchParams.set('to', toCity.id);
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch (err) {
      /* например, при открытии файла по file:// */
    }
  }

  function clearUrl() {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('from') || url.searchParams.has('to')) {
        url.searchParams.delete('from');
        url.searchParams.delete('to');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } catch (err) {
      /* ignore */
    }
  }

  function revealResults() {
    if (!IS_MOBILE()) return;
    const panelRect = panelEl.getBoundingClientRect();
    const rect = resultsEl.getBoundingClientRect();
    if (rect.top < panelRect.top + 8 || rect.top > panelRect.top + panelRect.height * 0.55) {
      const top = Math.max(0, resultsEl.offsetTop - 14);
      if (panelEl.scrollTo) {
        try {
          panelEl.scrollTo({ top: top, behavior: REDUCED_MOTION ? 'auto' : 'smooth' });
        } catch (err) {
          panelEl.scrollTop = top;
        }
      } else {
        panelEl.scrollTop = top;
      }
    }
  }

  // ---------- Сценарии выбора городов ----------
  function applySelectionChange() {
    hideError();
    state.route = null;
    routeLayer.clearLayers();
    updateMapSelection();
    renderPlaceholder();
    syncSubmitSub();
    syncSwapDisabled();
    updateHint();
    clearUrl();
  }

  function calculate(fromCity, toCity, opts) {
    opts = opts || {};
    hideError();
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }
    fromCombo.setCity(fromCity);
    toCombo.setCity(toCity);
    state.from = fromCity;
    state.to = toCity;

    const route = computeRoute(fromCity, toCity);
    state.route = route;

    renderResults(route);
    updateMapSelection();
    drawRoute(fromCity, toCity, route.gcd);
    syncSubmitSub();
    syncSwapDisabled();
    updateHint();
    updateUrl(fromCity, toCity);

    if (opts.fit) fitRoute(fromCity, toCity, route.gcd);
    if (opts.scroll) revealResults();
  }

  function onComboSelect(kind, city) {
    if (kind === 'from') state.from = city;
    else state.to = city;
    applySelectionChange();
  }

  function onComboDeselect(kind) {
    if (kind === 'from') {
      if (state.from == null) return;
      state.from = null;
    } else {
      if (state.to == null) return;
      state.to = null;
    }
    applySelectionChange();
  }

  function onComboBlur(kind) {
    const combo = kind === 'from' ? fromCombo : toCombo;
    const current = kind === 'from' ? state.from : state.to;
    if (current) return;
    const text = combo.getText().trim();
    if (!text) return;
    const city = resolveLoose(text);
    if (!city) return;
    combo.setCity(city);
    if (kind === 'from') state.from = city;
    else state.to = city;
    applySelectionChange();
  }

  function onMapCityClick(city) {
    hideError();

    // Маршрут уже построен — клик по карте начинает выбор заново
    if (state.route) {
      state.from = city;
      state.to = null;
      fromCombo.setCity(city);
      toCombo.setCity(null);
      applySelectionChange();
      return;
    }

    if (!state.from && !state.to) {
      state.from = city;
      fromCombo.setCity(city);
      applySelectionChange();
      return;
    }

    if (state.from && !state.to) {
      if (state.from.id === city.id) {
        flashHint('Это город отправления — выберите другой');
        return;
      }
      calculate(state.from, city, { fit: true, scroll: true, source: 'map' });
      return;
    }

    if (!state.from && state.to) {
      if (state.to.id === city.id) {
        flashHint('Это город назначения — выберите другой');
        return;
      }
      calculate(city, state.to, { fit: true, scroll: true, source: 'map' });
    }
  }

  function submitCalculation() {
    hideError();
    fromCombo.close();
    toCombo.close();

    const fromText = fromCombo.getText().trim();
    const toText = toCombo.getText().trim();
    const fromCity = state.from || resolveLoose(fromText);
    const toCity = state.to || resolveLoose(toText);

    if (!fromCity && !toCity) {
      showError(
        fromText || toText
          ? 'Не удалось найти такой город. Выберите вариант из списка.'
          : 'Выберите город отправления и город назначения.',
        'from'
      );
      fromInput.focus();
      return;
    }
    if (!fromCity) {
      showError(fromText ? 'Не удалось найти город «' + fromText + '». Выберите вариант из списка.' : 'Выберите город отправления из списка.', 'from');
      fromInput.focus();
      return;
    }
    if (!toCity) {
      showError(toText ? 'Не удалось найти город «' + toText + '». Выберите вариант из списка.' : 'Выберите город назначения из списка.', 'to');
      toInput.focus();
      return;
    }
    if (fromCity.id === toCity.id) {
      showError('Города отправления и назначения должны отличаться.', 'to');
      toInput.focus();
      return;
    }

    calculate(fromCity, toCity, { fit: true, scroll: true, source: 'form' });
  }

  // ---------- События ----------
  formEl.addEventListener('submit', (e) => {
    e.preventDefault();
    submitCalculation();
  });

  swapBtn.addEventListener('click', () => {
    if (swapBtn.disabled) return;
    hideError();
    closeAllCombos();

    const prevFrom = state.from;
    const prevTo = state.to;
    const prevFromText = fromCombo.getText();
    const prevToText = toCombo.getText();

    fromCombo.setCity(prevTo);
    if (!prevTo && prevToText) fromCombo.setText(prevToText);
    toCombo.setCity(prevFrom);
    if (!prevFrom && prevFromText) toCombo.setText(prevFromText);

    state.from = prevTo;
    state.to = prevFrom;

    swapBtn.classList.remove('is-spinning');
    void swapBtn.offsetWidth;
    swapBtn.classList.add('is-spinning');
    clearTimeout(swapTimer);
    swapTimer = setTimeout(() => swapBtn.classList.remove('is-spinning'), 460);

    syncSwapDisabled();

    if (state.from && state.to) {
      calculate(state.from, state.to, { fit: true, scroll: false, source: 'swap' });
    } else {
      state.route = null;
      routeLayer.clearLayers();
      updateMapSelection();
      renderPlaceholder();
      syncSubmitSub();
      updateHint();
      clearUrl();
    }
  });

  fitRussiaBtn.addEventListener('click', () => fitRussia(true));

  $$('#popular-chips .chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const f = BY_ID.get(btn.getAttribute('data-from'));
      const t = BY_ID.get(btn.getAttribute('data-to'));
      if (!f || !t) return;
      calculate(f, t, { fit: true, scroll: true, source: 'chip' });
    });
  });

  function closeAllCombos() {
    fromCombo.close();
    toCombo.close();
  }

  // ---------- Старт ----------
  function readInitialRoute() {
    let fromId = null;
    let toId = null;
    try {
      const params = new URLSearchParams(window.location.search);
      fromId = params.get('from');
      toId = params.get('to');
    } catch (err) {
      /* ignore */
    }
    const f = fromId ? BY_ID.get(fromId) : null;
    const t = toId ? BY_ID.get(toId) : null;
    if (f && t && f.id !== t.id) return { from: f, to: t, fromUrl: true };
    return { from: BY_ID.get('moscow'), to: BY_ID.get('vladivostok'), fromUrl: false };
  }

  function init() {
    renderPlaceholder();
    syncSwapDisabled();
    updateHint();

    const initial = readInitialRoute();
    if (initial.from && initial.to) {
      // На десктопе стартуем с карты всей страны, на телефоне сразу показываем маршрут:
      // в узком окне вся Россия превращается в слишком плотную россыпь маркеров.
      const fitInitialRoute = initial.fromUrl || IS_MOBILE();
      if (!fitInitialRoute) fitRussia(false);
      calculate(initial.from, initial.to, { fit: fitInitialRoute, scroll: false, source: 'init' });
    } else {
      fitRussia(false);
    }

    // На всякий случай пересчитываем размер карты после первой отрисовки
    window.requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    window.setTimeout(() => map.invalidateSize({ pan: false }), 350);
  }

  init();
})();
