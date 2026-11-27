/**
 * Level schema: the ONLY thing the model is allowed to produce.
 * No code, no shell, no filesystem paths — pure game design parameters.
 */

export const RANGES = {
  width: [1600, 4200],
  gravity: [500, 2200],
  moveSpeed: [140, 520],
  jumpVelocity: [380, 900],
  timeLimitSec: [25, 180],
  lives: [1, 5],
  playerSize: [14, 36],
};

export const MAX = { platforms: 26, coins: 24, hazards: 10 };

const HEX = /^#[0-9a-fA-F]{6}$/;

export const DEFAULT_LEVEL = {
  title: 'Lumen Run',
  theme: { sky: '#0b1020', ground: '#1b2542', accent: '#4cc9f0' },
  physics: { gravity: 1150, moveSpeed: 300, jumpVelocity: 620 },
  rules: { timeLimitSec: 75, lives: 3 },
  player: { size: 22 },
  level: {
    width: 2600,
    platforms: [
      [0, 520, 900, 60],
      [980, 470, 320, 24],
      [1390, 410, 260, 24],
      [1740, 470, 300, 24],
      [2140, 520, 460, 60],
      [1180, 330, 160, 20],
    ],
    coins: [
      [1020, 420], [1120, 420], [1250, 380], [1450, 360], [1520, 360],
      [1800, 420], [1900, 420], [2200, 470], [2320, 470], [2440, 470],
    ],
    hazards: [[1500, 500, 90, 20], [2260, 500, 70, 20]],
    goal: [2440, 460],
  },
};

function num(v, [lo, hi], fallback) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(n * 100) / 100));
}

function colour(v, fallback) {
  return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback;
}

export function sanitizeText(v, maxLen, fallback) {
  if (typeof v !== 'string') return fallback;
  // strip control chars, collapse whitespace, hard cap
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, maxLen) : fallback;
}

/** Accept [x,y] / [x,y,w,h] tuples, reject anything else. */
function rect(v, base, width, height) {
  if (!Array.isArray(v) || v.length < 2) return null;
  const [x, y, w, h] = v;
  if (![x, y].every((n) => Number.isFinite(Number(n)))) return null;
  return [
    num(x, [0, base], 0),
    num(y, [0, 900], 0),
    num(w ?? width, [20, 900], width),
    num(h ?? height, [10, 120], height),
  ];
}

/**
 * 「未被要求修改的字段默认保留」的结构化规则（不依赖提示词本身）。
 *
 * 真实模型的行为（D06/D07 两次云端实测）：让它「加三个平台」，它会把 hazards 整段删掉。
 * 这类「顺手删」会悄悄改变关卡难度，必须在合并层拦住，而不是只靠系统提示词。
 *
 * 判定顺序：
 *   1. patch 没给该字段       → 保留基线（schema 本就写着「omitted fields keep current value」）
 *   2. patch 给了但更少       → 让删：仅当「明确删除该字段」或「明确要求重做关卡」
 *   3. 其余情况               → 采用模型的数组
 */
const INTENT_DELETE = /删除|删掉|去掉|移除|清空|不要|取消|撤掉|拿掉|remove|delete|clear|drop/i;
const INTENT_REDESIGN = /重新设计|重新做|重做|重构|换一套|全新的?关卡|改版|redesign|rebuild/i;
const FIELD_WORDS = {
  hazards: /陷阱|障碍|地雷|危险区|尖刺|hazard|trap|spike|mine/i,
  coins: /金币|硬币|收集物|coin|collectible/i,
  platforms: /平台|台阶|地形|platform|ledge|terrain/i,
};

/**
 * 是否允许改动这个数组字段。
 * D09 实测暴露的缺口：只防「变少」，模型把金币 10→12 照样通过（用户没要求加金币）。
 * 现在改成严格版：**没提到这个字段就一个都不许改**（增、删、改都算）。
 * 允许的情况只有三种：
 *   ① 提示词明确提到该字段（"加三个平台" → platforms 可改）
 *   ② 明确要求重做关卡
 *   ③ 明确要删该字段（"去掉陷阱"）
 */
/**
 * 提示词里是否对这个字段说了"别动/保持"。
 * 按**小句**判定（逗号、句号断句），避免"不要改重力，只把天空改深"误锁天空。
 */
const INTENT_KEEP = /不要|别|不用|无需|保持|保留|维持|原样|不变|不动|不改|keep|don'?t|leave/i;
const CLAUSE_SEP = ['，', '。', '；', '！', '？', '、', ',', ';', '!', '?', '\n'];

function lockedNear(word, prompt) {
  const text = String(prompt);
  const m = text.match(word);
  if (!m) return false;
  const i = m.index;
  let start = 0;
  for (const p of CLAUSE_SEP) { const j = text.lastIndexOf(p, i); if (j > start) start = j + 1; }
  let end = text.length;
  for (const p of CLAUSE_SEP) { const j = text.indexOf(p, i + m[0].length); if (j !== -1 && j < end) end = j; }
  return INTENT_KEEP.test(text.slice(start, end));
}

function changeAllowed(field, prompt) {
  if (lockedNear(FIELD_WORDS[field], prompt)) return false;  // 点名了但要求别动
  if (INTENT_REDESIGN.test(prompt)) return true;
  return FIELD_WORDS[field].test(prompt);
}

/** 标量字段的"点名式锁定"：只有明确说了别动才拦，其余保持模型的语义自由度 */
const SCALARS = [
  { key: 'sky', word: /天空|背景|天色|sky/i, get: (o) => o.theme.sky, set: (o, v) => { o.theme.sky = v; } },
  { key: 'ground', word: /地面|地表/i, get: (o) => o.theme.ground, set: (o, v) => { o.theme.ground = v; } },
  { key: 'accent', word: /强调色|点缀/i, get: (o) => o.theme.accent, set: (o, v) => { o.theme.accent = v; } },
  { key: 'gravity', word: /重力|引力/i, get: (o) => o.physics.gravity, set: (o, v) => { o.physics.gravity = v; } },
  { key: 'moveSpeed', word: /移动速度|移速|跑速/i, get: (o) => o.physics.moveSpeed, set: (o, v) => { o.physics.moveSpeed = v; } },
  { key: 'jumpVelocity', word: /跳跃力|弹跳|跳跃高度/i, get: (o) => o.physics.jumpVelocity, set: (o, v) => { o.physics.jumpVelocity = v; } },
  { key: 'timeLimitSec', word: /限时|时间限制|倒计时/i, get: (o) => o.rules.timeLimitSec, set: (o, v) => { o.rules.timeLimitSec = v; } },
  { key: 'lives', word: /命数|生命|几条命/i, get: (o) => o.rules.lives, set: (o, v) => { o.rules.lives = v; } },
];

/**
 * Merge an untrusted model patch onto a trusted base level.
 * Every field is clamped; unknown fields are dropped by construction.
 * 返回 { level, adjustments } —— adjustments 记录被强制保留的字段，便于前端如实告知。
 */
export function applyPatchDetailed(base, patch, opts = {}) {
  const prompt = typeof opts.prompt === 'string' ? opts.prompt : '';
  const adjustments = [];

  const p = patch && typeof patch === 'object' ? patch : {};
  const lv = { ...base, theme: { ...base.theme }, physics: { ...base.physics }, rules: { ...base.rules }, player: { ...base.player }, level: { ...base.level } };

  lv.title = sanitizeText(p.title, 40, base.title);
  lv.theme = {
    sky: colour(p?.theme?.sky, base.theme.sky),
    ground: colour(p?.theme?.ground, base.theme.ground),
    accent: colour(p?.theme?.accent, base.theme.accent),
  };
  lv.physics = {
    gravity: num(p?.physics?.gravity, RANGES.gravity, base.physics.gravity),
    moveSpeed: num(p?.physics?.moveSpeed, RANGES.moveSpeed, base.physics.moveSpeed),
    jumpVelocity: num(p?.physics?.jumpVelocity, RANGES.jumpVelocity, base.physics.jumpVelocity),
  };
  lv.rules = {
    timeLimitSec: num(p?.rules?.timeLimitSec, RANGES.timeLimitSec, base.rules.timeLimitSec),
    lives: num(p?.rules?.lives, RANGES.lives, base.rules.lives),
  };
  lv.player = { size: num(p?.player?.size, RANGES.playerSize, base.player.size) };

  // 标量：提示词里明确说"别动 X"时，把模型改的值退回去
  for (const f of SCALARS) {
    if (lockedNear(f.word, prompt) && String(f.get(lv)) !== String(f.get(base))) {
      f.set(lv, f.get(base));
      adjustments.push(`kept:${f.key}`);
    }
  }

  const width = num(p?.level?.width, RANGES.width, base.level.width);
  lv.level = { width, platforms: [], coins: [], hazards: [], goal: [...base.level.goal] };

  // 数组型字段：没提到 → 严格保留基线（增删改都拦）；提到 → 允许模型改
  const arrays = [
    { key: 'platforms', base: base.level.platforms, max: MAX.platforms, w: 240, h: 24, map: (r) => r },
    { key: 'coins', base: base.level.coins, max: MAX.coins, w: 16, h: 16, map: (r) => [r[0], r[1]] },
    { key: 'hazards', base: base.level.hazards, max: MAX.hazards, w: 80, h: 20, map: (r) => r },
  ];
  for (const f of arrays) {
    const proposed = Array.isArray(p?.level?.[f.key]) ? p.level[f.key] : null;
    let useProposed = false;
    if (proposed) {
      useProposed = changeAllowed(f.key, prompt);
      if (!useProposed) adjustments.push(`kept:${f.key}`);
    } else {
      // 模型没提到这个字段 → 按 schema 语义保留基线
      if (f.base.length) adjustments.push(`kept:${f.key}`);
    }
    const src = useProposed ? proposed : f.base;
    for (const item of src.slice(0, f.max)) {
      const r = rect(item, width, f.w, f.h);
      if (r) lv.level[f.key].push(f.map(r));
    }
  }
  const goal = rect(p?.level?.goal, width, 26, 26);
  if (goal) lv.level.goal = [goal[0], goal[1]];

  return { level: ensurePlayable(lv), adjustments };
}

/** 兼容旧签名：只要关卡 */
export function applyPatch(base, patch, opts) {
  return applyPatchDetailed(base, patch, opts).level;
}

/** Structural guarantees so a model can never produce an unplayable/empty level. */
export function ensurePlayable(lv) {
  const L = lv.level;
  L.width = num(L.width, RANGES.width, 2600);

  // always keep a floor
  const hasFloor = L.platforms.some(([, y, , h]) => y >= 500 && h >= 40);
  if (!hasFloor) L.platforms.unshift([0, 520, Math.max(900, L.width * 0.45), 60]);
  if (L.platforms.length < 3) {
    L.platforms.push([L.width * 0.5, 440, 240, 24], [L.width * 0.72, 380, 220, 24]);
  }

  // spawn is always safe: clear hazards near the start
  L.hazards = L.hazards.filter(([x]) => x > 220);

  // put the goal on top of the right-most platform
  const sorted = [...L.platforms].sort((a, b) => b[0] - a[0]);
  const top = sorted[0];
  L.goal = [Math.min(top[0] + top[2] / 2, L.width - 40), Math.max(60, top[1] - 40)];

  // drop coins buried inside platforms
  L.coins = L.coins.filter(([cx, cy]) => !L.platforms.some(([px, py, pw, ph]) => cx > px && cx < px + pw && cy > py && cy < py + ph));

  // guarantee some collectibles
  if (L.coins.length < 4) {
    L.coins = L.platforms.slice(0, 6).map(([px, py, pw]) => [px + pw / 2, py - 34]);
  }
  return lv;
}

export function validateLevel(lv) {
  const errors = [];
  if (!lv || typeof lv !== 'object') return ['level is not an object'];
  if (!lv.level || !Array.isArray(lv.level.platforms)) errors.push('missing platforms');
  else if (lv.level.platforms.length < 1) errors.push('no platforms');
  if (lv.level && (!Array.isArray(lv.level.goal) || lv.level.goal.length !== 2)) errors.push('bad goal');
  if (!lv.physics || !Number.isFinite(lv.physics.gravity)) errors.push('bad physics');
  return errors;
}
