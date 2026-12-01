/* Lightweight Canvas lander. Flight and touchdown rules draw on Spacer's Vector Lander. */
(() => {
  const BUILD = 'fs06';
  const W = 960, H = 540, PAD_Y = 444;
  const CENTER = W / 2;
  const SAFE = { training: [52, 35, 26], standard: [36, 26, 20], expert: [25, 18, 12] };
  const PALETTE = {
    moon: ['#080e21', '#222e4a', '#92a8d4', '#7af4d7'],
    mars: ['#23101a', '#67392e', '#ff996d', '#ffe18c'],
    ice: ['#06182e', '#234f73', '#91ddff', '#bbf8ff'],
    europa: ['#06132a', '#16476b', '#a0e6ff', '#e1ffff'],
    io: ['#240b1a', '#391a24', '#ff914f', '#ffde8c'],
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

  function prepareFlight(level, cb) {
    stop();
    const left = CENTER - level.padWidth / 2;
    const right = CENTER + level.padWidth / 2;
    const heights = TERRAIN[level.terrain];
    const ground = [
      ...heights.slice(0, 3).map((y, i) => [i * left / 3, y]),
      [left, PAD_Y], [right, PAD_Y],
      ...heights.slice(3).map((y, i) => [right + (W - right) * (i + 1) / 4, y]),
    ];
    state = { level, cb, left, right, ground,
      seedBase: (Math.floor(performance.now() * 1000) ^ 0x9e3779b9) | 0, runIndex: 0 };
  }

  function mount(canvas, level, cb) {
    prepareFlight(level, cb);
    const listeners = new AbortController();
    Object.assign(state, { ctx: canvas.getContext('2d'), listeners,
      backdrop: buildBackdrop(level.visual, state.ground) });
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
    if (state.listeners) {
      cancelAnimationFrame(frame);
      state.listeners.abort();
    }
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
    if (state.ctx) draw();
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

  function advance(seconds) {
    if (state.phase !== 'running') return;
    const dt = Math.max(0, Math.min(seconds || 0, 0.034));
    update(dt / 2);
    if (state.phase === 'running') update(dt / 2);
  }

  function tick(now) {
    const seconds = (now - state.last) / 1000;
    state.last = now;
    if (state.phase === 'running' && !document.hidden) {
      advance(seconds);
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

  function drawStars(ctx) {
    ctx.fillStyle = '#b9c7e7';
    for (let i = 0; i < 72; i++) {
      ctx.globalAlpha = (25 + i % 70) / 100;
      ctx.fillRect((i * 137.53) % W, (i * 71.33 + 27) % 410, i % 5 === 0 ? 2 : 1, 2);
    }
    ctx.globalAlpha = 1;
  }

  function polygon(ctx, points, colour) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
  }

  function skyGradient(ctx, stops) {
    const sky = ctx.createLinearGradient(0, 0, 0, 460);
    for (const [position, colour] of stops) sky.addColorStop(position, colour);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    drawStars(ctx);
  }

  function drawEuropaSky(ctx) {
    skyGradient(ctx, [[0, '#06132a'], [.56, '#164368'], [.84, '#88d0e9'], [1, '#d3f6f8']]);
    const atmosphere = ctx.createRadialGradient(746, 136, 76, 746, 136, 134);
    atmosphere.addColorStop(0, '#67cfff58');
    atmosphere.addColorStop(1, '#67cfff00');
    ctx.fillStyle = atmosphere;
    ctx.fillRect(610, 0, 272, 272);

    const planet = ctx.createRadialGradient(710, 97, 6, 756, 146, 110);
    planet.addColorStop(0, '#f1feff');
    planet.addColorStop(.55, '#9dd8ee');
    planet.addColorStop(.84, '#4e8dbb');
    planet.addColorStop(1, '#1b395b');
    ctx.save();
    ctx.beginPath();
    ctx.arc(746, 136, 94, 0, Math.PI * 2);
    ctx.fillStyle = planet;
    ctx.fill();
    ctx.clip();
    ctx.translate(746, 136);
    ctx.rotate(-.28);
    for (const [y, width, colour] of [
      [-55, 7, '#f0fbff73'], [-31, 14, '#537ea14a'], [-8, 9, '#e7fbff69'],
      [13, 18, '#416d9b55'], [39, 8, '#daf7ff6e'], [56, 13, '#2d5a8b5e'],
    ]) {
      ctx.beginPath();
      ctx.moveTo(-106, y);
      ctx.bezierCurveTo(-35, y + 19, 36, y + 19, 106, y);
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.stroke();
    }
    ctx.restore();

    polygon(ctx, [[0, 367], [144, 325], [212, 342], [369, 295], [474, 348], [586, 319],
      [676, 350], [805, 296], [960, 346], [960, 471], [0, 471]], '#4d86a7');
    polygon(ctx, [[0, 383], [144, 325], [118, 366], [211, 369], [369, 295], [337, 351],
      [474, 348], [586, 319], [609, 374], [805, 296], [776, 351], [960, 346], [960, 471], [0, 471]], '#7bbed4');
    polygon(ctx, [[0, 398], [126, 380], [266, 409], [415, 376], [539, 394],
      [701, 358], [843, 400], [960, 370], [960, 480], [0, 480]], '#377a9c');
  }

  function drawIoSky(ctx) {
    skyGradient(ctx, [[0, '#240b1a'], [.48, '#581e30'], [.78, '#d15939'], [1, '#fcac59']]);
    const haze = ctx.createRadialGradient(215, 326, 9, 215, 326, 212);
    haze.addColorStop(0, '#ffd371b3');
    haze.addColorStop(1, '#ff733a00');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 110, 440, 346);

    // The edges of the plume diffuse into the warm sky.
    for (const [x, y, radius] of [[218, 290, 40], [198, 250, 61], [174, 218, 71], [114, 185, 87]]) {
      const smoke = ctx.createRadialGradient(x, y, 4, x, y, radius);
      smoke.addColorStop(0, '#2a1024b5');
      smoke.addColorStop(1, '#2a102400');
      ctx.fillStyle = smoke;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }

    polygon(ctx, [[0, 407], [107, 365], [218, 338], [370, 398], [517, 357], [620, 391],
      [739, 334], [784, 331], [833, 374], [960, 382], [960, 470], [0, 470]], '#6e2632');
    polygon(ctx, [[0, 416], [84, 392], [158, 363], [201, 309], [229, 312], [279, 363],
      [360, 397], [507, 434], [0, 480]], '#311727');
    polygon(ctx, [[201, 309], [229, 312], [279, 363], [360, 397], [290, 389],
      [246, 368], [225, 338], [176, 371]], '#6b2a31');
    polygon(ctx, [[201, 309], [229, 312], [241, 334], [235, 332], [252, 357],
      [232, 340], [223, 318], [207, 317], [188, 339]], '#ff9b49');
    for (let i = 0; i < 21; i++) {
      ctx.fillStyle = i % 3 === 0 ? '#ffce83' : '#ef714d';
      ctx.fillRect(159 + (i * 17) % 108, 270 + (i * 13) % 45, i % 3 + 1, 2);
    }
  }

  function drawGroundLayers(ctx, ground, visual, soil, edge) {
    ctx.beginPath();
    ctx.moveTo(...ground[0]);
    for (const point of ground.slice(1)) ctx.lineTo(...point);
    ctx.strokeStyle = edge;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = soil;
    ctx.fillRect(0, 375, W, H - 375);

    if (visual === 'europa') {
      polygon(ctx, [[0, 394], [160, 464], [346, 450], [509, 475], [735, 451],
        [960, 389], [960, 481], [746, 500], [530, 495], [340, 482], [151, 494], [0, 471]], '#529cbf');
      polygon(ctx, [[0, 469], [151, 494], [340, 482], [530, 495], [746, 500],
        [960, 481], [960, 510], [742, 529], [512, 511], [282, 521], [0, 500]], '#2c6d94');
      for (const [x, y] of [[45, 442], [213, 466], [690, 452], [854, 454]]) {
        polygon(ctx, [[x, y], [x + 28, y + 34], [x + 16, y + 55], [x + 47, y + 92],
          [x + 7, y + 57], [x + 18, y + 35]], '#adeaffb8');
      }
    } else {
      polygon(ctx, [[0, 434], [122, 448], [221, 503], [314, 518], [379, 540],
        [253, 540], [185, 517], [90, 479], [0, 477]], '#a73d37');
      polygon(ctx, [[0, 453], [100, 466], [202, 509], [288, 526], [334, 540],
        [282, 540], [193, 519], [96, 477], [0, 470]], '#ff8a3e');
      polygon(ctx, [[960, 446], [830, 477], [775, 486], [719, 516], [654, 540],
        [743, 540], [811, 505], [960, 489]], '#b74c35');
      polygon(ctx, [[960, 467], [835, 489], [785, 505], [736, 532],
        [810, 509], [858, 500], [960, 478]], '#ffc05a');
    }
  }

  function buildBackdrop(visual, ground) {
    if (visual !== 'europa' && visual !== 'io') return null;
    const layer = document.createElement('canvas');
    layer.width = W;
    layer.height = H;
    const ctx = layer.getContext('2d');
    const [, soil, edge] = PALETTE[visual];
    if (visual === 'europa') drawEuropaSky(ctx);
    else drawIoSky(ctx);
    drawGroundLayers(ctx, ground, visual, soil, edge);
    return layer;
  }

  function drawClassicBackdrop(ctx, ground, sky, soil, edge) {
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    drawStars(ctx);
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
  }

  function draw() {
    const { ctx, level, ground, left, right, ship, firing, backdrop } = state;
    const [sky, soil, edge, accent] = PALETTE[level.visual];
    if (backdrop) ctx.drawImage(backdrop, 0, 0);
    else drawClassicBackdrop(ctx, ground, sky, soil, edge);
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

  globalThis.VplaySpace = {
    build: BUILD,
    geometry: Object.freeze({ center: CENTER, padY: PAD_Y }),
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

  if (typeof document === 'undefined') {
    globalThis.VplaySpace.mountSimulation = (level, cb) => {
      prepareFlight(level, cb);
      restart();
    };
    globalThis.VplaySpace.stepSimulation = advance;
  }
})();
