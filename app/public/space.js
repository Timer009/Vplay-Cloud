/* Lightweight Canvas lander. Flight and touchdown rules draw on Spacer's Vector Lander. */
(() => {
  const W = 960, H = 540, PAD_Y = 444;
  const CENTER = W / 2;
  const SAFE = { training: [52, 35, 26], standard: [36, 26, 20], expert: [25, 18, 12] };
  const PALETTE = {
    moon: ['#080e21', '#222e4a', '#92a8d4', '#7af4d7'],
    mars: ['#23101a', '#67392e', '#ff996d', '#ffe18c'],
    ice: ['#06182e', '#234f73', '#91ddff', '#bbf8ff'],
  };
  const TERRAIN = {
    plain: [472, 478, 472, 481, 474, 479, 474],
    craters: [472, 428, 480, 500, 462, 421, 486],
    ridge: [466, 390, 440, 481, 415, 385, 462],
  };
  const KEYS = { arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right', arrowup: 'thrust', w: 'thrust', ' ': 'thrust' };
  let state, frame;

  /* D-FINAL-08：出生点在安全范围内随机（保持 vx/vy/angle/fuel 与物理不变）。
     - 只在着陆台左右各 140px 的窗口内取 X，Y 在 [74, 140] 取；
     - 用 mulberry32 做可复现随机：level.spawnSeed 固定基种子，runIndex 每局递增，
       因此同一 seed 的第 n 局位置固定，便于回归测试；未给 seed 时用时间随机；
     - 位置只影响初始 x/y，不改变速度、角度、燃料与着陆判定。 */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function spawnFor(level, left, right, runIndex) {
    const seedBase = Number.isFinite(level.spawnSeed) ? Number(level.spawnSeed) : (state.seedBase | 0);
    const rnd = mulberry32((seedBase ^ Math.imul(runIndex + 1, 2654435761)) >>> 0);
    // 水平窗取平台半宽的 35%（上限 120px）：既有可见变化，又保证垂直下降能落在台上
    const spread = Math.min(120, level.padWidth * 0.35);
    // 以着陆台中心为基准摆动（而不是从台边向外扩），确保出发点始终在台面上方
    const lo = Math.max(64, Math.min(W - 64, CENTER - spread));
    const hi = Math.max(lo, Math.min(W - 64, CENTER + spread));
    const x = lo + rnd() * Math.max(1, hi - lo);
    const y = 74 + rnd() * 66;
    return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  }

  function mount(canvas, level, cb) {
    stop();
    const left = CENTER - level.padWidth / 2;
    const right = CENTER + level.padWidth / 2;
    const heights = TERRAIN[level.terrain];
    const ground = [
      ...heights.slice(0, 3).map((y, i) => [i * left / 3, y]),
      [left, PAD_Y], [right, PAD_Y],
      ...heights.slice(3).map((y, i) => [right + (W - right) * (i + 1) / 4, y]),
    ];
    const listeners = new AbortController();
    state = { canvas, ctx: canvas.getContext('2d'), level, cb, left, right, ground, listeners,
      seedBase: (Math.floor(performance.now() * 1000) ^ 0x9e3779b9) | 0, runIndex: 0 };
    const keyboard = (event, down) => {
      const key = event.key.toLowerCase();
      if (!Object.hasOwn(KEYS, key)) return;
      if (down && (state.phase !== 'running' ||
        event.target.closest?.('textarea,input,select,button,[contenteditable]'))) return;
      if (down) event.preventDefault();
      if (down) state.keys.add(key);
      else state.keys.delete(key);
    };
    const opts = { signal: listeners.signal };
    window.addEventListener('keydown', (e) => keyboard(e, true), opts);
    window.addEventListener('keyup', (e) => keyboard(e, false), opts);
    window.addEventListener('blur', clearInput, opts);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearInput();
      state.last = performance.now();
    }, opts);
    restart();
    frame = requestAnimationFrame(tick);
  }

  function clearInput() {
    state.keys.clear();
    state.touch.clear();
  }

  function stop() {
    if (!state) return;
    cancelAnimationFrame(frame);
    state.listeners.abort();
    state = null;
  }

  function restart() {
    if (!state) return;
    const spawn = spawnFor(state.level, state.left, state.right, state.runIndex++);
    state.spawn = spawn;
    Object.assign(state, {
      ship: { x: spawn.x, y: spawn.y, vx: 0, vy: 0, angle: 0, fuel: state.level.fuel },
      phase: 'ready', keys: new Set(), touch: new Set(), firing: false,
    });
    state.cb.onPhase?.('ready');
    hud();
    draw();
  }

  function start() {
    if (state?.phase !== 'ready') return;
    state.phase = 'running';
    state.last = performance.now();
    state.cb.onPhase?.('running');
  }

  function setInput(name, on) {
    if (state?.phase !== 'running') return;
    if (on) state.touch.add(name);
    else state.touch.delete(name);
  }

  function tick(now) {
    const dt = Math.max(0, Math.min((now - state.last) / 1000 || 0, 0.034));
    state.last = now;
    if (state.phase === 'running' && !document.hidden) {
      update(dt / 2);
      if (state.phase === 'running') update(dt / 2);
      hud();
    }
    draw();
    frame = requestAnimationFrame(tick);
  }

  function surface(x) {
    const points = state.ground;
    const i = points.findIndex(([px]) => px >= x);
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    return ay + (by - ay) * (x - ax) / (bx - ax);
  }

  function update(dt) {
    const { ship, level, left, right } = state;
    const input = new Set([...state.touch, ...[...state.keys].map((key) => KEYS[key])]);
    const turn = Number(input.has('right')) - Number(input.has('left'));
    ship.angle = Math.atan2(Math.sin(ship.angle + turn * dt * 2.1), Math.cos(ship.angle + turn * dt * 2.1));
    const burn = input.has('thrust') ? Math.min(dt, ship.fuel / 11) : 0;
    ship.fuel = Math.max(0, ship.fuel - burn * 11);
    state.firing = burn > 0;
    ship.vx += level.wind * dt + Math.sin(ship.angle) * level.thrust * burn;
    ship.vy += level.gravity * dt - Math.cos(ship.angle) * level.thrust * burn;
    ship.x += ship.vx * dt;
    ship.y += ship.vy * dt;

    if (ship.x <= 22 || ship.x >= W - 22 || ship.y < -100) {
      finish(false, '已飞出任务区域');
      return;
    }
    const sin = Math.sin(ship.angle), cos = Math.cos(ship.angle);
    const hull = [[0, -19], [-13, 14], [13, 14]].map(([x, y]) =>
      [ship.x + x * cos - y * sin, ship.y + x * sin + y * cos]);
    if (!hull.some(([x, y]) => y >= surface(x))) return;
    const onPad = hull.every(([x]) => x >= left && x <= right);
    const [maxDown, maxSide, maxAngle] = SAFE[level.difficulty];
    if (!onPad) finish(false, '触地位置超出着陆台');
    else if (ship.vy < 0 || ship.vy > maxDown || Math.abs(ship.vx) > maxSide) finish(false, '触地速度超出安全阈值');
    else if (Math.abs(ship.angle) * 180 / Math.PI > maxAngle) finish(false, '触地倾角超出安全阈值');
    else finish(true, '安全着陆！');
  }

  function finish(won, message) {
    state.phase = 'ended';
    state.firing = false;
    clearInput();
    if (won) state.cb.onWin?.(message);
    else state.cb.onLose?.(message);
  }

  function hud() {
    const { ship, level, left, right } = state;
    const [down, side, angle] = SAFE[level.difficulty];
    const altitude = ship.x >= left && ship.x <= right ? Math.max(0, Math.round(PAD_Y - ship.y - 14)) : '—';
    state.cb.onHud?.({
      fuel: Math.ceil(ship.fuel),
      speed: `${Math.round(ship.vy)}/${down} ↓ · ${Math.abs(Math.round(ship.vx))}/${side} ↔`,
      angle: `${Math.abs(Math.round(ship.angle * 180 / Math.PI))}°/${angle}°`,
      altitude,
    });
  }

  function draw() {
    const { ctx, level, ground, left, right, ship, firing } = state;
    const [sky, soil, edge, accent] = PALETTE[level.visual];
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#b9c7e7';
    for (let i = 0; i < 72; i++) {
      ctx.globalAlpha = (25 + i % 70) / 100;
      ctx.fillRect((i * 137.53) % W, (i * 71.33 + 27) % 410, i % 5 === 0 ? 2 : 1, 2);
    }
    ctx.globalAlpha = 1;
    const glow = ctx.createRadialGradient(760, 130, 12, 805, 160, 118);
    glow.addColorStop(0, edge);
    glow.addColorStop(1, soil);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(805, 160, 112, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ground.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
    ctx.strokeStyle = edge;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fillStyle = soil;
    ctx.fill();

    ctx.save();
    ctx.strokeStyle = accent;
    ctx.setLineDash([6, 12]);
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(CENTER, PAD_Y - 8);
    ctx.lineTo(CENTER, 180);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = accent;
    ctx.fillRect(left, PAD_Y - 2, right - left, 5);
    ctx.fillRect(left, PAD_Y - 11, 5, 11);
    ctx.fillRect(right - 5, PAD_Y - 11, 5, 11);
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('LANDING ZONE', CENTER, PAD_Y + 34);

    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.rotate(ship.angle);
    if (firing) {
      ctx.fillStyle = '#ffad67';
      ctx.beginPath();
      ctx.moveTo(-6, 12);
      ctx.lineTo(0, 27 + Math.sin(performance.now() / 28) * 4);
      ctx.lineTo(6, 12);
      ctx.fill();
    }
    ctx.fillStyle = '#f0f5ff';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -19);
    ctx.lineTo(9, -5);
    ctx.lineTo(9, 7);
    ctx.lineTo(13, 14);
    ctx.lineTo(-13, 14);
    ctx.lineTo(-9, 7);
    ctx.lineTo(-9, -5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = sky;
    ctx.fillRect(-3, -5, 6, 7);
    ctx.restore();
  }

  window.VplaySpace = {
    mount, stop, start, restart, setInput,
    lastSpawn: () => (state && state.spawn) || null,
    // 只读遥测，供自动化测试与调试使用（不参与游戏逻辑）
    telemetry: () => (state ? {
      phase: state.phase, x: state.ship.x, y: state.ship.y,
      vx: state.ship.vx, vy: state.ship.vy, angle: state.ship.angle, fuel: state.ship.fuel,
      spawn: state.spawn || null,
      level: state.level ? { padWidth: state.level.padWidth, visual: state.level.visual, difficulty: state.level.difficulty, gravity: state.level.gravity, wind: state.level.wind } : null,
    } : null),
  };
})();
