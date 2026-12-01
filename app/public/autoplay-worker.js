import './space.js?v=fs06';
import { SPACE_LIMITS, normalizeSpaceLevel } from './space-rules.js?v=fs07';

const engine = globalThis.VplaySpace;
const FRAME_SECONDS = 1 / 60;
export const MAX_FRAMES = 5400;
export const MAX_REPAIR_FRAMES = 24000;
const MAX_CANDIDATES = 10;
const WALL_MS = 6000;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

// T01 / FS02 (64f37a0) control law. It only chooses the three player inputs.
function control(telemetry, level) {
  const { center, padY } = engine.geometry;
  const altitude = padY - 14 - telemetry.y;
  const desired = clamp((center - telemetry.x) * 0.006 - telemetry.vx * 0.15, -0.5, 0.5)
    * (altitude < 45 ? 0.25 : 1);
  const angleError = desired - telemetry.angle;
  const verticalAccel = Math.max(1, level.thrust * Math.cos(telemetry.angle) - level.gravity);
  const stopSpeed = Math.sqrt(2 * verticalAccel * Math.max(0, altitude - 6));
  const targetVy = clamp(stopSpeed * 0.5, 2.2, 28);
  return { left: angleError < -0.018, right: angleError > 0.018, thrust: telemetry.vy > targetVy + 0.15 };
}

export function runAutoplay(level, seed, maxFrames = MAX_FRAMES, deadline = performance.now() + WALL_MS) {
  const result = { seed, build: engine?.build, frames: 0, telemetry: null };
  if (level?.template !== 'space' || !engine?.mountSimulation) {
    return { ...result, status: 'SKIPPED', reason: '当前模板或游戏引擎版本不支持规则验证。' };
  }
  if (!Number.isInteger(seed) || seed < 1 || seed > 2147483647 ||
      !['gravity', 'thrust', 'fuel', 'wind', 'padWidth'].every(key => Number.isFinite(level[key]))) {
    return { ...result, status: 'ERROR', reason: '关卡快照或种子无效。' };
  }

  const frameLimit = Math.min(MAX_FRAMES, maxFrames);
  let conclusion;
  try {
    engine.mountSimulation({ ...level, spawnSeed: seed }, {
      onWin: reason => { conclusion = { status: 'PASS', reason }; },
      onLose: reason => { conclusion = { status: 'NOT_PROVEN', reason }; },
    });
    engine.start();
    while (!conclusion && result.frames < frameLimit && performance.now() < deadline) {
      const input = control(engine.telemetry(), level);
      for (const key of Object.keys(input)) engine.setInput(key, input[key]);
      engine.stepSimulation(FRAME_SECONDS);
      result.frames++;
    }
    const { x, y, vx, vy, angle, fuel, spawn } = engine.telemetry();
    result.telemetry = { x, y, vx, vy, angleDeg: angle * 180 / Math.PI, fuel, spawn };
    result.simulatedSeconds = result.frames * FRAME_SECONDS;
    return { ...result, ...(conclusion || {
      status: 'TIMEOUT',
      reason: result.frames === frameLimit ? '已达到模拟帧数上限。' : '已达到模拟运行时间上限。',
    }) };
  } catch {
    return { ...result, status: 'ERROR', reason: '游戏引擎未能完成模拟。' };
  } finally {
    engine.stop();
  }
}

// FS04 (18a1196) single-parameter neighborhood, small changes before large ones.
export function repairCandidates(level) {
  const candidates = [];
  for (const step of [1, 2]) {
    const values = {
      gravity: level.gravity - 5 * step,
      thrust: level.thrust + 10 * step,
      fuel: level.fuel + 20 * step,
      padWidth: level.padWidth + 40 * step,
      wind: Math.sign(level.wind) * Math.max(0, Math.abs(level.wind) - 2 * step),
    };
    for (const [key, value] of Object.entries(values)) {
      const after = Number(value.toFixed(2));
      const before = level[key];
      const [min, max] = SPACE_LIMITS[key];
      if (after === before || after < min || after > max || candidates.some(c => c.key === key && c.after === after)) continue;
      candidates.push({ key, before, after });
    }
  }
  return candidates;
}

export function runRepair(level, seed, maxFrames = MAX_REPAIR_FRAMES) {
  const result = { seed, build: engine?.build, attempted: 0, frames: 0 };
  const deadline = performance.now() + WALL_MS;
  const frameLimit = Math.min(maxFrames, MAX_REPAIR_FRAMES);
  let base;
  try {
    base = normalizeSpaceLevel(level);
    if (!engine?.mountSimulation || !Number.isInteger(seed) || seed < 1 || seed > 2147483647) throw new Error();
  } catch {
    return { ...result, status: 'ERROR', reason: '关卡快照、种子或验证引擎无效。' };
  }

  let incomplete = false;
  for (const change of repairCandidates(base).slice(0, MAX_CANDIDATES)) {
    if (result.frames >= frameLimit || performance.now() >= deadline) {
      return { ...result, status: 'TIMEOUT', reason: '已达到搜索的总帧数或时间上限。' };
    }
    const next = normalizeSpaceLevel({ ...base, [change.key]: change.after });
    const verification = runAutoplay(next, seed, frameLimit - result.frames, deadline);
    result.attempted++;
    result.frames += verification.frames;
    if (performance.now() >= deadline) {
      return { ...result, status: 'TIMEOUT', reason: '已达到搜索的时间上限。' };
    }
    if (verification.status === 'PASS') return { ...result, status: 'FOUND', change, verification };
    if (verification.status === 'ERROR' || verification.status === 'SKIPPED') {
      return { ...result, status: 'ERROR', reason: verification.reason };
    }
    incomplete ||= verification.status === 'TIMEOUT';
  }
  return incomplete
    ? { ...result, status: 'TIMEOUT', reason: '候选复跑未全部完成。' }
    : { ...result, status: 'NO_SOLUTION', reason: '本轮未找到通过复跑的单参数修正。' };
}

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  globalThis.onmessage = ({ data }) => {
    globalThis.postMessage(data?.type === 'repair'
      ? runRepair(data.level, data.seed) : runAutoplay(data?.level, data?.seed));
    globalThis.close();
  };
}
