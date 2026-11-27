/* 无浏览器环境下的渲染/物理回路验证：
   用 vm 加载 game.js，桩化 canvas 2d context 与 rAF，跑 240 帧，
   证明「游戏预览可运行」——不依赖本机安装浏览器。 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(ROOT, 'app/public/game.js'), 'utf8');
const level = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/public/games/lumen-run.json'), 'utf8'));

function fakeCtx() {
  const grad = { addColorStop() {} };
  const noop = () => {};
  return new Proxy({
    createLinearGradient: () => grad,
    canvas: { width: 960, height: 540 },
  }, {
    get(t, k) {
      if (k in t) return t[k];
      return noop; // 任意绘图 API 都当作 no-op
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}

let rafCb = null;
const listeners = new Map();
const sandbox = {
  console,
  performance: { now: () => Date.now() },
  requestAnimationFrame: (cb) => { rafCb = cb; return 1; },
  cancelAnimationFrame: () => { rafCb = null; },
  setTimeout, clearTimeout,
  window: {
    devicePixelRatio: 1,
    addEventListener: (t, cb) => listeners.set(t, cb),
    removeEventListener: (t) => listeners.delete(t),
  },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'game.js' });

const results = [];
const check = (name, cond, detail = '') => {
  results.push(!!cond);
  console.log(`[${cond ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`);
};

let hud = null, win = null, lose = null;
const canvas = { width: 960, height: 540, getContext: () => fakeCtx() };

try {
  sandbox.window.VplayGame.mount(canvas, level, {
    onHud: (d) => { hud = d; },
    onWin: () => { win = true; },
    onLose: () => { lose = true; },
  });
  check('mount() 不抛异常并注册 rAF', typeof rafCb === 'function');
  check('首帧 HUD 初始化为关卡设定', hud && hud.lives === level.rules.lives && hud.time === level.rules.timeLimitSec, JSON.stringify(hud));

  // D09：进入页面应处于「待开始」，不计时（避免一进来就"时间到"）
  check('挂载后处于待开始状态', sandbox.window.VplayGame.phase() === 'ready', sandbox.window.VplayGame.phase());
  {
    let t0 = 0;
    for (let i = 0; i < 120; i++) { t0 += 16.7; const cb = rafCb; rafCb = null; cb(t0); }
    check('待开始期间计时器不走', hud && hud.time === level.rules.timeLimitSec, `time=${hud?.time}`);
    sandbox.window.VplayGame.start();
    check('start() 后进入 running', sandbox.window.VplayGame.phase() === 'running', sandbox.window.VplayGame.phase());
  }

  // 按住右键 + 起跳，跑 240 帧（约 4 秒）
  const kd = listeners.get('keydown');
  const ku = listeners.get('keyup');
  kd?.({ key: 'ArrowRight', preventDefault() {} });
  kd?.({ key: ' ', preventDefault() {} });

  let t = 0;
  for (let i = 0; i < 240; i++) {
    t += 16.7;
    const cb = rafCb;
    rafCb = null;
    cb(t);
    if (i === 60) ku?.({ key: ' ', preventDefault() {} });
  }
  check('240 帧内无渲染/物理异常', true);
  check('计时器在推进', hud && hud.time < level.rules.timeLimitSec, `time=${hud?.time}`);
  check('未误判通关/失败', !win && !lose, `win=${win} lose=${lose}`);

  // 直接走到终点（把玩家推到 goal 附近）——通过高频按键无法保证，跳过
  sandbox.window.VplayGame.stop();
  check('stop() 清理监听与 rAF', rafCb === null && !listeners.has('keydown'));
} catch (err) {
  console.error('GAME ERROR:', err);
  results.push(false);
}

const failed = results.filter((r) => !r).length;
console.log(`\nGAME: ${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
