/* Vplay Cloud — minimal canvas platformer.
   Renders whatever level JSON the server validated. No external deps. */
(function () {
  'use strict';

  const VIEW_W = 960, VIEW_H = 540, WORLD_VIEW_H = 620;
  const SCALE = VIEW_H / WORLD_VIEW_H; // uniform scale to fit the world height
  const SPAWN = { x: 60, y: 420 };

  let state = null;
  let raf = 0;

  function rectsOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function mount(canvas, level, cb) {
    stop();
    const ctx = canvas.getContext('2d');
    state = {
      level, canvas, ctx, cb: cb || {},
      keys: Object.create(null),
      player: null, camX: 0, coins: [], timeLeft: 0, lives: 0, score: 0,
      invulnUntil: 0, running: true, ended: false, last: 0,
      phase: 'ready',   // ready = 待开始（不计时、不响应操作）
      dpr: Math.min(2, window.devicePixelRatio || 1),
    };

    resetRun(true);

    const onKey = (e, down) => {
      const k = e.key.toLowerCase();
      if (['arrowleft', 'arrowright', ' ', 'a', 'd', 'w', 'arrowup'].includes(k)) {
        if (down && (state.phase !== 'running' ||
          e.target?.closest?.('textarea,input,select,button,[contenteditable]'))) return;
        if (down) e.preventDefault();
        state.keys[k] = down;
        if (down && (k === ' ' || k === 'w' || k === 'arrowup')) state.wantJump = true;
      }
    };
    state._kd = (e) => onKey(e, true);
    state._ku = (e) => onKey(e, false);
    window.addEventListener('keydown', state._kd);
    window.addEventListener('keyup', state._ku);

    state.phase = 'ready';
    state.running = false;
    state.cb.onPhase?.('ready');
    state.last = performance.now();
    raf = requestAnimationFrame(loop);
  }

  /** 玩家点了「开始」才真正计时——避免一进页面就看到"时间到" */
  function start() {
    if (!state || state.phase === 'running') return false;
    if (state.phase === 'ended') return false;
    state.phase = 'running';
    state.running = true;
    state.last = performance.now();
    state.cb.onPhase?.('running');
    return true;
  }

  /** 屏幕按键（移动端）：等价于按住方向键 */
  function setInput(name, on) {
    if (!state) return;
    if (name === 'left') state.keys['arrowleft'] = !!on;
    if (name === 'right') state.keys['arrowright'] = !!on;
  }

  function jump() {
    if (!state || state.phase !== 'running') return;
    state.wantJump = true;
  }

  function resetRun(first) {
    const lv = state.level;
    const size = lv.player?.size || 22;
    state.player = { x: SPAWN.x, y: SPAWN.y, w: size, h: size, vx: 0, vy: 0, onGround: false, face: 1 };
    state.lives = first ? (lv.rules?.lives ?? 3) : state.lives;
    state.timeLeft = lv.rules?.timeLimitSec ?? 75;
    state.coins = (lv.level.coins || []).map(([x, y]) => ({ x, y, r: 8, got: false }));
    state.score = first ? 0 : state.score;
    state.camX = 0;
    state.ended = false;
    state.running = false;
    state.phase = 'ready';
    state.invulnUntil = 0;
    hud();
  }

  function hud() {
    state.cb.onHud?.({
      lives: Math.max(0, state.lives),
      time: Math.max(0, Math.ceil(state.timeLeft)),
      coins: state.score,
    });
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (state) {
      window.removeEventListener('keydown', state._kd);
      window.removeEventListener('keyup', state._ku);
      state = null;
    }
  }

  function loop(now) {
    if (!state) return;
    const dt = Math.min(0.05, (now - state.last) / 1000 || 0);
    state.last = now;
    if (state.running && !state.ended) update(dt);
    draw();
    raf = requestAnimationFrame(loop);
  }

  function respawn() {
    const lv = state.level;
    state.lives -= 1;
    if (state.lives <= 0) return finish('lose', '生命耗尽');
    const size = lv.player?.size || 22;
    state.player = { x: SPAWN.x, y: SPAWN.y, w: size, h: size, vx: 0, vy: 0, onGround: false, face: 1 };
    state.invulnUntil = performance.now() + 900;
    hud();
  }

  function finish(kind, text) {
    if (state.ended) return;
    state.ended = true;
    state.running = false;
    state.phase = 'ended';
    state.cb.onPhase?.('ended');
    (kind === 'win' ? state.cb.onWin : state.cb.onLose)?.(text || (kind === 'win' ? '通关！' : '失败'));
  }

  function update(dt) {
    const lv = state.level;
    const ph = lv.physics || {};
    const gravity = ph.gravity ?? 1150;
    const speed = ph.moveSpeed ?? 300;
    const jump = ph.jumpVelocity ?? 620;
    const p = state.player;
    const k = state.keys;
    const left = k['arrowleft'] || k['a'];
    const right = k['arrowright'] || k['d'];

    const target = (right ? 1 : 0) - (left ? 1 : 0);
    p.vx = target * speed;
    if (target) p.face = target;

    if (state.wantJump) {
      state.wantJump = false;
      if (p.onGround) { p.vy = -jump; p.onGround = false; }
    }

    p.vy += gravity * dt;
    if (p.vy > 1600) p.vy = 1600;

    // --- horizontal ---
    p.x += p.vx * dt;
    const plats = lv.level.platforms || [];
    for (const [px, py, pw, phh] of plats) {
      const r = { x: px, y: py, w: pw, h: phh };
      if (rectsOverlap(p, r)) {
        if (p.vx > 0) p.x = px - p.w; else if (p.vx < 0) p.x = px + pw;
      }
    }
    p.x = Math.max(0, Math.min(lv.level.width - p.w, p.x));

    // --- vertical ---
    p.y += p.vy * dt;
    p.onGround = false;
    for (const [px, py, pw, phh] of plats) {
      const r = { x: px, y: py, w: pw, h: phh };
      if (rectsOverlap(p, r)) {
        if (p.vy > 0) { p.y = py - p.h; p.vy = 0; p.onGround = true; }
        else if (p.vy < 0) { p.y = py + phh; p.vy = 0; }
      }
    }

    // --- coins ---
    for (const c of state.coins) {
      if (c.got) continue;
      const dx = p.x + p.w / 2 - c.x, dy = p.y + p.h / 2 - c.y;
      if (dx * dx + dy * dy < (c.r + p.w / 2) ** 2) { c.got = true; state.score += 1; hud(); }
    }

    // --- hazards ---
    if (performance.now() > state.invulnUntil) {
      for (const [hx, hy, hw, hh] of lv.level.hazards || []) {
        if (rectsOverlap(p, { x: hx, y: hy, w: hw, h: hh })) { respawn(); return; }
      }
    }

    // --- fall ---
    if (p.y > 900) { respawn(); return; }

    // --- goal ---
    const [gx, gy] = lv.level.goal || [0, 0];
    if (rectsOverlap(p, { x: gx - 14, y: gy - 14, w: 34, h: 44 })) { finish('win', '通关！'); return; }

    // --- timer ---
    state.timeLeft -= dt;
    if (state.timeLeft <= 0) { state.timeLeft = 0; finish('lose', '时间到'); return; }
    if (Math.floor(state.timeLeft) !== Math.floor(state.timeLeft + dt)) hud();

    // --- camera ---
    const viewW = VIEW_W / SCALE;
    const want = p.x + p.w / 2 - viewW / 2;
    state.camX = Math.max(0, Math.min(Math.max(0, lv.level.width - viewW), want));
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function draw() {
    const { ctx, level, canvas } = state;
    const th = level.theme || {};
    const viewW = VIEW_W / SCALE;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(SCALE, 0, 0, SCALE, -state.camX * SCALE, 0);

    // sky
    const g = ctx.createLinearGradient(0, 0, 0, WORLD_VIEW_H);
    g.addColorStop(0, th.sky || '#0b1020');
    g.addColorStop(1, shade(th.sky || '#0b1020', -0.45));
    ctx.fillStyle = g;
    ctx.fillRect(state.camX, 0, viewW, WORLD_VIEW_H);

    // parallax dots
    ctx.fillStyle = 'rgba(255,255,255,.18)';
    for (let i = 0; i < 60; i++) {
      const x = ((i * 197) % (viewW + 200)) + state.camX * 0.35;
      const y = (i * 71) % 300 + 20;
      ctx.fillRect((x % (viewW + 200)) + state.camX * 0.2, y, 2, 2);
    }

    // platforms
    ctx.fillStyle = th.ground || '#1b2542';
    for (const [x, y, w, h] of level.level.platforms) {
      roundRect(ctx, x, y, w, h, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.06)';
      ctx.fillRect(x + 2, y + 2, w - 4, 3);
      ctx.fillStyle = th.ground || '#1b2542';
    }

    // hazards (spikes)
    ctx.fillStyle = '#ff5d73';
    for (const [x, y, w, h] of level.level.hazards || []) {
      const n = Math.max(2, Math.floor(w / 12));
      const step = w / n;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        ctx.moveTo(x + i * step, y + h);
        ctx.lineTo(x + i * step + step / 2, y);
        ctx.lineTo(x + (i + 1) * step, y + h);
      }
      ctx.fill();
    }

    // coins
    const t = performance.now() / 400;
    for (const c of state.coins) {
      if (c.got) continue;
      const r = c.r + Math.sin(t + c.x) * 1.4;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fillStyle = th.accent || '#4cc9f0';
      ctx.shadowColor = th.accent || '#4cc9f0';
      ctx.shadowBlur = 12;
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // goal
    const [gx, gy] = level.level.goal;
    ctx.fillStyle = th.accent || '#4cc9f0';
    ctx.fillRect(gx - 2, gy - 46, 4, 46);
    ctx.beginPath();
    ctx.moveTo(gx + 2, gy - 46);
    ctx.lineTo(gx + 34, gy - 36);
    ctx.lineTo(gx + 2, gy - 26);
    ctx.closePath();
    ctx.fill();

    // player
    const p = state.player;
    const blink = performance.now() < state.invulnUntil && Math.floor(performance.now() / 120) % 2 === 0;
    if (!blink) {
      ctx.fillStyle = '#ffffff';
      roundRect(ctx, p.x, p.y, p.w, p.h, 5);
      ctx.fill();
      ctx.fillStyle = th.accent || '#4cc9f0';
      roundRect(ctx, p.x + 3, p.y + 3, p.w - 6, p.h - 6, 4);
      ctx.fill();
      // eyes
      ctx.fillStyle = '#08111c';
      const ex = p.face > 0 ? p.x + p.w * 0.55 : p.x + p.w * 0.25;
      ctx.fillRect(ex, p.y + p.h * 0.32, 3, 3);
      ctx.fillRect(ex + 6, p.y + p.h * 0.32, 3, 3);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function shade(hex, amt) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const n = parseInt(m[1], 16);
    const f = (v) => Math.max(0, Math.min(255, Math.round(v + 255 * amt)));
    return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }

  window.VplayGame = {
    mount, stop, start, setInput, jump,
    restart: () => { resetRun(true); state.cb.onPhase?.('ready'); },
    phase: () => (state ? state.phase : 'idle'),
  };
})();
