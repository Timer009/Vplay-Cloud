import { SPACE_LEVEL, SPACE_LIMITS, SPACE_VISUALS, normalizeSpaceLevel } from '../public/space-rules.js';
export { SPACE_LEVEL, SPACE_LIMITS, SPACE_VISUALS, normalizeSpaceLevel };

const limits = SPACE_LIMITS;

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

export const SPACE_REPAIR_CHALLENGE = {
  seed: 16,
  level: normalizeSpaceLevel({
    ...SPACE_LEVEL, title: '着陆验证挑战', gravity: 65, thrust: 115, fuel: 60,
    wind: 6, padWidth: 100, terrain: 'ridge', visual: 'mars', difficulty: 'expert',
  }),
};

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

export function mockSpacePatch(task, base) {
  switch (task) {
    case 'physics': return { gravity: base.gravity === 28 ? 38 : 28, thrust: 145, wind: 3 };
    case 'theme': return { visual: base.visual === 'mars' ? 'ice' : 'mars' };
    case 'difficulty': return { difficulty: base.difficulty === 'training' ? 'standard' : 'training', fuel: 90 };
    default: return { padWidth: base.padWidth === 310 ? 240 : 310, terrain: base.terrain === 'ridge' ? 'craters' : 'ridge' };
  }
}
