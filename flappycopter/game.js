(() => {
  'use strict';

  /* ────────────────────────────────────────────────────────────
     Константы и маленькие помощники
     ──────────────────────────────────────────────────────────── */

  const VIEW_W = 480;
  const VIEW_H = 720;
  const GROUND_Y = 620;
  const TOWER_W = 76;
  const CAP_OVERHANG = 10;
  const CAP_H = 22;
  const DRONE_X = 118;
  const HIT_R = 15;
  const TAU = Math.PI * 2;

  const GRAVITY = 1360;
  const THRUST_NET = -1620;        // чистое ускорение при удержании тяги
  const MAX_RISE = -350;
  const MAX_FALL = 640;
  const BASE_SPEED = 165;
  const MAX_SPEED = 252;
  const BASE_GAP = 200;
  const MIN_GAP = 152;
  const SPACING_TIME = 1.62;
  const EDGE_MARGIN_TOP = 112;
  const EDGE_MARGIN_BOTTOM = 118;

  const STORAGE_BEST = 'vintolyot.best.v1';
  const STORAGE_SOUND = 'vintolyot.sound.v1';

  const MEDALS = [
    { id: 'platinum', name: 'Платина', min: 40 },
    { id: 'gold', name: 'Золото', min: 25 },
    { id: 'silver', name: 'Серебро', min: 12 },
    { id: 'bronze', name: 'Бронза', min: 5 },
    { id: 'none', name: 'Без медали', min: 0 }
  ];

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function hash(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  }

  function seededRandom(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function plural(n, forms) {
    const n10 = n % 10;
    const n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
    return forms[2];
  }

  function storageGet(key, fallback) {
    try {
      const value = window.localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch (err) {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try { window.localStorage.setItem(key, String(value)); } catch (err) { /* приватный режим */ }
  }

  /* ────────────────────────────────────────────────────────────
     DOM
     ──────────────────────────────────────────────────────────── */

  const $ = (id) => document.getElementById(id);
  const shell = $('shell');
  const canvas = $('game');
  const ctx = canvas.getContext('2d');

  const ui = {
    hudScore: $('hudScore'),
    hudBest: $('hudBest'),
    bestChip: $('bestChip'),
    soundBtn: $('soundBtn'),
    pauseBtn: $('pauseBtn'),
    readyOverlay: $('readyOverlay'),
    pauseOverlay: $('pauseOverlay'),
    gameoverOverlay: $('gameoverOverlay'),
    readyBest: $('readyBest'),
    playBtn: $('playBtn'),
    resumeBtn: $('resumeBtn'),
    restartBtn: $('restartBtn'),
    retryBtn: $('retryBtn'),
    recordBadge: $('recordBadge'),
    finalScore: $('finalScore'),
    finalBest: $('finalBest'),
    resultMessage: $('resultMessage'),
    medalToken: $('medalToken'),
    medalName: $('medalName')
  };

  /* ────────────────────────────────────────────────────────────
     Звук: всё синтезируется через Web Audio, без файлов
     ──────────────────────────────────────────────────────────── */

  class SoundEngine {
    constructor() {
      this.enabled = storageGet(STORAGE_SOUND, 'on') !== 'off';
      this.ac = null;
      this.master = null;
      this.noise = null;
      this.rotor = null;
      this.thrusting = false;
    }

    init() {
      if (this.ac) {
        if (this.ac.state === 'suspended') this.ac.resume().catch(() => {});
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ac = new AC();
        this.master = this.ac.createGain();
        this.master.gain.value = this.enabled ? 0.5 : 0;
        this.master.connect(this.ac.destination);

        const length = Math.floor(this.ac.sampleRate * 1.5);
        this.noise = this.ac.createBuffer(1, length, this.ac.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
        if (this.ac.state === 'suspended') this.ac.resume().catch(() => {});
      } catch (err) {
        this.ac = null;
        this.master = null;
      }
    }

    setEnabled(on) {
      this.enabled = !!on;
      storageSet(STORAGE_SOUND, this.enabled ? 'on' : 'off');
      shell.dataset.sound = this.enabled ? 'on' : 'off';
      if (this.enabled) this.init();
      if (this.master && this.ac) {
        this.master.gain.setTargetAtTime(this.enabled ? 0.5 : 0, this.ac.currentTime, 0.025);
      }
    }

    toggle() {
      this.setEnabled(!this.enabled);
      if (this.enabled) this.blip(660, 880, 0.08);
    }

    tone(freq, duration, type, gain, delay = 0, slideTo = null) {
      if (!this.enabled || !this.ac || !this.master) return;
      const t0 = this.ac.currentTime + delay;
      const osc = this.ac.createOscillator();
      const g = this.ac.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + duration);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(g).connect(this.master);
      osc.start(t0);
      osc.stop(t0 + duration + 0.03);
    }

    noiseBurst(duration, gain, freqFrom, freqTo, q = 0.9, filterType = 'bandpass', delay = 0) {
      if (!this.enabled || !this.ac || !this.master || !this.noise) return;
      const t0 = this.ac.currentTime + delay;
      const src = this.ac.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const filter = this.ac.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = q;
      filter.frequency.setValueAtTime(freqFrom, t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), t0 + duration);
      const g = this.ac.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      src.connect(filter).connect(g).connect(this.master);
      src.start(t0);
      src.stop(t0 + duration + 0.03);
    }

    blip(from, to, duration = 0.07) {
      this.tone(from, duration, 'sine', 0.11, 0, to);
    }

    startRotor() {
      if (!this.ac) this.init();
      if (!this.ac || !this.master) return;
      this.stopRotor();
      const t = this.ac.currentTime;

      const src = this.ac.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const bp = this.ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 250;
      bp.Q.value = 0.85;
      const ng = this.ac.createGain();
      ng.gain.value = 0.0001;
      src.connect(bp).connect(ng).connect(this.master);

      const osc = this.ac.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 88;
      const og = this.ac.createGain();
      og.gain.value = 0.0001;
      osc.connect(og).connect(this.master);

      src.start(t);
      osc.start(t);
      ng.gain.setTargetAtTime(0.1, t, 0.08);
      og.gain.setTargetAtTime(0.075, t, 0.1);

      this.rotor = { src, bp, ng, osc, og };
      this.thrusting = false;
    }

    setThrust(on) {
      on = !!on;
      if (this.rotor && this.ac) {
        const t = this.ac.currentTime;
        const r = this.rotor;
        if (on) {
          r.bp.frequency.setTargetAtTime(440, t, 0.06);
          r.ng.gain.setTargetAtTime(0.2, t, 0.06);
          r.osc.frequency.setTargetAtTime(126, t, 0.07);
          r.og.gain.setTargetAtTime(0.105, t, 0.08);
        } else {
          r.bp.frequency.setTargetAtTime(250, t, 0.1);
          r.ng.gain.setTargetAtTime(0.095, t, 0.1);
          r.osc.frequency.setTargetAtTime(88, t, 0.12);
          r.og.gain.setTargetAtTime(0.072, t, 0.1);
        }
        if (on && !this.thrusting) this.noiseBurst(0.16, 0.075, 520, 980, 0.8);
      }
      this.thrusting = on;
    }

    stopRotor() {
      this.thrusting = false;
      if (!this.rotor || !this.ac) return;
      const r = this.rotor;
      const t = this.ac.currentTime;
      r.ng.gain.setTargetAtTime(0.0001, t, 0.045);
      r.og.gain.setTargetAtTime(0.0001, t, 0.045);
      try {
        r.src.stop(t + 0.35);
        r.osc.stop(t + 0.35);
      } catch (err) { /* уже остановлен */ }
      this.rotor = null;
    }

    startJingle() {
      this.tone(392, 0.11, 'triangle', 0.12, 0.02);
      this.tone(523.25, 0.11, 'triangle', 0.12, 0.09);
      this.tone(783.99, 0.2, 'triangle', 0.13, 0.16);
    }

    point(score) {
      const pitch = Math.min(score, 24) * 14;
      this.tone(880 + pitch, 0.085, 'triangle', 0.14);
      this.tone(1318.5 + pitch, 0.14, 'triangle', 0.12, 0.065);
    }

    crash() {
      this.noiseBurst(0.5, 0.5, 1500, 130, 0.7, 'lowpass');
      this.tone(170, 0.36, 'sine', 0.4, 0, 42);
      this.tone(92, 0.3, 'square', 0.1, 0.01, 38);
    }

    gameOver() {
      this.tone(440, 0.16, 'triangle', 0.11, 0.34);
      this.tone(349.23, 0.16, 'triangle', 0.11, 0.48);
      this.tone(293.66, 0.18, 'triangle', 0.11, 0.62);
      this.tone(220, 0.34, 'triangle', 0.12, 0.78);
    }
  }

  const sound = new SoundEngine();

  /* ────────────────────────────────────────────────────────────
     Палитры: день → закат → ночь
     ──────────────────────────────────────────────────────────── */

  const PALETTE_FIELDS = [
    'skyTop', 'skyMid', 'skyBot', 'glow', 'haze', 'cloud', 'cloudShade',
    'far', 'mid', 'midWin', 'groundTop', 'groundBottom', 'stripe',
    'towerTop', 'towerBottom', 'cap', 'edge', 'win', 'hazardA', 'hazardB', 'neon'
  ];

  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function makePalette(hex, stars) {
    const out = { stars };
    const extra = { capLight: '#ffffff' };
    for (const key of PALETTE_FIELDS) out[key] = hexToRgb(hex[key] || extra[key] || '#000000');
    return out;
  }

  const PALETTE_HEX = {
    day: {
      skyTop: '#2b7fd4', skyMid: '#63b8ea', skyBot: '#ffe0a6',
      glow: '#fff3c4', haze: '#ffe3a0', cloud: '#ffffff', cloudShade: '#c6e3f3',
      far: '#83bdd4', mid: '#4e91ab', midWin: '#d8f2f7',
      groundTop: '#1e8087', groundBottom: '#0f4655', stripe: '#8cf0df',
      towerTop: '#27516b', towerBottom: '#153247', cap: '#34768a', edge: '#b6f2f3',
      win: '#b9eaf2', hazardA: '#ffd166', hazardB: '#243042', neon: '#74f6e7'
    },
    sunset: {
      skyTop: '#372a78', skyMid: '#d5577c', skyBot: '#ffb35c',
      glow: '#ffe4a6', haze: '#ff9764', cloud: '#ffd1bd', cloudShade: '#e28b97',
      far: '#9a5a92', mid: '#673b78', midWin: '#ffd28a',
      groundTop: '#3b2c62', groundBottom: '#1e163b', stripe: '#ffab76',
      towerTop: '#3c2b62', towerBottom: '#1f173f', cap: '#6e3f7c', edge: '#ffc078',
      win: '#ffdd99', hazardA: '#ffd166', hazardB: '#2b2046', neon: '#ffa36f'
    },
    night: {
      skyTop: '#050d24', skyMid: '#0d2047', skyBot: '#293068',
      glow: '#e8f0ff', haze: '#516cbb', cloud: '#30436f', cloudShade: '#1d2b52',
      far: '#1a2e57', mid: '#101f43', midWin: '#ffd36e',
      groundTop: '#132444', groundBottom: '#080f24', stripe: '#45e3ff',
      towerTop: '#182b50', towerBottom: '#0a1531', cap: '#244070', edge: '#58e8ff',
      win: '#ffd36e', hazardA: '#ffd166', hazardB: '#1a2748', neon: '#5beaff'
    }
  };

  const PALETTES = {
    day: makePalette(PALETTE_HEX.day, 0),
    sunset: makePalette(PALETTE_HEX.sunset, 0.45),
    night: makePalette(PALETTE_HEX.night, 1)
  };

  // До 8 очков — день, к 20 — закат, до 28 — держится, к 40 — ночь.
  const THEME_STOPS = [
    { at: 0, name: 'day' },
    { at: 8, name: 'day' },
    { at: 20, name: 'sunset' },
    { at: 28, name: 'sunset' },
    { at: 40, name: 'night' }
  ];

  const paletteCache = new Map();

  function paletteForScore(score) {
    const s = clamp(Math.round(score), 0, 40);
    if (paletteCache.has(s)) return paletteCache.get(s);

    let a = THEME_STOPS[0];
    let b = THEME_STOPS[THEME_STOPS.length - 1];
    for (let i = 0; i < THEME_STOPS.length - 1; i++) {
      if (s >= THEME_STOPS[i].at && s <= THEME_STOPS[i + 1].at) {
        a = THEME_STOPS[i];
        b = THEME_STOPS[i + 1];
        break;
      }
    }
    const span = b.at - a.at;
    const t = span > 0 ? easeInOut(clamp((s - a.at) / span, 0, 1)) : 0;
    const pa = PALETTES[a.name];
    const pb = PALETTES[b.name];
    const out = { stars: lerp(pa.stars, pb.stars, t) };
    for (const key of PALETTE_FIELDS) {
      out[key] = [
        lerp(pa[key][0], pb[key][0], t),
        lerp(pa[key][1], pb[key][1], t),
        lerp(pa[key][2], pb[key][2], t)
      ];
    }
    paletteCache.set(s, out);
    return out;
  }

  function mix(a, b, t) {
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  }

  function css(c, alpha = 1) {
    const r = Math.round(c[0]);
    const g = Math.round(c[1]);
    const b = Math.round(c[2]);
    return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
  }

  /* ────────────────────────────────────────────────────────────
     Процедурное окружение: облака, два плана города, звёзды
     ──────────────────────────────────────────────────────────── */

  const clouds = [];
  {
    const rng = seededRandom(2024);
    for (let i = 0; i < 8; i++) {
      clouds.push({
        x: rng() * (VIEW_W + 180) - 40,
        y: 62 + rng() * 360,
        s: 0.55 + rng() * 0.75,
        speed: 5 + rng() * 13,
        seed: rng() * 100,
        alpha: 0.62 + rng() * 0.3
      });
    }
    clouds.sort((a, b) => a.s - b.s);
  }

  function buildSkyline(opts) {
    const rng = seededRandom(opts.seed);
    const buildings = [];
    let x = 0;
    let guard = 0;
    while (x < opts.tileW && guard++ < 80) {
      let w = Math.round(opts.minW + rng() * (opts.maxW - opts.minW));
      if (x + w > opts.tileW - opts.minW * 0.55) w = opts.tileW - x;
      if (w < 12) break;
      const h = Math.round(opts.minH + rng() * (opts.maxH - opts.minH));
      const roofRoll = rng();
      const shade = rng();
      const wins = [];
      if (opts.windows) {
        const { cellW, cellH, gapX, gapY, marginX, marginTop } = opts.windows;
        const cols = Math.max(1, Math.floor((w - marginX * 2 + gapX) / (cellW + gapX)));
        const rows = Math.max(1, Math.floor((h - marginTop - 8 + gapY) / (cellH + gapY)));
        const gridW = cols * cellW + (cols - 1) * gapX;
        const left = Math.round((w - gridW) / 2);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            wins.push({
              x: left + c * (cellW + gapX),
              y: marginTop + r * (cellH + gapY),
              w: cellW,
              h: cellH,
              lit: rng() < 0.46
            });
          }
        }
      }
      buildings.push({ x, w, h, roof: roofRoll, shade, wins });
      x += w;
    }
    return { tileW: opts.tileW, buildings, windows: !!opts.windows };
  }

  const farSkyline = buildSkyline({
    seed: 11, tileW: 680, minH: 66, maxH: 188, minW: 34, maxW: 78
  });

  const midSkyline = buildSkyline({
    seed: 47, tileW: 620, minH: 46, maxH: 138, minW: 44, maxW: 86,
    windows: { cellW: 8, cellH: 11, gapX: 5, gapY: 7, marginX: 7, marginTop: 13 }
  });

  const stars = [];
  {
    const rng = seededRandom(909);
    for (let i = 0; i < 86; i++) {
      stars.push({
        x: rng() * VIEW_W,
        y: 14 + rng() * 430,
        r: 0.7 + rng() * 1.5,
        phase: rng() * TAU,
        speed: 1.1 + rng() * 1.8
      });
    }
  }

  /* ────────────────────────────────────────────────────────────
     Состояние игры
     ──────────────────────────────────────────────────────────── */

  const storedBest = parseInt(storageGet(STORAGE_BEST, '0'), 10);

  const state = {
    mode: 'ready',
    score: 0,
    best: Number.isFinite(storedBest) && storedBest > 0 ? storedBest : 0,
    bestAtStart: 0,
    newBest: false,
    time: 0,
    scrollX: 0,
    speed: BASE_SPEED,
    gap: BASE_GAP,
    obstacles: [],
    particles: [],
    nextId: 1,
    lastGapCenter: 332,
    drone: null,
    pointerHeld: false,
    keyHeld: false,
    lastThrust: false,
    thrustAcc: 0,
    deathTimer: 0,
    landed: false,
    landedTime: 0,
    spin: 0,
    shake: 0,
    flash: 0,
    gameoverAt: 0
  };

  let pixelScale = 1;
  let lastFrame = 0;
  const activePointers = new Set();

  const clampDelta = (dt) => clamp(dt, 0, 1 / 24);

  const overlays = {
    ready: ui.readyOverlay,
    paused: ui.pauseOverlay,
    gameover: ui.gameoverOverlay
  };

  function showOverlay(name) {
    for (const key of Object.keys(overlays)) {
      const el = overlays[key];
      const on = key === name;
      el.classList.toggle('is-visible', on);
      el.setAttribute('aria-hidden', on ? 'false' : 'true');
    }
  }

  function setMode(mode) {
    state.mode = mode;
    shell.dataset.state = mode;
    const paused = mode === 'paused';
    ui.pauseBtn.setAttribute('aria-label', paused ? 'Продолжить' : 'Пауза');
    ui.pauseBtn.title = paused ? 'Продолжить (P)' : 'Пауза (P)';
  }

  function makeDrone() {
    return {
      x: DRONE_X,
      y: 350,
      vy: 0,
      vx: 0,
      rot: 0,
      rotorPhase: 0
    };
  }

  state.drone = makeDrone();

  /* ────────────────────────────────────────────────────────────
     Логика полёта
     ──────────────────────────────────────────────────────────── */

  function resetRunObjects() {
    state.frozen = false;
    state.score = 0;
    state.speed = BASE_SPEED;
    state.gap = BASE_GAP;
    state.obstacles = [];
    state.particles = [];
    state.nextId = 1;
    state.lastGapCenter = 332;
    state.thrustAcc = 0;
    state.deathTimer = 0;
    state.landed = false;
    state.landedTime = 0;
    state.spin = 0;
    state.shake = 0;
    state.flash = 0;
    state.newBest = false;
    state.drone = makeDrone();
    state.drone.rotorPhase = 0;
  }

  function paintScore(pop) {
    ui.hudScore.textContent = String(state.score);
    ui.hudBest.textContent = String(Math.max(state.best, state.score));
    if (pop && !reducedMotion && typeof ui.hudScore.animate === 'function') {
      ui.hudScore.animate(
        [
          { transform: 'scale(1)', filter: 'brightness(1)' },
          { transform: 'scale(1.32)', filter: 'brightness(1.35)' },
          { transform: 'scale(1)', filter: 'brightness(1)' }
        ],
        { duration: 280, easing: 'cubic-bezier(.2,1.5,.4,1)' }
      );
    }
  }

  function startGame() {
    sound.init();
    resetRunObjects();
    state.bestAtStart = state.best;
    state.drone.y = 348;
    state.drone.vy = 0;
    state.drone.rot = -0.06;
    state.lastThrust = false;
    state.gameoverAt = 0;

    spawnObstacle(VIEW_W + 55, 332, state.gap, true);

    setMode('playing');
    showOverlay(null);
    paintScore(false);
    sound.startRotor();
    sound.startJingle();
    lastFrame = performance.now();
  }

  function pauseGame() {
    if (state.mode !== 'playing') return;
    activePointers.clear();
    state.pointerHeld = false;
    state.keyHeld = false;
    state.lastThrust = false;
    state.thrustAcc = 0;
    sound.setThrust(false);
    sound.stopRotor();
    setMode('paused');
    showOverlay('paused');
    sound.blip(520, 380, 0.08);
  }

  function resumeGame() {
    if (state.mode !== 'paused') return;
    sound.init();
    setMode('playing');
    showOverlay(null);
    state.lastThrust = false;
    if (!reducedMotion) state.particles.push(makeRing(state.drone.x, state.drone.y, [105, 240, 255], 10, 220, 0.28));
    sound.startRotor();
    sound.blip(420, 700, 0.09);
    lastFrame = performance.now();
  }

  function restartFromPause() {
    showOverlay(null);
    startGame();
  }

  function medalForScore(score) {
    for (const medal of MEDALS) {
      if (score >= medal.min) return medal;
    }
    return MEDALS[MEDALS.length - 1];
  }

  function resultMessage(score, newBest, best) {
    const toBronze = 5 - score;
    const pointsWord = (n) => plural(n, ['очко', 'очка', 'очков']);
    if (newBest && score >= 5) return 'Отличный заход! Рекорд обновлён.';
    if (newBest) return 'Рекорд есть! Теперь — до первой медали.';
    if (score === 0) return 'Первые башни — самые коварные. Попробуй ещё!';
    if (score < 5) return `Совсем чуть-чуть до бронзы — осталось ${toBronze} ${pointsWord(toBronze)}.`;
    if (score < best) return `Ещё немного — и рекорд ${best} падёт.`;
    return 'Ровный полёт! Попробуй продержаться дольше.';
  }

  function finishGameOver() {
    if (state.mode !== 'dying') return;
    state.newBest = state.score > state.bestAtStart && state.score > 0;
    if (state.score > state.best) {
      state.best = state.score;
      storageSet(STORAGE_BEST, state.best);
    }

    const medal = medalForScore(state.score);
    ui.finalScore.textContent = String(state.score);
    ui.finalBest.textContent = String(state.best);
    ui.recordBadge.hidden = !state.newBest;
    ui.medalToken.dataset.medal = medal.id;
    ui.medalName.textContent = medal.name;
    ui.resultMessage.textContent = resultMessage(state.score, state.newBest, state.best);
    ui.readyBest.textContent = String(state.best);

    paintScore(false);
    state.gameoverAt = performance.now();
    setMode('gameover');
    showOverlay('gameover');
    sound.gameOver();
  }

  function spawnObstacle(x, forcedCenter, gap, first = false) {
    const half = gap / 2;
    const minCenter = EDGE_MARGIN_TOP + half;
    const maxCenter = GROUND_Y - EDGE_MARGIN_BOTTOM - half;
    let center;

    if (typeof forcedCenter === 'number') {
      center = forcedCenter;
    } else {
      const previous = state.lastGapCenter;
      let delta = rand(-108, 108);
      if (Math.abs(delta) < 34) delta = (delta < 0 ? -1 : 1) * rand(60, 96);
      center = previous + delta;
      if (center < minCenter || center > maxCenter) {
        center = clamp(center, minCenter, maxCenter);
        if (Math.abs(center - previous) < 24) {
          center = clamp(previous + (previous > (minCenter + maxCenter) / 2 ? -78 : 78), minCenter, maxCenter);
        }
      }
    }
    center = clamp(center, minCenter, maxCenter);
    state.lastGapCenter = center;

    state.obstacles.push({
      id: state.nextId++,
      x,
      gapTop: center - half,
      gapBottom: center + half,
      center,
      gap,
      passed: false,
      seed: first ? 3.17 : Math.random() * 1000
    });
  }

  function ensureNextObstacle() {
    const spacing = state.speed * SPACING_TIME;
    const last = state.obstacles[state.obstacles.length - 1];
    if (!last) {
      spawnObstacle(VIEW_W + 55, 332, state.gap, true);
      return;
    }
    if (last.x + spacing <= VIEW_W + 0.5) {
      spawnObstacle(last.x + spacing, null, state.gap);
    }
  }

  function addPoint(obstacle) {
    state.score += 1;
    state.speed = Math.min(MAX_SPEED, BASE_SPEED + state.score * 2.6);
    state.gap = Math.max(MIN_GAP, BASE_GAP - state.score * 1.8);
    paintScore(true);
    sound.point(state.score);
    if (!reducedMotion) burstScore(obstacle);
  }

  function circleHitsRect(cx, cy, r, x, y, w, h) {
    const nx = clamp(cx, x, x + w);
    const ny = clamp(cy, y, y + h);
    const dx = cx - nx;
    const dy = cy - ny;
    return dx * dx + dy * dy < r * r;
  }

  function hitsObstacle(o, x, y) {
    const left = o.x;
    const right = o.x + TOWER_W;
    const capLeft = left - CAP_OVERHANG;
    const capWidth = TOWER_W + CAP_OVERHANG * 2;
    return (
      circleHitsRect(x, y, HIT_R, left, -100, TOWER_W, o.gapTop - CAP_H + 100) ||
      circleHitsRect(x, y, HIT_R, capLeft, o.gapTop - CAP_H, capWidth, CAP_H) ||
      circleHitsRect(x, y, HIT_R, capLeft, o.gapBottom, capWidth, CAP_H) ||
      circleHitsRect(x, y, HIT_R, left, o.gapBottom + CAP_H, TOWER_W, GROUND_Y - (o.gapBottom + CAP_H) + 40)
    );
  }

  function crash(reason) {
    if (state.mode !== 'playing') return;
    const d = state.drone;

    state.deathTimer = 0;
    state.landed = false;
    state.landedTime = 0;
    state.spin = rand(4.4, 6.6) * (Math.random() < 0.5 ? -1 : 1);
    state.shake = reducedMotion ? 3 : 13;
    state.flash = reducedMotion ? 0.35 : 1;

    if (reason === 'ground') {
      d.vy = -265;
      d.vx = 0;
    } else {
      d.vy = clamp(Math.min(d.vy, -200), -285, -190);
      d.vx = -46;
    }

    activePointers.clear();
    state.pointerHeld = false;
    state.keyHeld = false;
    state.lastThrust = false;
    state.thrustAcc = 0;

    sound.setThrust(false);
    sound.stopRotor();
    sound.crash();
    if (!reducedMotion) burstExplosion(d.x, d.y);

    setMode('dying');
  }

  /* ────────────────────────────────────────────────────────────
     Частицы
     ──────────────────────────────────────────────────────────── */

  const SPARK_COLORS = ['#ffd166', '#ff8a3d', '#6cf3ff', '#ffffff', '#ff5d5d'];

  function pushParticle(p) {
    if (state.particles.length > 260) state.particles.shift();
    state.particles.push(p);
  }

  function makeRing(x, y, color, size, grow, life) {
    return { type: 'ring', x, y, vx: 0, vy: 0, size, grow, life, maxLife: life, color, layer: 'front' };
  }

  function spawnThrustPuff() {
    const d = state.drone;
    const localX = Math.random() < 0.5 ? -21 : 25;
    const localY = 17 + Math.random() * 3;
    const cos = Math.cos(d.rot);
    const sin = Math.sin(d.rot);
    const cyan = Math.random() < 0.28;
    const life = rand(0.32, 0.55);
    pushParticle({
      type: 'puff',
      x: d.x + localX * cos - localY * sin + rand(-5, 5),
      y: d.y + localX * sin + localY * cos + rand(-2, 2),
      vx: rand(-92, -26),
      vy: rand(70, 165),
      size: rand(2.2, 4.2),
      grow: rand(8, 14),
      life,
      maxLife: life,
      drag: 1.9,
      color: cyan ? 'rgba(160,242,255,1)' : 'rgba(255,255,255,1)',
      alpha: cyan ? 0.55 : 0.5,
      layer: 'back'
    });
  }

  function burstScore(obstacle) {
    const cx = state.drone.x + 10;
    const cy = obstacle.center;
    const colors = ['#ffe08a', '#ffffff', '#69f0ff'];
    for (let i = 0; i < 9; i++) {
      const a = rand(0, TAU);
      const sp = rand(30, 110);
      const life = rand(0.36, 0.58);
      pushParticle({
        type: 'dot',
        x: cx + rand(-5, 5),
        y: cy + rand(-10, 10),
        vx: Math.cos(a) * sp - 30,
        vy: Math.sin(a) * sp,
        size: rand(1.6, 3.2),
        grow: -2,
        gravity: 60,
        life,
        maxLife: life,
        drag: 1.4,
        color: colors[i % colors.length],
        alpha: 0.95,
        layer: 'front'
      });
    }
  }

  function burstExplosion(x, y) {
    pushParticle(makeRing(x, y, '#ffe6b0', 10, 330, 0.34));
    pushParticle(makeRing(x, y, '#69f0ff', 4, 190, 0.26));

    for (let i = 0; i < 36; i++) {
      const a = rand(0, TAU);
      const sp = rand(70, 360);
      const life = rand(0.42, 1.0);
      pushParticle({
        type: 'spark',
        x: x + rand(-8, 8),
        y: y + rand(-8, 8),
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 50,
        size: rand(1.4, 3.1),
        gravity: 520,
        drag: 1.1,
        life,
        maxLife: life,
        color: SPARK_COLORS[i % SPARK_COLORS.length],
        alpha: 1,
        layer: 'front'
      });
    }

    for (let i = 0; i < 11; i++) {
      const life = rand(0.45, 0.9);
      pushParticle({
        type: 'smoke',
        x: x + rand(-12, 12),
        y: y + rand(-10, 10),
        vx: rand(-70, 55),
        vy: rand(-95, -15),
        size: rand(5, 9),
        grow: rand(16, 28),
        drag: 1.3,
        life,
        maxLife: life,
        color: i % 3 === 0 ? 'rgba(255,150,90,1)' : 'rgba(45,52,72,1)',
        alpha: i % 3 === 0 ? 0.45 : 0.5,
        layer: 'back'
      });
    }
  }

  function burstDust(x, y) {
    for (let i = 0; i < 14; i++) {
      const life = rand(0.4, 0.75);
      pushParticle({
        type: 'smoke',
        x: x + rand(-16, 16),
        y: y - rand(0, 6),
        vx: rand(-120, 120),
        vy: rand(-75, -15),
        size: rand(3.5, 6.5),
        grow: rand(12, 24),
        drag: 2.1,
        life,
        maxLife: life,
        color: 'rgba(226,232,240,1)',
        alpha: 0.38,
        layer: 'back'
      });
    }
  }

  function updateParticles(dt) {
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        state.particles.splice(i, 1);
        continue;
      }
      if (p.drag) {
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vy *= k;
      }
      if (p.gravity) p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.grow) p.size = Math.max(0.1, p.size + p.grow * dt);
    }
  }

  /* ────────────────────────────────────────────────────────────
     Обновление состояний
     ──────────────────────────────────────────────────────────── */

  function updateClouds(dt, speedFactor) {
    for (const c of clouds) {
      c.x -= (c.speed + speedFactor) * dt;
      if (c.x < -150) {
        c.x = VIEW_W + rand(50, 170);
        c.y = 62 + Math.random() * 360;
      }
    }
  }

  function updateReady(dt) {
    state.scrollX += 26 * dt;
    state.drone.rotorPhase += (22 + Math.sin(state.time * 2.2) * 2.5) * dt;
    updateClouds(dt, 4);
  }

  function updatePlaying(dt) {
    const d = state.drone;
    const holding = state.pointerHeld || state.keyHeld;

    if (holding !== state.lastThrust) {
      state.lastThrust = holding;
      sound.setThrust(holding);
    }

    if (holding) {
      d.vy = Math.max(MAX_RISE, d.vy + THRUST_NET * dt);
      d.rotorPhase += 58 * dt;
      state.thrustAcc += dt * 36;
      while (state.thrustAcc >= 1) {
        state.thrustAcc -= 1;
        if (!reducedMotion) spawnThrustPuff();
      }
    } else {
      d.vy = Math.min(MAX_FALL, d.vy + GRAVITY * dt);
      d.rotorPhase += 33 * dt;
      state.thrustAcc = 0;
    }

    d.y += d.vy * dt;
    if (d.y < HIT_R + 5) {
      d.y = HIT_R + 5;
      if (d.vy < 0) d.vy = 0;
    }

    const targetRot = clamp(d.vy / 560, -0.4, 0.56) + (holding ? -0.05 : 0);
    d.rot += (targetRot - d.rot) * (1 - Math.exp(-9 * dt));

    state.scrollX += state.speed * dt;

    for (const o of state.obstacles) o.x -= state.speed * dt;

    // Очки и уборка пройденных башен
    for (const o of state.obstacles) {
      if (!o.passed && o.x + TOWER_W + CAP_OVERHANG < d.x) {
        o.passed = true;
        addPoint(o);
      }
    }
    while (state.obstacles.length && state.obstacles[0].x + TOWER_W + CAP_OVERHANG < -40) {
      state.obstacles.shift();
    }

    ensureNextObstacle();

    // Столкновения
    if (d.y + HIT_R >= GROUND_Y) {
      d.y = GROUND_Y - HIT_R;
      crash('ground');
      return;
    }
    for (const o of state.obstacles) {
      if (hitsObstacle(o, d.x, d.y)) {
        crash('tower');
        return;
      }
    }

    updateClouds(dt, state.speed * 0.035);
    updateParticles(dt);

    state.shake *= Math.exp(-10 * dt);
    if (state.shake < 0.05) state.shake = 0;
    state.flash = Math.max(0, state.flash - dt * 3.2);
  }

  function updateDying(dt) {
    state.deathTimer += dt;
    const d = state.drone;

    if (!state.landed) {
      d.vy = Math.min(MAX_FALL * 1.15, d.vy + GRAVITY * 1.04 * dt);
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.rot += state.spin * dt;
      d.x = Math.max(d.x, 36);
      if (d.y + 15 >= GROUND_Y) {
        d.y = GROUND_Y - 15;
        state.landed = true;
        state.landedTime = 0;
        state.shake = reducedMotion ? 2 : 8;
        if (!reducedMotion) burstDust(d.x, GROUND_Y);
      }
    } else {
      state.landedTime += dt;
      const settle = Math.round(d.rot / (Math.PI / 2)) * (Math.PI / 2);
      d.rot += (settle - d.rot) * (1 - Math.exp(-9 * dt));
    }

    if (state.landed && state.landedTime > 0.42) {
      finishGameOver();
      return;
    }
    if (state.deathTimer > 2.1) {
      finishGameOver();
      return;
    }

    updateClouds(dt, 8);
    updateParticles(dt);
    state.shake *= Math.exp(-8 * dt);
    if (state.shake < 0.05) state.shake = 0;
    state.flash = Math.max(0, state.flash - dt * 2.6);
  }

  function updateGameOver(dt) {
    updateClouds(dt, 6);
    updateParticles(dt);
    state.shake *= Math.exp(-8 * dt);
    if (state.shake < 0.05) state.shake = 0;
    state.flash = Math.max(0, state.flash - dt * 2.6);
    const d = state.drone;
    const settle = Math.round(d.rot / (Math.PI / 2)) * (Math.PI / 2);
    d.rot += (settle - d.rot) * (1 - Math.exp(-9 * dt));
  }

  /* ────────────────────────────────────────────────────────────
     Отрисовка: фон
     ──────────────────────────────────────────────────────────── */

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(1, Math.round(VIEW_W * dpr));
    const h = Math.max(1, Math.round(VIEW_H * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    pixelScale = canvas.width / VIEW_W;
  }

  function roundRectPath(c, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
    c.beginPath();
    c.moveTo(x + rad, y);
    c.lineTo(x + w - rad, y);
    c.arcTo(x + w, y, x + w, y + rad, rad);
    c.lineTo(x + w, y + h - rad);
    c.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    c.lineTo(x + rad, y + h);
    c.arcTo(x, y + h, x, y + h - rad, rad);
    c.lineTo(x, y + rad);
    c.arcTo(x, y, x + rad, y, rad);
    c.closePath();
  }

  function rr(x, y, w, h, r) {
    roundRectPath(ctx, x, y, w, h, r);
  }

  function fillCircle(x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  function drawLight(x, y, r, color, alpha) {
    const a = clamp(alpha, 0, 1);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.2 * a;
    fillCircle(x, y, r * 2.7);
    ctx.globalAlpha = a;
    fillCircle(x, y, r);
    ctx.globalAlpha = 1;
  }

  function drawSky(p) {
    const g = ctx.createLinearGradient(0, 0, 0, GROUND_Y + 30);
    g.addColorStop(0, css(p.skyTop));
    g.addColorStop(0.52, css(p.skyMid));
    g.addColorStop(1, css(p.skyBot));
    ctx.fillStyle = g;
    ctx.fillRect(-60, -60, VIEW_W + 120, VIEW_H + 120);
  }

  function drawStars(p) {
    if (p.stars < 0.02) return;
    const t = state.time;
    for (const s of stars) {
      const twinkle = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
      const alpha = p.stars * twinkle;
      if (alpha < 0.03) continue;
      ctx.fillStyle = `rgba(235,244,255,${alpha.toFixed(3)})`;
      fillCircle(s.x, s.y, s.r);
    }
  }

  function drawSun(p) {
    const x = 370;
    const y = 152;
    const r = 42;
    const t = state.time;
    const breathe = 1 + Math.sin(t * 0.55) * 0.03;

    const halo = ctx.createRadialGradient(x, y, r * 0.4, x, y, 215 * breathe);
    halo.addColorStop(0, css(p.haze, 0.58));
    halo.addColorStop(0.36, css(p.haze, 0.24));
    halo.addColorStop(1, css(p.haze, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, 215, 0, TAU);
    ctx.fill();

    const disc = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, 3, x, y, r * 1.15);
    disc.addColorStop(0, css(mix(p.glow, [255, 255, 255], 0.5)));
    disc.addColorStop(1, css(p.glow));
    ctx.fillStyle = disc;
    fillCircle(x, y, r);

    if (p.stars > 0.2) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.clip();
      ctx.fillStyle = `rgba(96,118,168,${(0.11 * p.stars).toFixed(3)})`;
      fillCircle(x - 13, y - 9, 9);
      fillCircle(x + 14, y + 11, 12);
      fillCircle(x + 2, y - 22, 5);
      fillCircle(x - 20, y + 16, 6);
      ctx.restore();
    }

    // Тонкие перистые полосы у горизонта
    ctx.fillStyle = css(p.cloud, 0.16);
    rr(140, 210, 250, 4, 2); ctx.fill();
    rr(40, 228, 170, 3, 1.5); ctx.fill();
    rr(286, 236, 150, 3, 1.5); ctx.fill();
  }

  function paintCloudShape(color, alpha) {
    ctx.fillStyle = css(color, alpha);
    roundRectPath(ctx, -56, -6, 112, 26, 13); ctx.fill();
    fillCircle(-35, -5, 17);
    fillCircle(-8, -17, 24);
    fillCircle(20, -10, 21);
    fillCircle(42, 1, 15);
  }

  function drawClouds(p) {
    for (const c of clouds) {
      if (c.x < -160 || c.x > VIEW_W + 170) continue;
      const alpha = clamp(c.alpha * (1 - p.stars * 0.25), 0.2, 1);
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(c.s, c.s);
      ctx.translate(0, 6);
      paintCloudShape(p.cloudShade, alpha * 0.72);
      ctx.translate(0, -6);
      paintCloudShape(p.cloud, alpha);
      ctx.restore();
    }
  }

  function drawSkyline(layer, p, factor, isFar) {
    const tileW = layer.tileW;
    const offset = -(((state.scrollX * factor) % tileW) + tileW) % tileW;

    for (let tile = 0; tile <= 1; tile++) {
      const bx = offset + tile * tileW;
      if (bx > VIEW_W + 20 || bx + tileW < -20) continue;

      for (const b of layer.buildings) {
        const x = bx + b.x;
        if (x + b.w < -12 || x > VIEW_W + 12) continue;
        const top = GROUND_Y - b.h;
        const baseColor = isFar ? p.far : p.mid;
        ctx.fillStyle = css(baseColor, isFar ? 0.8 + b.shade * 0.16 : 0.97);
        ctx.fillRect(x, top, b.w + 0.5, b.h + 6);

        // Силуэты крыш
        if (b.roof < 0.24) {
          ctx.fillRect(x + b.w * 0.5 - 1, top - 22 + b.shade * 8, 2, 24);
          ctx.fillRect(x + b.w * 0.5 - 5, top - 11, 10, 11);
        } else if (b.roof < 0.46) {
          ctx.fillRect(x + b.w * 0.18, top - 8, b.w * 0.58, 9);
          ctx.fillRect(x + b.w * 0.32, top - 13, b.w * 0.26, 6);
        } else if (b.roof < 0.62) {
          ctx.beginPath();
          ctx.moveTo(x + b.w * 0.5, top - 21);
          ctx.lineTo(x + b.w * 0.5 + 7, top + 1);
          ctx.lineTo(x + b.w * 0.5 - 7, top + 1);
          ctx.closePath();
          ctx.fill();
        } else if (b.roof < 0.8) {
          ctx.fillStyle = css(baseColor, isFar ? 0.68 + b.shade * 0.16 : 0.8);
          ctx.fillRect(x + b.w * 0.62, top - 9, 13, 8);
          ctx.fillRect(x + b.w * 0.64, top - 2, 2, 3);
          ctx.fillRect(x + b.w * 0.62 + 9, top - 2, 2, 3);
        }

        if (layer.windows && b.wins.length) {
          // Тёмные стёкла
          ctx.fillStyle = `rgba(5,12,28,${(0.16 + p.stars * 0.12).toFixed(3)})`;
          ctx.beginPath();
          for (const w of b.wins) {
            if (!w.lit) ctx.rect(x + w.x, top + w.y, w.w, w.h);
          }
          ctx.fill();

          // Светящиеся окна
          ctx.fillStyle = css(p.midWin, isFar ? 0.2 + p.stars * 0.5 : 0.34 + p.stars * 0.56);
          ctx.beginPath();
          for (const w of b.wins) {
            if (w.lit) ctx.rect(x + w.x, top + w.y, w.w, w.h);
          }
          ctx.fill();
        }
      }
    }
  }

  function drawGround(p) {
    const g = ctx.createLinearGradient(0, GROUND_Y, 0, VIEW_H);
    g.addColorStop(0, css(p.groundTop));
    g.addColorStop(1, css(p.groundBottom));
    ctx.fillStyle = g;
    ctx.fillRect(-60, GROUND_Y, VIEW_W + 120, VIEW_H - GROUND_Y + 60);

    // Кромка и свечение
    ctx.fillStyle = css(p.stripe, 0.9);
    ctx.fillRect(-60, GROUND_Y - 1.5, VIEW_W + 120, 3);
    ctx.fillStyle = css(p.stripe, 0.14);
    ctx.fillRect(-60, GROUND_Y + 1.5, VIEW_W + 120, 7);

    // Бегущие огни
    const lightGap = 72;
    const lightOff = -(((state.scrollX % lightGap) + lightGap) % lightGap);
    ctx.fillStyle = css(p.stripe, 0.85);
    for (let x = lightOff - lightGap; x < VIEW_W + lightGap; x += lightGap) {
      fillCircle(x + 18, GROUND_Y + 15, 2.2);
    }

    // Разметка
    const lane = (gap, len, y, h, alpha, factor) => {
      ctx.fillStyle = css(p.stripe, alpha);
      const off = -((((state.scrollX * factor) % gap) + gap) % gap);
      for (let x = off - gap; x < VIEW_W + gap; x += gap) {
        rr(x, y, len, h, h / 2);
        ctx.fill();
      }
    };
    lane(68, 34, GROUND_Y + 38, 4, 0.26, 1.12);
    lane(94, 50, GROUND_Y + 71, 3, 0.15, 0.88);

    // Нижняя тень
    const shade = ctx.createLinearGradient(0, VIEW_H - 34, 0, VIEW_H);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = shade;
    ctx.fillRect(-60, VIEW_H - 34, VIEW_W + 120, 40);
  }

  /* ────────────────────────────────────────────────────────────
     Отрисовка: башни
     ──────────────────────────────────────────────────────────── */

  function drawTowerColumn(x, yTop, yBottom, seed, p) {
    if (yBottom <= yTop) return;
    const w = TOWER_W;

    const base = ctx.createLinearGradient(x, 0, x + w, 0);
    base.addColorStop(0, css(p.towerBottom));
    base.addColorStop(0.22, css(p.towerTop));
    base.addColorStop(0.66, css(p.towerTop));
    base.addColorStop(1, css(mix(p.towerTop, p.towerBottom, 0.85)));
    ctx.fillStyle = base;
    ctx.fillRect(x, yTop, w, yBottom - yTop);

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, yTop, w, yBottom - yTop);
    ctx.clip();

    // Горизонтальные швы
    ctx.fillStyle = 'rgba(255,255,255,.055)';
    const seamStart = Math.floor(yTop / 58) * 58 + 24 + (Math.floor(seed) % 17);
    for (let sy = seamStart; sy < yBottom; sy += 58) ctx.fillRect(x, sy, w, 1.2);

    // Окна: сначала тёмные, потом светящиеся
    const rowStart = Math.floor(yTop / 24) * 24 + 9;
    ctx.fillStyle = 'rgba(3,9,22,.22)';
    ctx.beginPath();
    for (let ry = rowStart; ry < yBottom; ry += 24) {
      for (let c = 0; c < 3; c++) {
        if (ry + 12 < yTop) continue;
        ctx.rect(x + 10 + c * 21, ry, 13, 12);
      }
    }
    ctx.fill();

    ctx.fillStyle = css(p.win, 0.78);
    ctx.beginPath();
    for (let ry = rowStart; ry < yBottom; ry += 24) {
      for (let c = 0; c < 3; c++) {
        if (ry + 12 < yTop) continue;
        const rowIdx = Math.round(ry / 24);
        if (hash(rowIdx * 7.3 + c * 13.1 + seed * 3.7) > 0.36) {
          ctx.rect(x + 10 + c * 21, ry, 13, 12);
        }
      }
    }
    ctx.fill();

    // Диагональный блик стекла
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.beginPath();
    ctx.moveTo(x + 6, yTop);
    ctx.lineTo(x + 25, yTop);
    ctx.lineTo(x - 5, yBottom);
    ctx.lineTo(x - 24, yBottom);
    ctx.closePath();
    ctx.fill();

    // Боковые тени
    const sideL = ctx.createLinearGradient(x, 0, x + 16, 0);
    sideL.addColorStop(0, 'rgba(2,7,18,.34)');
    sideL.addColorStop(1, 'rgba(2,7,18,0)');
    ctx.fillStyle = sideL;
    ctx.fillRect(x, yTop, 16, yBottom - yTop);

    const sideR = ctx.createLinearGradient(x + w - 16, 0, x + w, 0);
    sideR.addColorStop(0, 'rgba(2,7,18,0)');
    sideR.addColorStop(1, 'rgba(2,7,18,.32)');
    ctx.fillStyle = sideR;
    ctx.fillRect(x + w - 16, yTop, 16, yBottom - yTop);

    // Неоновая кромка
    ctx.fillStyle = css(p.edge, 0.5);
    ctx.fillRect(x + 4, yTop, 2, yBottom - yTop);
    ctx.fillStyle = css(p.edge, 0.16);
    ctx.fillRect(x + 7, yTop, 1, yBottom - yTop);
    ctx.restore();

    ctx.strokeStyle = 'rgba(3,8,20,.35)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x + 0.5, yTop, w - 1, yBottom - yTop);
  }

  function drawCap(o, isTop, p) {
    const x = o.x - CAP_OVERHANG;
    const w = TOWER_W + CAP_OVERHANG * 2;
    const y = isTop ? o.gapTop - CAP_H : o.gapBottom;
    const t = state.time;

    // Мягкая тень на шахте
    ctx.fillStyle = 'rgba(2,7,18,.24)';
    rr(x + 3, isTop ? y - 4 : y + 4, w - 6, CAP_H, 6);
    ctx.fill();

    // Основа козырька
    const g = ctx.createLinearGradient(0, y, 0, y + CAP_H);
    if (isTop) {
      g.addColorStop(0, css(mix(p.cap, p.towerTop, 0.25)));
      g.addColorStop(1, css(p.cap));
    } else {
      g.addColorStop(0, css(mix(p.cap, [255, 255, 255], 0.14)));
      g.addColorStop(1, css(mix(p.cap, p.towerBottom, 0.3)));
    }
    rr(x, y, w, CAP_H, 6);
    ctx.fillStyle = g;
    ctx.fill();

    // Предупреждающая полоса
    const bandH = 9;
    const bandY = isTop ? y + CAP_H - bandH : y;
    ctx.save();
    rr(x, y, w, CAP_H, 6);
    ctx.clip();
    ctx.fillStyle = css(p.hazardB);
    ctx.fillRect(x, bandY, w, bandH);
    ctx.fillStyle = css(p.hazardA);
    for (let sx = x - bandH - 4; sx < x + w + bandH; sx += 16) {
      ctx.beginPath();
      ctx.moveTo(sx, bandY + bandH);
      ctx.lineTo(sx + 8, bandY + bandH);
      ctx.lineTo(sx + 8 + bandH, bandY);
      ctx.lineTo(sx + bandH, bandY);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,.14)';
    ctx.fillRect(x, isTop ? y : y + CAP_H - 2.5, w, 2.5);
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    ctx.fillRect(x, isTop ? y + CAP_H - 2 : y + bandH - 1, w, 1.2);
    ctx.restore();

    // Обводка
    rr(x + 0.75, y + 0.75, w - 1.5, CAP_H - 1.5, 5.5);
    ctx.strokeStyle = css(p.edge, 0.6);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Габаритные огни
    const ly = isTop ? y + 6 : y + CAP_H - 6;
    const pulse = 0.62 + 0.38 * Math.sin(t * 4.2 + o.id * 1.9);
    drawLight(x + 12, ly, 2.3, '#ff5d5d', 0.55 + 0.45 * pulse);
    drawLight(x + w - 12, ly, 2.3, '#6cf3ff', 0.55 + 0.45 * (1 - pulse));
  }

  function drawObstacles(p) {
    for (const o of state.obstacles) {
      if (o.x > VIEW_W + 30 || o.x + TOWER_W < -30) continue;
      drawTowerColumn(o.x, -60, o.gapTop - CAP_H + 1, o.seed, p);
      drawTowerColumn(o.x, o.gapBottom + CAP_H - 1, GROUND_Y + 1, o.seed + 11.3, p);
      drawCap(o, true, p);
      drawCap(o, false, p);
    }
  }

  /* ────────────────────────────────────────────────────────────
     Отрисовка: квадрокоптер
     ──────────────────────────────────────────────────────────── */

  function drawRotor(hx, hy, radius, phase, power, near, ledColor) {
    ctx.save();
    ctx.translate(hx, hy);
    const blur = clamp(power, 0, 1);

    // Размытый диск винта
    ctx.fillStyle = `rgba(214,238,255,${(0.05 + 0.18 * blur).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(0, -1, radius, 4.4, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,255,255,${(0.14 + 0.24 * blur).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, -1, radius, 4.4, 0, 0, TAU);
    ctx.stroke();

    // Лопасти
    const c = Math.cos(phase);
    const s = Math.sin(phase);
    const len = Math.max(3.2, radius * Math.abs(c));
    const skew = s * 3.4;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.95 - 0.38 * blur;
    ctx.strokeStyle = near ? '#eef4fb' : '#c2cfdf';
    ctx.lineWidth = near ? 3.1 : 2.5;
    ctx.beginPath();
    ctx.moveTo(-len, skew);
    ctx.lineTo(len, -skew);
    ctx.stroke();

    ctx.globalAlpha *= 0.55;
    const len2 = Math.max(2.4, radius * Math.abs(Math.sin(phase + 0.8)));
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(-len2, -skew * 0.7);
    ctx.lineTo(len2, skew * 0.7);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Мотор
    ctx.fillStyle = near ? '#1c293c' : '#33445c';
    rr(-5.6, -3.6, 11.2, 7.6, 3.8);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.2)';
    rr(-3.8, -2.7, 7.6, 2.2, 1.1);
    ctx.fill();

    // Светодиод на моторе
    ctx.fillStyle = ledColor;
    ctx.globalAlpha = 0.9;
    fillCircle(0, 1.2, 1.2);
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function drawDrone(p) {
    const d = state.drone;
    const t = state.time;
    const mode = state.mode;
    let x = d.x;
    let y = d.y;
    let rot = d.rot;
    let power = 0.2;

    if (mode === 'ready') {
      x = DRONE_X + 4 + Math.sin(t * 1.25) * 5;
      y = 350 + Math.sin(t * 2.05) * 7;
      rot = -0.03 + Math.sin(t * 1.65) * 0.04;
      power = 0.36;
    } else if (mode === 'playing') {
      power = (state.pointerHeld || state.keyHeld) ? 1 : 0.2;
    } else if (mode === 'dying') {
      power = 0.05;
    } else if (mode === 'gameover') {
      power = 0;
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);

    // Лёгкий световой конус от носового прожектора
    if (mode === 'playing' || mode === 'ready') {
      const beamAlpha = 0.035 + p.stars * 0.135;
      const beam = ctx.createLinearGradient(24, 0, 104, 0);
      beam.addColorStop(0, `rgba(150,244,255,${beamAlpha.toFixed(3)})`);
      beam.addColorStop(1, 'rgba(150,244,255,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(22, -2);
      ctx.lineTo(108, -25);
      ctx.lineTo(108, 33);
      ctx.lineTo(22, 7);
      ctx.closePath();
      ctx.fill();
    }

    const phase = d.rotorPhase;

    // Дальние лучи рамы
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#3c4c64';
    ctx.lineWidth = 4.4;
    ctx.beginPath();
    ctx.moveTo(-7, -6); ctx.lineTo(-28, -14);
    ctx.moveTo(6, -6); ctx.lineTo(32, -12);
    ctx.stroke();

    // Дальние винты
    drawRotor(-28, -14, 20, phase + 0.6, power, false, '#ff8a4c');
    drawRotor(32, -12, 21, phase + 1.4, power, false, '#69f0ff');

    // Ближние лучи рамы
    ctx.strokeStyle = '#1d293c';
    ctx.lineWidth = 5.6;
    ctx.beginPath();
    ctx.moveTo(-4, 7); ctx.lineTo(-25, 14);
    ctx.moveTo(8, 7); ctx.lineTo(30, 13);
    ctx.stroke();
    ctx.strokeStyle = '#44556f';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-5, 5.6); ctx.lineTo(-25, 12.6);
    ctx.moveTo(7, 5.6); ctx.lineTo(30, 11.6);
    ctx.stroke();

    // Шасси
    ctx.strokeStyle = '#1b2638';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(-6, 14); ctx.lineTo(-9, 23);
    ctx.moveTo(17, 14); ctx.lineTo(14, 23);
    ctx.moveTo(-17, 23); ctx.lineTo(22, 23);
    ctx.stroke();
    ctx.fillStyle = '#ff9a4a';
    fillCircle(-17, 23, 2.2);
    fillCircle(22, 23, 2.2);

    // Тень корпуса
    ctx.save();
    ctx.shadowColor = 'rgba(4,10,22,.35)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 5;
    rr(-20, -13, 45, 27, 13.5);
    ctx.fillStyle = '#e9eef5';
    ctx.fill();
    ctx.restore();

    // Корпус с цветовыми блоками
    ctx.save();
    rr(-20, -13, 45, 27, 13.5);
    ctx.clip();

    const bodyGrad = ctx.createLinearGradient(0, -13, 0, 14);
    bodyGrad.addColorStop(0, '#ffffff');
    bodyGrad.addColorStop(0.5, '#eef2f7');
    bodyGrad.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = bodyGrad;
    ctx.fillRect(-22, -15, 50, 31);

    // Тёмное брюхо
    const belly = ctx.createLinearGradient(0, 6, 0, 16);
    belly.addColorStop(0, '#2b3a52');
    belly.addColorStop(1, '#131e30');
    ctx.fillStyle = belly;
    ctx.fillRect(-22, 6, 50, 12);

    // Оранжевая полоса
    const stripe = ctx.createLinearGradient(-20, 0, 24, 0);
    stripe.addColorStop(0, '#ff6d3a');
    stripe.addColorStop(0.55, '#ffa53f');
    stripe.addColorStop(1, '#ffd47a');
    ctx.fillStyle = stripe;
    ctx.fillRect(-22, 1.5, 50, 4.5);
    ctx.fillStyle = 'rgba(255,255,255,.34)';
    ctx.fillRect(-22, 1.2, 50, 1);

    // Вентиляционные прорези
    ctx.fillStyle = 'rgba(255,255,255,.2)';
    for (let i = 0; i < 3; i++) {
      rr(-13 + i * 5.2, 9.6, 3.2, 1.7, 0.85);
      ctx.fill();
    }

    // Блик на белой части
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    rr(-13, -10.4, 12, 2, 1);
    ctx.fill();

    // Визор с двумя огоньками
    const visor = ctx.createLinearGradient(0, -10.5, 0, -1);
    visor.addColorStop(0, '#22395c');
    visor.addColorStop(1, '#0b1528');
    ctx.fillStyle = visor;
    rr(3, -10.5, 20, 9.5, 4.8);
    ctx.fill();
    ctx.fillStyle = '#7df5ff';
    ctx.beginPath();
    ctx.ellipse(11, -5.8, 2, 1.7, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(18.2, -5.8, 2, 1.7, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.38)';
    rr(2, -9.5, 14, 1.4, 0.7);
    ctx.fill();
    ctx.restore();

    // Контур корпуса
    rr(-20, -13, 45, 27, 13.5);
    ctx.strokeStyle = 'rgba(15,26,45,.55)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Габаритные огни
    drawLight(-16.5, -4.2, 2, '#ff5d5d', 0.62 + 0.38 * Math.sin(t * 6 + 1));
    drawLight(23.6, 3.2, 2.1, '#69f0ff', 0.85 + 0.15 * Math.sin(t * 5));

    // Камера-подвес
    ctx.fillStyle = '#1c293e';
    fillCircle(9, 15, 6.3);
    ctx.strokeStyle = 'rgba(255,255,255,.25)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(9, 15, 5.3, -2.5, -0.6);
    ctx.stroke();
    const lens = ctx.createRadialGradient(10.5, 13.6, 0.6, 9.5, 15, 4);
    lens.addColorStop(0, '#b8fbff');
    lens.addColorStop(0.45, '#46b9ee');
    lens.addColorStop(1, '#10315f');
    ctx.fillStyle = lens;
    fillCircle(9.6, 15, 3.5);
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    fillCircle(8.4, 13.8, 1);

    // Ближние винты
    drawRotor(-25, 14, 22, phase, power, true, '#ffb45c');
    drawRotor(30, 13, 23, phase + 0.9, power, true, '#69f0ff');

    ctx.restore();
  }

  /* ────────────────────────────────────────────────────────────
     Отрисовка: частицы, экранные эффекты, кадр
     ──────────────────────────────────────────────────────────── */

  function drawParticles(layer) {
    for (const pt of state.particles) {
      if ((pt.layer || 'front') !== layer) continue;
      const k = clamp(pt.life / pt.maxLife, 0, 1);

      if (pt.type === 'puff' || pt.type === 'smoke' || pt.type === 'dot') {
        const fade = pt.type === 'smoke' ? Math.min(1, k * 1.8) : k;
        ctx.globalAlpha = (pt.alpha || 1) * fade;
        ctx.fillStyle = pt.color;
        fillCircle(pt.x, pt.y, Math.max(0.1, pt.size));
      } else if (pt.type === 'spark') {
        ctx.globalAlpha = Math.min(1, k * 2.4);
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = pt.size;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(pt.x - pt.vx * 0.024, pt.y - pt.vy * 0.024);
        ctx.stroke();
      } else if (pt.type === 'ring') {
        ctx.globalAlpha = k * 0.75;
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 1 + 3 * k;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawScreenEffects() {
    const top = ctx.createLinearGradient(0, 0, 0, 150);
    top.addColorStop(0, 'rgba(4,10,26,.32)');
    top.addColorStop(1, 'rgba(4,10,26,0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, VIEW_W, 150);

    const bottom = ctx.createLinearGradient(0, VIEW_H - 150, 0, VIEW_H);
    bottom.addColorStop(0, 'rgba(4,10,26,0)');
    bottom.addColorStop(1, 'rgba(4,10,26,.3)');
    ctx.fillStyle = bottom;
    ctx.fillRect(0, VIEW_H - 150, VIEW_W, 150);

    if (state.flash > 0.01) {
      ctx.fillStyle = `rgba(255,120,86,${(state.flash * 0.25).toFixed(3)})`;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
  }

  function render() {
    const p = paletteForScore(state.mode === 'ready' ? 0 : state.score);
    ctx.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);
    ctx.globalAlpha = 1;

    ctx.save();
    if (state.shake > 0.08 && !reducedMotion) {
      ctx.translate(rand(-1, 1) * state.shake, rand(-1, 1) * state.shake);
    }

    drawSky(p);
    drawStars(p);
    drawSun(p);
    drawClouds(p);
    drawSkyline(farSkyline, p, 0.16, true);
    drawSkyline(midSkyline, p, 0.34, false);
    drawGround(p);
    drawObstacles(p);
    drawParticles('back');
    drawDrone(p);
    drawParticles('front');

    ctx.restore();
    drawScreenEffects();
  }

  /* ────────────────────────────────────────────────────────────
     Интерфейс, ввод и игровой цикл
     ──────────────────────────────────────────────────────────── */

  function updateSoundUI() {
    const on = sound.enabled;
    shell.dataset.sound = on ? 'on' : 'off';
    ui.soundBtn.setAttribute('aria-label', on ? 'Выключить звук' : 'Включить звук');
    ui.soundBtn.setAttribute('aria-pressed', String(on));
    ui.soundBtn.title = on ? 'Звук: вкл (M)' : 'Звук: выкл (M)';
  }

  function toggleSound() {
    sound.toggle();
    updateSoundUI();
  }

  function bindButton(el, action) {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      sound.init();
      action();
      if (document.activeElement === el) el.blur();
    });
  }

  function releaseInputs() {
    activePointers.clear();
    state.pointerHeld = false;
    state.keyHeld = false;
  }

  function onPointerDown(e) {
    if (e.target && e.target.closest && e.target.closest('button')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (state.mode === 'paused' || state.mode === 'dying') return;
    if (e.cancelable) e.preventDefault();
    sound.init();

    if (state.mode === 'playing') {
      try { shell.setPointerCapture(e.pointerId); } catch (err) { /* не критично */ }
      activePointers.add(e.pointerId);
      state.pointerHeld = true;
      return;
    }

    if (state.mode === 'ready') {
      try { shell.setPointerCapture(e.pointerId); } catch (err) { /* не критично */ }
      activePointers.add(e.pointerId);
      state.pointerHeld = true;
      startGame();
      return;
    }

    if (state.mode === 'gameover' && performance.now() - state.gameoverAt > 320) {
      try { shell.setPointerCapture(e.pointerId); } catch (err) { /* не критично */ }
      activePointers.add(e.pointerId);
      state.pointerHeld = true;
      startGame();
    }
  }

  function onPointerEnd(e) {
    activePointers.delete(e.pointerId);
    state.pointerHeld = activePointers.size > 0;
  }

  function onKeyDown(e) {
    const code = e.code || '';
    const key = e.key || '';
    const thrustKey =
      code === 'Space' || code === 'ArrowUp' || code === 'KeyW' ||
      key === ' ' || key === 'Spacebar' || key === 'ArrowUp' ||
      key === 'w' || key === 'W' || key === 'ц' || key === 'Ц';

    if (thrustKey) {
      const canStart = state.mode === 'ready' ||
        (state.mode === 'gameover' && performance.now() - state.gameoverAt > 320);
      const active = canStart || state.mode === 'playing';
      if (!active) return;
      e.preventDefault();
      if (e.repeat) return;
      sound.init();
      if (state.mode === 'ready') {
        state.keyHeld = true;
        startGame();
      } else if (state.mode === 'playing') {
        state.keyHeld = true;
      } else if (state.mode === 'gameover') {
        state.keyHeld = true;
        startGame();
      }
      return;
    }

    if ((code === 'Enter' || code === 'NumpadEnter' || key === 'Enter') && !e.repeat) {
      const onButton = e.target && e.target.tagName === 'BUTTON';
      if (onButton) return;
      if (state.mode === 'ready') {
        e.preventDefault();
        sound.init();
        startGame();
      } else if (state.mode === 'gameover' && performance.now() - state.gameoverAt > 320) {
        e.preventDefault();
        sound.init();
        startGame();
      } else if (state.mode === 'paused') {
        e.preventDefault();
        resumeGame();
      }
      return;
    }

    if ((code === 'KeyP' || code === 'Escape' || key === 'p' || key === 'P' || key === 'Escape' || key === 'з' || key === 'З') && !e.repeat) {
      if (state.mode === 'playing') {
        e.preventDefault();
        pauseGame();
      } else if (state.mode === 'paused') {
        e.preventDefault();
        resumeGame();
      }
      return;
    }

    if ((code === 'KeyM' || key === 'm' || key === 'M' || key === 'ь' || key === 'Ь') && !e.repeat) {
      sound.init();
      toggleSound();
    }
  }

  function onKeyUp(e) {
    const code = e.code || '';
    const key = e.key || '';
    if (
      code === 'Space' || code === 'ArrowUp' || code === 'KeyW' ||
      key === ' ' || key === 'Spacebar' || key === 'ArrowUp' ||
      key === 'w' || key === 'W' || key === 'ц' || key === 'Ц'
    ) {
      state.keyHeld = false;
    }
  }

  function onWindowLeave() {
    releaseInputs();
    if (state.mode === 'playing') pauseGame();
  }

  function bindInputs() {
    shell.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowLeave);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) onWindowLeave();
    });
    shell.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', resizeCanvas);

    bindButton(ui.playBtn, startGame);
    bindButton(ui.retryBtn, startGame);
    bindButton(ui.resumeBtn, resumeGame);
    bindButton(ui.restartBtn, restartFromPause);
    bindButton(ui.pauseBtn, () => {
      if (state.mode === 'playing') pauseGame();
      else if (state.mode === 'paused') resumeGame();
    });
    bindButton(ui.soundBtn, toggleSound);
  }

  function update(dt) {
    if (state.mode === 'paused' || state.frozen) return;
    state.time += dt;
    switch (state.mode) {
      case 'ready': updateReady(dt); break;
      case 'playing': updatePlaying(dt); break;
      case 'dying': updateDying(dt); break;
      case 'gameover': updateGameOver(dt); break;
      default: break;
    }
  }

  function frame(now) {
    const dt = clampDelta((now - lastFrame) / 1000);
    lastFrame = now;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  function init() {
    resizeCanvas();
    state.frozen = false;
    paintScore(false);
    ui.readyBest.textContent = String(state.best);
    updateSoundUI();
    showOverlay('ready');
    setMode('ready');
    bindInputs();

    lastFrame = performance.now();
    render();
    requestAnimationFrame(frame);

    // Небольшой отладочный доступ для автотестов: открывается только с ?debug
    if (new URLSearchParams(window.location.search).has('debug')) {
      window.__vintolyot = {
        state,
        startGame,
        pauseGame,
        resumeGame,
        render,
        paletteForScore,
        snapshot() {
          return {
            mode: state.mode,
            frozen: !!state.frozen,
            time: state.time,
            score: state.score,
            best: state.best,
            gap: state.gap,
            speed: state.speed,
            drone: { x: state.drone.x, y: state.drone.y, vy: state.drone.vy, rot: state.drone.rot },
            obstacles: state.obstacles.map((o) => ({ x: o.x, gapTop: o.gapTop, gapBottom: o.gapBottom, center: o.center, passed: o.passed })),
            overlays: {
              ready: ui.readyOverlay.classList.contains('is-visible'),
              paused: ui.pauseOverlay.classList.contains('is-visible'),
              gameover: ui.gameoverOverlay.classList.contains('is-visible')
            },
            hudState: shell.dataset.state,
            particles: state.particles.length
          };
        },
        preview(score = 0, y = 322) {
          state.frozen = true;
          state.score = Math.max(0, score);
          state.speed = Math.min(MAX_SPEED, BASE_SPEED + state.score * 2.6);
          state.gap = Math.max(MIN_GAP, BASE_GAP - state.score * 1.8);
          state.obstacles = [];
          state.particles = [];
          state.nextId = 1;
          state.lastGapCenter = 332;
          state.drone = makeDrone();
          state.drone.y = y;
          state.drone.rot = -0.06;
          state.drone.rotorPhase = 1.2;
          state.pointerHeld = false;
          state.keyHeld = false;
          state.lastThrust = false;
          state.flash = 0;
          state.shake = 0;
          spawnObstacle(332, 332, state.gap, true);
          spawnObstacle(332 + state.speed * SPACING_TIME, null, state.gap);
          state.mode = 'playing';
          shell.dataset.state = 'playing';
          showOverlay(null);
          paintScore(false);
          render();
        }
      };
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
