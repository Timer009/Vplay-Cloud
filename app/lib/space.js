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

export const SPACE_PRESETS = [
  {
    id: 'moon-training',
    description: '入门 · 宽着陆台',
    level: normalizeSpaceLevel({
      ...SPACE_LEVEL, title: '月面训练', gravity: 32, thrust: 145, fuel: 120, padWidth: 330,
    }),
  },
  {
    id: 'mars-crosswind',
    description: '进阶 · 强右侧风',
    level: normalizeSpaceLevel({
      ...SPACE_LEVEL, title: '火星侧风', gravity: 44, thrust: 150, fuel: 105, wind: 6,
      padWidth: 190, terrain: 'ridge', visual: 'mars', difficulty: 'standard',
    }),
  },
  {
    id: 'europa-icefield',
    description: '低重力 · 冰原',
    level: normalizeSpaceLevel({
      ...SPACE_LEVEL, title: '欧罗巴冰原', gravity: 28, thrust: 125, fuel: 92, wind: -1,
      padWidth: 215, terrain: 'plain', visual: 'europa', difficulty: 'standard',
    }),
  },
];

export const SPACE_PROMPT = `You are Vplay, a 2D spacecraft landing game designer.
Output one flat JSON object with only the requested changes. No code, markdown, title or template fields.
Allowed fields: ${Object.entries(limits).map(([k, values]) =>
  typeof values[0] === 'number' ? `${k} (number, ${values.join(' to ')})` : `${k} (${values.join(' | ')})`
).join('; ')}.
Positive wind pushes right. Higher difficulty tightens safe touchdown speed and angle.
Visual names: ${Object.entries(SPACE_VISUALS).map(([id, label]) => `${id} = ${label}`).join(', ')}.
Omitted fields keep their current values. Interpret the request in the context of the current level.`;

export function applySpacePatch(base, patch) {
  const level = { ...base };
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('invalid_space_patch');
  }
  for (const [key, values] of Object.entries(limits)) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = patch[key];
    const valid = typeof values[0] === 'number'
      ? Number.isFinite(value) && value >= values[0] && value <= values[1]
      : values.includes(value);
    if (!valid) throw new Error(`invalid_space_patch: ${key}`);
    level[key] = value;
  }
  return { level, adjustments: [] };
}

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

export function mockSpacePatch(task, base) {
  switch (task) {
    case 'physics': return { gravity: base.gravity === 28 ? 38 : 28, thrust: 145, wind: 3 };
    case 'theme': return { visual: base.visual === 'mars' ? 'ice' : 'mars' };
    case 'difficulty': return { difficulty: base.difficulty === 'training' ? 'standard' : 'training', fuel: 90 };
    default: return { padWidth: base.padWidth === 310 ? 240 : 310, terrain: base.terrain === 'ridge' ? 'craters' : 'ridge' };
  }
}
