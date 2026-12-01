import assert from 'node:assert/strict';
import { SPACE_LEVEL, SPACE_PRESETS, normalizeSpaceLevel } from '../app/lib/space.js';
import { runAutoplay, MAX_FRAMES } from '../app/public/autoplay-worker.js';

const seed = 1;
const engine = globalThis.VplaySpace;
const recorded = [];
const setInput = engine.setInput;
engine.setInput = (key, pressed) => {
  recorded.push([key, pressed]);
  setInput(key, pressed);
};
const normal = runAutoplay(SPACE_LEVEL, seed);
engine.setInput = setInput;
assert.equal(normal.status, 'PASS');
assert.equal(normal.build, engine.build);
assert.equal(normal.reason, '安全着陆！');
assert.ok(normal.frames > 0 && normal.frames < MAX_FRAMES);
assert.ok(normal.telemetry.fuel < SPACE_LEVEL.fuel);
console.log('PASS real engine completes the default seeded landing');

assert.deepEqual(runAutoplay(SPACE_LEVEL, seed), normal);
assert.notDeepEqual(runAutoplay(SPACE_LEVEL, 2).telemetry.spawn, normal.telemetry.spawn);
assert.ok(SPACE_PRESETS.every(({ level }) => runAutoplay(level, seed).telemetry !== null));
console.log('PASS same-seed replay, different spawn seed, and all three presets');

const extreme = normalizeSpaceLevel({ ...SPACE_LEVEL,
  gravity: 65, thrust: 115, fuel: 60, wind: 6, padWidth: 100,
  terrain: 'ridge', visual: 'mars', difficulty: 'expert',
});
const failed = runAutoplay(extreme, 16);
assert.equal(failed.status, 'NOT_PROVEN');
assert.match(failed.reason, /超出|飞出/);
assert.ok(Number.isFinite(failed.telemetry.vy));
assert.equal(runAutoplay(SPACE_LEVEL, seed, 1).status, 'TIMEOUT');
assert.equal(runAutoplay(SPACE_LEVEL, seed, 1).frames, 1);
assert.equal(runAutoplay({ ...SPACE_LEVEL, terrain: 'unknown' }, seed).status, 'ERROR');
assert.equal(runAutoplay(SPACE_LEVEL, 0).status, 'ERROR');
assert.equal(runAutoplay({ template: 'lumen' }, seed).status, 'SKIPPED');
console.log('PASS NOT_PROVEN, real frame TIMEOUT, ERROR and SKIPPED');

let frame;
let now = 0;
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.document = { hidden: false, addEventListener() {} };
globalThis.requestAnimationFrame = (callback) => { frame = callback; return 1; };
globalThis.cancelAnimationFrame = () => { frame = null; };
Object.defineProperty(globalThis, 'performance', { value: { now: () => now } });
await import('../app/public/space.js?playback-test');
const live = globalThis.VplaySpace;
assert.equal(live.build, engine.build);
assert.equal(live.mountSimulation, undefined);
const ctx = new Proxy({}, {
  get: (_, key) => key === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {},
});
let reason;
live.mount({ getContext: () => ctx }, { ...SPACE_LEVEL, spawnSeed: seed }, {
  onWin: why => { reason = why; },
  onLose: why => { reason = why; },
});
assert.deepEqual(live.telemetry().spawn, normal.telemetry.spawn);
live.start();
for (let i = 0; i < normal.frames; i++) {
  for (const [key, pressed] of recorded.slice(i * 3, i * 3 + 3)) live.setInput(key, pressed);
  now += 1000 / 60;
  frame(now);
}
const observed = live.telemetry();
assert.equal(observed.phase, 'ended');
assert.equal(reason, normal.reason);
for (const key of ['x', 'y', 'vx', 'vy', 'fuel']) {
  assert.ok(Math.abs(observed[key] - normal.telemetry[key]) < 1e-8, key);
}
assert.ok(Math.abs(observed.angle * 180 / Math.PI - normal.telemetry.angleDeg) < 1e-8);
live.stop();
console.log('PASS Worker input trace reproduces manual-engine rAF trajectory and settlement');
console.log('AUTOPLAY: 4/4 passed');
