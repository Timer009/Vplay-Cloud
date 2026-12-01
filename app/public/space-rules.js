export const SPACE_VISUALS = Object.freeze({
  moon: '月面',
  mars: '火星',
  ice: '冰原',
  europa: '欧罗巴冰蓝',
  io: '木卫一火山',
});

// The same allowlist defines the server validator and model prompt.
export const SPACE_LIMITS = Object.freeze({
  gravity: [28, 65],
  thrust: [115, 170],
  fuel: [60, 130],
  wind: [-6, 6],
  padWidth: [100, 340],
  terrain: ['plain', 'craters', 'ridge'],
  visual: Object.freeze(Object.keys(SPACE_VISUALS)),
  difficulty: ['training', 'standard', 'expert'],
});
const limits = SPACE_LIMITS;

export const SPACE_LEVEL = Object.freeze({
  template: 'space', title: '航天着陆 · 静海',
  gravity: 38, thrust: 135, fuel: 100, wind: 0, padWidth: 240,
  terrain: 'craters', visual: 'moon', difficulty: 'training',
});

/**
 * Validate a client-restored space level against the same allowlist.
 * Constructs a fresh object so unknown/tainted fields cannot reach the game.
 */
export function normalizeSpaceLevel(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.template !== 'space') {
    throw new Error('invalid_space_level');
  }
  const level = { ...SPACE_LEVEL };
  const allowed = new Set(['template', 'title', ...Object.keys(limits)]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new Error(`invalid_space_level: unknown ${key}`);
  }
  for (const [key, values] of Object.entries(limits)) {
    if (!Object.hasOwn(input, key)) continue;
    const value = input[key];
    const valid = typeof values[0] === 'number'
      ? Number.isFinite(value) && value >= values[0] && value <= values[1]
      : values.includes(value);
    if (!valid) throw new Error(`invalid_space_level: ${key}`);
    level[key] = value;
  }
  if (typeof input.title === 'string') level.title = input.title.replace(/[<>]/g, '').slice(0, 80);
  return level;
}
