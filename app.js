/* Multiple Object Tracking (MOT) experiment
 * Phases per trial: cue -> track -> respond -> feedback
 * Positions are normalised to the unit square so the arena can resize freely.
 */
(() => {
  'use strict';

  // ---------------------------------------------------------------- config
  const SETTINGS_KEY = 'mot.settings.v1';
  const HISTORY_KEY = 'mot.history.v1';

  const DEFAULTS = {
    totalDots: 10,
    targets: 4,
    speed: 0.25,      // arena widths per second
    trackTime: 8,     // seconds
    cueTime: 2,       // seconds
    trials: 10,
    collisions: true,
    adaptive: false,
  };

  const PRESETS = {
    easy:      { totalDots: 8,  targets: 2, speed: 0.15, trackTime: 6,  cueTime: 2,   trials: 10, collisions: true, adaptive: false },
    classic:   { totalDots: 10, targets: 4, speed: 0.25, trackTime: 8,  cueTime: 2,   trials: 10, collisions: true, adaptive: false },
    hard:      { totalDots: 16, targets: 6, speed: 0.4,  trackTime: 10, cueTime: 1.5, trials: 10, collisions: true, adaptive: false },
    threshold: { totalDots: 12, targets: 4, speed: 0.2,  trackTime: 8,  cueTime: 2,   trials: 24, collisions: true, adaptive: true },
  };

  const RADIUS = 0.022;           // dot radius, fraction of arena width
  const MIN_SPAWN_GAP = RADIUS * 3.2;
  const HEADING_NOISE = 1.6;      // rad / sqrt(s): random-walk on direction
  const STAIR_STEP = 1.15;        // multiplicative step for the staircase
  const SPEED_MIN = 0.03, SPEED_MAX = 1.5;

  const COLORS = {
    dot: '#c9ced9',
    target: '#ffb547',
    selected: '#4f8cff',
    hit: '#3ecf8e',
    miss: '#ffb547',
    falseAlarm: '#ff5d5d',
  };

  // ---------------------------------------------------------------- helpers
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS };
    } catch { return { ...DEFAULTS }; }
  }
  function saveSettings(s) {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
  }
  function loadHistory() {
    try {
      const v = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch { return []; }
  }
  function saveHistory(h) {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(-100))); } catch { /* ignore */ }
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  function gaussian() {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /* Guessing-corrected estimate of how many targets were actually tracked.
   * Model: the participant tracks m of n targets perfectly and picks the
   * remaining n-m responses at random from the N-m untracked dots.
   * Expected hits = m + (n-m)^2 / (N-m). Solve for m given the observed mean.
   */
  function trackedEstimate(meanHits, n, N) {
    if (N <= n) return n;
    const f = (m) => m + ((n - m) * (n - m)) / (N - m);
    if (meanHits <= f(0)) return 0;
    if (meanHits >= n) return n;
    let lo = 0, hi = n;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (f(mid) < meanHits) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  const fmt = {
    speed: (v) => `${v.toFixed(2)} w/s`,
    secs: (v) => `${v} s`,
    pct: (v) => `${Math.round(v * 100)}%`,
  };

  // ---------------------------------------------------------------- settings form
  const form = $('#settings');
  let settings = loadSettings();

  function writeForm(s) {
    for (const [k, v] of Object.entries(s)) {
      const el = form.elements[k];
      if (!el) continue;
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
    }
    syncOutputs();
  }

  function readForm() {
    const s = {};
    for (const k of Object.keys(DEFAULTS)) {
      const el = form.elements[k];
      s[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
    }
    return s;
  }

  function syncOutputs() {
    const total = form.elements.totalDots;
    const targets = form.elements.targets;
    // targets must leave at least one distractor
    targets.max = Math.min(8, Number(total.value) - 1);
    if (Number(targets.value) > Number(targets.max)) targets.value = targets.max;

    const labels = {
      totalDots: (v) => v,
      targets: (v) => v,
      speed: (v) => fmt.speed(Number(v)),
      trackTime: (v) => fmt.secs(v),
      cueTime: (v) => fmt.secs(v),
      trials: (v) => v,
    };
    $$('output[data-for]').forEach((o) => {
      const k = o.dataset.for;
      o.textContent = labels[k](form.elements[k].value);
    });

    const current = readForm();
    $$('[data-preset]').forEach((b) => {
      const p = PRESETS[b.dataset.preset];
      const same = Object.keys(p).every((k) => p[k] === current[k]);
      b.classList.toggle('active-preset', same);
    });
  }

  form.addEventListener('input', syncOutputs);
  $$('[data-preset]').forEach((b) =>
    b.addEventListener('click', () => writeForm(PRESETS[b.dataset.preset])));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    settings = readForm();
    saveSettings(settings);
    startSession();
  });
  writeForm(settings);

  // ---------------------------------------------------------------- screens
  function show(id) {
    $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
    if (id === 'screen-game') resizeCanvas();
  }

  // ---------------------------------------------------------------- canvas
  const canvas = $('#arena');
  const ctx = canvas.getContext('2d');
  let W = 0; // canvas size in device pixels (square)

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const size = Math.max(1, Math.round(rect.width * dpr));
    if (size !== W) {
      W = size;
      canvas.width = W;
      canvas.height = W;
    }
  }
  window.addEventListener('resize', resizeCanvas);

  // ---------------------------------------------------------------- session state
  const S = {
    phase: 'idle',      // idle | cue | track | respond | feedback
    phaseTime: 0,       // seconds spent in current phase (paused when tab hidden)
    trialIndex: 0,
    dots: [],
    targetSet: new Set(),
    selected: new Set(),
    results: [],
    speed: 0.25,
    streak: 0,          // consecutive perfect trials (for staircase)
    lastDir: 0,         // last staircase direction (+1 up, -1 down)
    reversals: [],
    respondStart: 0,
    running: false,
    lastFrame: 0,
  };

  function makeDots(n) {
    const dots = [];
    const lo = RADIUS * 1.5, hi = 1 - RADIUS * 1.5;
    let attempts = 0;
    while (dots.length < n && attempts < 20000) {
      attempts++;
      const x = lo + Math.random() * (hi - lo);
      const y = lo + Math.random() * (hi - lo);
      if (dots.every((d) => Math.hypot(d.x - x, d.y - y) >= MIN_SPAWN_GAP)) {
        const a = Math.random() * Math.PI * 2;
        dots.push({ x, y, vx: Math.cos(a), vy: Math.sin(a) }); // unit direction
      }
    }
    return dots;
  }

  function startSession() {
    S.trialIndex = 0;
    S.results = [];
    S.speed = settings.speed;
    S.streak = 0;
    S.lastDir = 0;
    S.reversals = [];
    show('screen-game');
    startTrial();
    if (!S.running) {
      S.running = true;
      S.lastFrame = performance.now();
      requestAnimationFrame(frame);
    }
  }

  function startTrial() {
    S.dots = makeDots(settings.totalDots);
    S.targetSet = new Set(shuffle([...S.dots.keys()]).slice(0, settings.targets));
    S.selected.clear();
    setPhase('cue');
    updateHud();
  }

  function setPhase(p) {
    S.phase = p;
    S.phaseTime = 0;
    const el = $('#hud-phase');
    el.className = 'hud-phase ' + p;
    el.textContent = {
      cue: `Remember the ${settings.targets} highlighted dot${settings.targets > 1 ? 's' : ''}`,
      track: 'Track the targets',
      respond: 'Select the targets',
      feedback: 'Results',
    }[p] || '';
    canvas.classList.toggle('selectable', p === 'respond');
    $('#btn-submit').classList.toggle('hidden', p === 'feedback');
    $('#btn-next').classList.toggle('hidden', p !== 'feedback');
    if (p === 'respond') S.respondStart = performance.now();
    updateSelectionUi();
  }

  function updateHud() {
    $('#hud-trial').textContent = `Trial ${S.trialIndex + 1} / ${settings.trials}`;
    $('#hud-speed').textContent = settings.adaptive ? `Speed ${fmt.speed(S.speed)}` : '';
    if (S.results.length) {
      const acc = S.results.reduce((a, r) => a + r.hits / r.targets, 0) / S.results.length;
      $('#hud-score').textContent = `Accuracy: ${fmt.pct(acc)}`;
    } else {
      $('#hud-score').textContent = 'Accuracy: –';
    }
  }

  function updateSelectionUi() {
    const submit = $('#btn-submit');
    const count = $('#selection-count');
    if (S.phase === 'respond') {
      count.textContent = `${S.selected.size} / ${settings.targets} selected`;
      submit.disabled = S.selected.size !== settings.targets;
    } else if (S.phase === 'feedback') {
      const r = S.results[S.results.length - 1];
      count.textContent = `${r.hits} of ${r.targets} correct`;
    } else {
      count.textContent = '';
      submit.disabled = true;
    }
  }

  // ---------------------------------------------------------------- simulation
  function step(dt) {
    const dots = S.dots;
    const speed = S.speed;
    const noise = HEADING_NOISE * Math.sqrt(dt);

    for (const d of dots) {
      // random-walk the heading so trajectories are unpredictable
      const a = Math.atan2(d.vy, d.vx) + gaussian() * noise;
      d.vx = Math.cos(a);
      d.vy = Math.sin(a);
      d.x += d.vx * speed * dt;
      d.y += d.vy * speed * dt;

      if (d.x < RADIUS) { d.x = RADIUS; d.vx = Math.abs(d.vx); }
      else if (d.x > 1 - RADIUS) { d.x = 1 - RADIUS; d.vx = -Math.abs(d.vx); }
      if (d.y < RADIUS) { d.y = RADIUS; d.vy = Math.abs(d.vy); }
      else if (d.y > 1 - RADIUS) { d.y = 1 - RADIUS; d.vy = -Math.abs(d.vy); }
    }

    if (settings.collisions) {
      const minD = RADIUS * 2;
      for (let i = 0; i < dots.length; i++) {
        for (let j = i + 1; j < dots.length; j++) {
          const a = dots[i], b = dots[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          if (dist >= minD || dist === 0) continue;
          const nx = dx / dist, ny = dy / dist;
          // push apart
          const overlap = (minD - dist) / 2;
          a.x -= nx * overlap; a.y -= ny * overlap;
          b.x += nx * overlap; b.y += ny * overlap;
          // elastic collision between equal masses: swap normal components
          const va = a.vx * nx + a.vy * ny;
          const vb = b.vx * nx + b.vy * ny;
          if (va - vb > 0) {
            a.vx += (vb - va) * nx; a.vy += (vb - va) * ny;
            b.vx += (va - vb) * nx; b.vy += (va - vb) * ny;
          }
        }
      }
      // keep every dot at the same speed (standard in MOT)
      for (const d of dots) {
        const m = Math.hypot(d.vx, d.vy) || 1;
        d.vx /= m; d.vy /= m;
        d.x = clamp(d.x, RADIUS, 1 - RADIUS);
        d.y = clamp(d.y, RADIUS, 1 - RADIUS);
      }
    }
  }

  function frame(now) {
    if (!S.running) return;
    const dt = Math.min(0.05, (now - S.lastFrame) / 1000);
    S.lastFrame = now;

    S.phaseTime += dt;
    let progress = 0;
    if (S.phase === 'cue') {
      progress = S.phaseTime / settings.cueTime;
      if (S.phaseTime >= settings.cueTime) setPhase('track');
    } else if (S.phase === 'track') {
      step(dt);
      progress = S.phaseTime / settings.trackTime;
      if (S.phaseTime >= settings.trackTime) setPhase('respond');
    }
    $('#progress-bar').style.width = `${clamp(progress, 0, 1) * 100}%`;
    $('#progress-bar').style.background =
      S.phase === 'cue' ? 'var(--warn)' : 'var(--accent)';

    draw();
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- drawing
  function draw() {
    if (!W) resizeCanvas();
    ctx.clearRect(0, 0, W, W);
    const r = RADIUS * W;

    // fixation point
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(W / 2 - r * 0.35, W / 2 - 1, r * 0.7, 2);
    ctx.fillRect(W / 2 - 1, W / 2 - r * 0.35, 2, r * 0.7);

    // cue: targets flash on/off at ~3 Hz for most of the cue, then hold steady
    const flashOn = S.phase === 'cue' &&
      (S.phaseTime > settings.cueTime * 0.7 || Math.floor(S.phaseTime * 6) % 2 === 0);

    S.dots.forEach((d, i) => {
      const x = d.x * W, y = d.y * W;
      const isTarget = S.targetSet.has(i);
      const isSel = S.selected.has(i);
      let fill = COLORS.dot;

      if (S.phase === 'cue' && isTarget && flashOn) fill = COLORS.target;
      if (S.phase === 'respond' && isSel) fill = COLORS.selected;
      if (S.phase === 'feedback') {
        if (isTarget && isSel) fill = COLORS.hit;
        else if (isSel) fill = COLORS.falseAlarm;
        else if (isTarget) fill = COLORS.dot;
      }

      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();

      if (S.phase === 'cue' && isTarget) {
        ctx.beginPath();
        ctx.arc(x, y, r * 1.55, 0, Math.PI * 2);
        ctx.strokeStyle = COLORS.target;
        ctx.lineWidth = Math.max(1.5, r * 0.15);
        ctx.stroke();
      }
      if (S.phase === 'respond' && isSel) {
        ctx.beginPath();
        ctx.arc(x, y, r * 1.45, 0, Math.PI * 2);
        ctx.strokeStyle = COLORS.selected;
        ctx.lineWidth = Math.max(1.5, r * 0.15);
        ctx.stroke();
      }
      if (S.phase === 'feedback') {
        ctx.lineWidth = Math.max(1.5, r * 0.16);
        if (isTarget && !isSel) {           // missed target: dashed orange ring
          ctx.setLineDash([r * 0.4, r * 0.3]);
          ctx.beginPath();
          ctx.arc(x, y, r * 1.5, 0, Math.PI * 2);
          ctx.strokeStyle = COLORS.miss;
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (isTarget && isSel) {     // hit: green ring
          ctx.beginPath();
          ctx.arc(x, y, r * 1.5, 0, Math.PI * 2);
          ctx.strokeStyle = COLORS.hit;
          ctx.stroke();
        } else if (isSel) {                 // false alarm: red cross
          const k = r * 0.5;
          ctx.beginPath();
          ctx.moveTo(x - k, y - k); ctx.lineTo(x + k, y + k);
          ctx.moveTo(x + k, y - k); ctx.lineTo(x - k, y + k);
          ctx.strokeStyle = '#fff';
          ctx.stroke();
        }
      }
    });

    if (S.phase === 'feedback') drawLegend(r);
  }

  function drawLegend(r) {
    const items = [
      [COLORS.hit, 'Correct'],
      [COLORS.miss, 'Missed target'],
      [COLORS.falseAlarm, 'Wrong pick'],
    ];
    const fs = Math.max(11, Math.round(W * 0.026));
    ctx.font = `${fs}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    let x = fs * 0.8;
    const y = W - fs * 1.2;
    for (const [c, label] of items) {
      ctx.beginPath();
      ctx.arc(x + fs * 0.4, y, fs * 0.4, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.fillStyle = 'rgba(232,234,240,0.85)';
      ctx.fillText(label, x + fs, y);
      x += fs * 1.6 + ctx.measureText(label).width + fs;
    }
  }

  // ---------------------------------------------------------------- input
  canvas.addEventListener('pointerdown', (e) => {
    if (S.phase !== 'respond') return;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    let best = -1, bestD = Infinity;
    S.dots.forEach((d, i) => {
      const dist = Math.hypot(d.x - px, d.y - py);
      if (dist < bestD) { bestD = dist; best = i; }
    });
    // generous hit area for touch screens
    if (best < 0 || bestD > RADIUS * 2.2) return;
    if (S.selected.has(best)) S.selected.delete(best);
    else if (S.selected.size < settings.targets) S.selected.add(best);
    updateSelectionUi();
  });

  function submit() {
    if (S.phase !== 'respond' || S.selected.size !== settings.targets) return;
    let hits = 0;
    S.selected.forEach((i) => { if (S.targetSet.has(i)) hits++; });
    const perfect = hits === settings.targets;
    S.results.push({
      trial: S.trialIndex + 1,
      totalDots: settings.totalDots,
      targets: settings.targets,
      speed: S.speed,
      trackTime: settings.trackTime,
      collisions: settings.collisions,
      hits,
      falseAlarms: settings.targets - hits,
      perfect,
      rtMs: Math.round(performance.now() - S.respondStart),
      timestamp: new Date().toISOString(),
    });
    if (settings.adaptive) adaptSpeed(perfect);
    setPhase('feedback');
    updateHud();
  }

  /* 2-down / 1-up staircase on speed: converges near 70.7% perfect trials. */
  function adaptSpeed(perfect) {
    let dir = 0;
    if (perfect) {
      S.streak++;
      if (S.streak >= 2) { dir = 1; S.streak = 0; }
    } else {
      S.streak = 0;
      dir = -1;
    }
    if (!dir) return;
    if (S.lastDir && dir !== S.lastDir) S.reversals.push(S.speed);
    S.lastDir = dir;
    S.speed = clamp(dir > 0 ? S.speed * STAIR_STEP : S.speed / STAIR_STEP, SPEED_MIN, SPEED_MAX);
  }

  function next() {
    if (S.phase !== 'feedback') return;
    S.trialIndex++;
    if (S.trialIndex >= settings.trials) finish();
    else startTrial();
  }

  /* Two-tap confirmation (window.confirm is unavailable in some embeds). */
  function armConfirm(btn, prompt, action) {
    if (btn.dataset.armed) {
      clearTimeout(Number(btn.dataset.armed));
      delete btn.dataset.armed;
      btn.textContent = btn.dataset.label;
      action();
      return;
    }
    btn.dataset.label = btn.textContent;
    btn.textContent = prompt;
    btn.dataset.armed = String(setTimeout(() => {
      delete btn.dataset.armed;
      btn.textContent = btn.dataset.label;
    }, 3000));
  }

  function quit() {
    const btn = $('#btn-quit');
    armConfirm(btn, S.results.length ? 'Tap again to end' : 'Tap again to quit', () => {
      if (S.results.length) { finish(); return; }
      S.running = false;
      S.phase = 'idle';
      show('screen-setup');
    });
  }

  $('#btn-submit').addEventListener('click', submit);
  $('#btn-next').addEventListener('click', next);
  $('#btn-quit').addEventListener('click', quit);

  document.addEventListener('keydown', (e) => {
    if (!$('#screen-game').classList.contains('active')) return;
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    else if (e.key === ' ') { e.preventDefault(); next(); }
    else if (e.key === 'Escape') { quit(); }
  });

  // exposed for automated testing / debugging
  window.__mot = S;

  // ---------------------------------------------------------------- results
  function summarise(results) {
    const n = results.length;
    const meanHits = results.reduce((a, r) => a + r.hits, 0) / n;
    const acc = results.reduce((a, r) => a + r.hits / r.targets, 0) / n;
    const perfect = results.filter((r) => r.perfect).length;
    const rt = results.reduce((a, r) => a + r.rtMs, 0) / n;
    const k = trackedEstimate(meanHits, settings.targets, settings.totalDots);

    let threshold = null;
    if (settings.adaptive) {
      const revs = S.reversals.length > 4 ? S.reversals.slice(2) : S.reversals;
      const src = revs.length >= 2 ? revs : results.slice(Math.floor(n / 2)).map((r) => r.speed);
      threshold = Math.exp(src.reduce((a, v) => a + Math.log(v), 0) / src.length);
    }
    return { n, acc, perfect, rt, k, threshold, reversals: S.reversals.length };
  }

  function finish() {
    S.running = false;
    $('#csv-box').hidden = true;
    S.phase = 'idle';
    const sum = summarise(S.results);

    const stat = (label, value, sub = '') =>
      `<div class="stat"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;

    let html =
      stat('Accuracy', fmt.pct(sum.acc), `${sum.n} trial${sum.n > 1 ? 's' : ''}`) +
      stat('Perfect trials', `${sum.perfect} / ${sum.n}`, 'all targets found') +
      stat('Targets tracked', sum.k.toFixed(1), `of ${settings.targets} (corrected for guessing)`) +
      stat('Mean response time', `${(sum.rt / 1000).toFixed(1)} s`);
    if (sum.threshold) {
      html += stat('Speed threshold', fmt.speed(sum.threshold),
        sum.reversals >= 4
          ? `${sum.reversals} reversals · speed for about 71% perfect trials`
          : `provisional (${sum.reversals} reversals); run 20+ trials for a stable estimate`);
    }
    $('#stats').innerHTML = html;

    $('#capacity-note').textContent =
      `"Targets tracked" estimates how many of the ${settings.targets} targets you followed, ` +
      `allowing for lucky guesses among ${settings.totalDots} dots. ` +
      'Most adults track about 3–5 objects; Green & Bavelier (2006) found action-video-game players tracked more than non-players.';

    $('#trial-table tbody').innerHTML = S.results.map((r) => `
      <tr>
        <td>${r.trial}</td>
        <td>${r.totalDots}</td>
        <td>${r.targets}</td>
        <td>${r.speed.toFixed(2)}</td>
        <td class="${r.perfect ? 'good' : 'bad'}">${r.hits} / ${r.targets}</td>
        <td>${fmt.pct(r.hits / r.targets)}</td>
        <td>${(r.rtMs / 1000).toFixed(1)} s</td>
      </tr>`).join('');

    const history = loadHistory();
    history.push({
      date: new Date().toISOString(),
      totalDots: settings.totalDots,
      targets: settings.targets,
      trials: sum.n,
      accuracy: sum.acc,
      k: sum.k,
      speed: settings.adaptive ? sum.threshold : settings.speed,
      adaptive: settings.adaptive,
    });
    saveHistory(history);

    show('screen-results');
  }

  function buildCsv() {
    const cols = ['trial', 'totalDots', 'targets', 'speed', 'trackTime', 'collisions',
      'hits', 'falseAlarms', 'perfect', 'rtMs', 'timestamp'];
    const lines = [cols.join(',')].concat(S.results.map((r) =>
      cols.map((c) => (c === 'speed' ? r[c].toFixed(4) : r[c])).join(',')));
    return lines.join('\n');
  }

  async function copyCsv() {
    const btn = $('#btn-copy-csv');
    const text = buildCsv();
    const box = $('#csv-box');
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = 'Copy CSV'; }, 2000);
    } catch {
      // clipboard refused: show the data so it can be selected by hand
      box.value = text;
      box.hidden = false;
      box.focus();
      box.select();
    }
  }

  function downloadCsv() {
    const blob = new Blob([buildCsv()], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mot-session-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  $('#btn-again').addEventListener('click', startSession);
  $('#btn-settings').addEventListener('click', () => show('screen-setup'));
  $('#btn-csv').addEventListener('click', downloadCsv);
  $('#btn-copy-csv').addEventListener('click', copyCsv);

  // ---------------------------------------------------------------- history dialog
  const dialog = $('#history-dialog');
  function renderHistory() {
    const h = loadHistory().slice().reverse();
    $('#history-table tbody').innerHTML = h.length
      ? h.map((s) => `
        <tr>
          <td>${new Date(s.date).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</td>
          <td>${s.totalDots} / ${s.targets}</td>
          <td>${s.trials}</td>
          <td>${fmt.pct(s.accuracy)}</td>
          <td>${s.k.toFixed(1)}</td>
          <td>${s.speed ? s.speed.toFixed(2) : '–'}${s.adaptive ? ' (threshold)' : ''}</td>
        </tr>`).join('')
      : '<tr><td colspan="6" class="muted">No sessions yet.</td></tr>';
  }
  $('#btn-history').addEventListener('click', () => { renderHistory(); dialog.showModal(); });
  $('#btn-close-history').addEventListener('click', () => dialog.close());
  $('#btn-clear-history').addEventListener('click', () => {
    armConfirm($('#btn-clear-history'), 'Tap again to delete all', () => {
      saveHistory([]);
      renderHistory();
    });
  });
})();
