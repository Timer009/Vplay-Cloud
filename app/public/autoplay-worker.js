import './space.js?v=fs06';

const engine = globalThis.VplaySpace;
const FRAME_SECONDS = 1 / 60;
export const MAX_FRAMES = 5400;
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

export function runAutoplay(level, seed, maxFrames = MAX_FRAMES) {
  const result = { seed, build: engine?.build, frames: 0, telemetry: null };
  if (level?.template !== 'space' || !engine?.mountSimulation) {
    return { ...result, status: 'SKIPPED', reason: '当前模板或游戏引擎版本不支持规则验证。' };
  }
  if (!Number.isInteger(seed) || seed < 1 || seed > 2147483647 ||
      !['gravity', 'thrust', 'fuel', 'wind', 'padWidth'].every(key => Number.isFinite(level[key]))) {
    return { ...result, status: 'ERROR', reason: '关卡快照或种子无效。' };
  }

  const deadline = performance.now() + WALL_MS;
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

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  globalThis.onmessage = ({ data }) => {
    globalThis.postMessage(runAutoplay(data?.level, data?.seed));
    globalThis.close();
  };
}
