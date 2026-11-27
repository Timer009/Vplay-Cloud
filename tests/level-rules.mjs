/* D07：合并层的「未要求修改的字段默认保留」规则回归。
   真实模型行为：让它「加三个平台」，它会把 hazards 整段删掉（D06/D07 云端各复现一次）。
   这里不测服务器，只测 level.js 的结构化判定——因为这才是拦截点，不是提示词。 */
import { applyPatch, applyPatchDetailed, DEFAULT_LEVEL, ensurePlayable } from '../app/lib/level.js';
import { check, summary } from './_util.mjs';

const base = structuredClone(DEFAULT_LEVEL);
const count = (lv, k) => lv.level[k].length;
const has = (arr, tag) => arr.includes(tag);

// ── 1 模型完全没提数组字段（只改主题）→ 三组数组都必须保留 ─────────
{
  const r = applyPatchDetailed(base, { theme: { sky: '#101030' } }, { prompt: '天空改成深色' });
  check('未提 hazards → 保留基线数量', count(r.level, 'hazards') === count(base, 'hazards'), `${count(r.level, 'hazards')} vs ${count(base, 'hazards')}`);
  check('未提 platforms → 保留基线数量', count(r.level, 'platforms') === count(base, 'platforms'), `${count(r.level, 'platforms')}`);
  check('未提 coins → 保留基线数量', count(r.level, 'coins') === count(base, 'coins'), `${count(r.level, 'coins')}`);
  check('主题改动照常生效', r.level.theme.sky === '#101030', r.level.theme.sky);
  check('adjustments 记录了保留项', has(r.adjustments, 'kept:hazards') && has(r.adjustments, 'kept:platforms'), r.adjustments.join(','));
}

// ── 2 模型显式给空数组，但用户没要求删 → 仍保留 ─────────────────
{
  const r = applyPatchDetailed(base, { level: { hazards: [], platforms: base.level.platforms } }, { prompt: '加三个间距很大的浮空平台' });
  check('显式 hazards:[] 但未要求删除 → 保留', count(r.level, 'hazards') === count(base, 'hazards'), `${count(r.level, 'hazards')}`);
  check('该情况写入 kept:hazards', has(r.adjustments, 'kept:hazards'), r.adjustments.join(','));
}

// ── 3 用户明确要求删陷阱 → 允许清空 ─────────────────────────────
{
  const r = applyPatchDetailed(base, { level: { hazards: [], platforms: base.level.platforms } }, { prompt: '去掉所有陷阱，让关卡简单点' });
  check('明确要求删陷阱 → 允许清空', count(r.level, 'hazards') === 0, `${count(r.level, 'hazards')}`);
  check('该情况不再记录 kept:hazards', !has(r.adjustments, 'kept:hazards'), r.adjustments.join(','));
}

// ── 4 明确要求重做关卡 → 允许整体替换 ───────────────────────────
{
  const r = applyPatchDetailed(base, { level: { hazards: [], platforms: [[0, 520, 900, 60], [1200, 450, 200, 24], [1700, 400, 200, 24]] } }, { prompt: '重新设计这个关卡' });
  check('明确重做 → 允许用更少的平台', count(r.level, 'platforms') <= 4, `${count(r.level, 'platforms')}`);
  check('明确重做 → 允许清空 hazards', count(r.level, 'hazards') === 0, `${count(r.level, 'hazards')}`);
}

// ── 5 增加危险物（不是删除）→ 必须采用 ──────────────────────────
{
  const more = [...base.level.hazards, [900, 540, 90, 20], [1600, 540, 90, 20]];
  const r = applyPatchDetailed(base, { level: { hazards: more } }, { prompt: '多放两个陷阱增加难度' });
  check('增加 hazards → 采用模型结果', count(r.level, 'hazards') >= base.level.hazards.length, `${count(r.level, 'hazards')}`);
  check('增加场景不产生 kept:hazards', !has(r.adjustments, 'kept:hazards'), r.adjustments.join(','));
}

// ── 6 只删金币但用户说要删金币 → 允许；同时 hazards 不受牵连 ────
{
  const r = applyPatchDetailed(base, { level: { coins: [] } }, { prompt: '把金币都删掉' });
  check('明确删金币 → 采用空数组（不足 4 个时由 ensurePlayable 兜底补）',
    !has(r.adjustments, 'kept:coins') && count(r.level, 'coins') < count(base, 'coins'),
    `coins=${count(r.level, 'coins')}，adjustments=${r.adjustments.join(',') || '无'}`);
  check('删金币不牵连 hazards', count(r.level, 'hazards') === count(base, 'hazards'), `${count(r.level, 'hazards')}`);
}

// ── 7 向后兼容：applyPatch 仍返回关卡本体 ───────────────────────
{
  const lv = applyPatch(base, { physics: { gravity: 900 } });
  check('applyPatch 仍返回关卡对象', lv && lv.level && lv.physics.gravity === 900, String(lv?.physics?.gravity));
}

// ── 8 可玩性兜底没被破坏 ────────────────────────────────────────
{
  const lv = ensurePlayable(structuredClone({ ...base, level: { ...base.level, platforms: [], coins: [], hazards: [] } }));
  check('ensurePlayable 仍补地板', lv.level.platforms.length >= 3, `${lv.level.platforms.length}`);
  check('ensurePlayable 仍补金币（不足 4 时按平台生成）', lv.level.coins.length > 0, `${lv.level.coins.length}`);
  check('ensurePlayable 仍生成 goal', Array.isArray(lv.level.goal) && lv.level.goal.length === 2, JSON.stringify(lv.level.goal));
}

// ── 9 D09 实测缺口：没要求加金币，模型把 10→12 也放过去了 ─────────
{
  const grown = [...base.level.coins, [700, 460], [760, 460]];
  const r = applyPatchDetailed(base, { level: { coins: grown, platforms: [...base.level.platforms, [2200, 420, 200, 24]] } }, { prompt: '加两段窄平台，并把天空改成深空紫' });
  check('未提到金币 → 模型多加的金币被丢弃', count(r.level, 'coins') === count(base, 'coins'), `${count(r.level, 'coins')} vs ${count(base, 'coins')}`);
  check('提到平台 → 平台增加仍生效', count(r.level, 'platforms') === count(base, 'platforms') + 1, `${count(r.level, 'platforms')}`);
  check('丢弃金币写入 kept:coins', has(r.adjustments, 'kept:coins'), r.adjustments.join(','));
}

// ── 10 未提到陷阱时，模型多加陷阱也必须丢弃 ────────────────────
{
  const grown = [...base.level.hazards, [900, 540, 90, 20]];
  const r = applyPatchDetailed(base, { level: { hazards: grown } }, { prompt: '把天空改成深空紫' });
  check('未提到陷阱 → 多加的陷阱被丢弃', count(r.level, 'hazards') === count(base, 'hazards'), `${count(r.level, 'hazards')}`);
  check('该情况写入 kept:hazards', has(r.adjustments, 'kept:hazards'), r.adjustments.join(','));
}

// ── 11 提到陷阱但只是加（不是删）→ 允许 ──────────────────────
{
  const grown = [...base.level.hazards, [900, 540, 90, 20]];
  const r = applyPatchDetailed(base, { level: { hazards: grown } }, { prompt: '多放一个陷阱增加难度' });
  check('明确要求加陷阱 → 采用模型结果', count(r.level, 'hazards') === grown.length, `${count(r.level, 'hazards')}`);
}

// ── 12 点名但要求"别动" → 必须锁住（数组）──────────────────────
{
  const r = applyPatchDetailed(base, { level: { platforms: [...base.level.platforms, [2200, 420, 200, 24]] , coins: [...base.level.coins, [700, 460]] } }, { prompt: '平台保持不变，金币也别动，只把天空改深一点' });
  check('点名平台但说"保持不变" → 平台锁定', count(r.level, 'platforms') === count(base, 'platforms'), `${count(r.level, 'platforms')}`);
  check('点名金币但说"别动" → 金币锁定', count(r.level, 'coins') === count(base, 'coins'), `${count(r.level, 'coins')}`);
}

// ── 13 点名"别动重力" → 标量锁定 ─────────────────────────────
{
  const r = applyPatchDetailed(base, { physics: { gravity: 800 }, theme: { sky: '#123456' } }, { prompt: '不要改重力，只把天空改成深色' });
  check('明确"不要改重力" → 重力锁定', r.level.physics.gravity === base.physics.gravity, `${r.level.physics.gravity}`);
  check('同句里的天空仍可改', r.level.theme.sky === '#123456', r.level.theme.sky);
  check('锁定写入 kept:gravity', has(r.adjustments, 'kept:gravity'), r.adjustments.join(','));
}

// ── 14 没提重力 → 标量允许随语义变化（这是刻意保留的自由度）──
{
  const r = applyPatchDetailed(base, { physics: { gravity: 900 } }, { prompt: '让关卡简单一点' });
  check('未提重力时允许随语义调整（记录该边界）', r.level.physics.gravity === 900, `${r.level.physics.gravity}`);
}

// ── 15 "保持X不变"不应误伤同一句里点名的另一个字段 ─────────────
{
  const r = applyPatchDetailed(base, { theme: { sky: '#333333' }, level: { platforms: [...base.level.platforms, [2200, 420, 200, 24]] } }, { prompt: '保持金币不变，加一个平台，天空改暗' });
  check('"保持金币不变" 不影响平台增改', count(r.level, 'platforms') === count(base, 'platforms') + 1, `${count(r.level, 'platforms')}`);
  check('"保持金币不变" 不影响天空改动', r.level.theme.sky === '#333333', r.level.theme.sky);
}

summary('LEVEL-RULES');

