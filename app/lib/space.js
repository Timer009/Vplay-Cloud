// The same allowlist defines the server validator and model prompt.
const limits = {
  gravity: [28, 65],
  thrust: [115, 170],
  fuel: [60, 130],
  wind: [-6, 6],
  padWidth: [100, 340],
  terrain: ['plain', 'craters', 'ridge'],
  visual: ['moon', 'mars', 'ice'],
  difficulty: ['training', 'standard', 'expert'],
};

export const SPACE_LEVEL = Object.freeze({
  template: 'space', title: '航天着陆 · 静海',
  gravity: 38, thrust: 135, fuel: 100, wind: 0, padWidth: 240,
  terrain: 'craters', visual: 'moon', difficulty: 'training',
});

export const SPACE_PROMPT = `You are Vplay, a 2D spacecraft landing game designer.
Output one flat JSON object with only the requested changes. No code, markdown, title or template fields.
Allowed fields: ${Object.entries(limits).map(([k, values]) =>
  typeof values[0] === 'number' ? `${k} (number, ${values.join(' to ')})` : `${k} (${values.join(' | ')})`
).join('; ')}.
Positive wind pushes right. Higher difficulty tightens safe touchdown speed and angle.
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
