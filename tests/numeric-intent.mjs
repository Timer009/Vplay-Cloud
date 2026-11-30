import { parseNumericIntent } from '../app/lib/numeric-intent.js';
import { applySpacePatch, SPACE_LEVEL, normalizeSpaceLevel } from '../app/lib/space.js';
import { check, summary } from './_util.mjs';

const base38 = { ...SPACE_LEVEL, gravity: 38 };
const base65 = { ...SPACE_LEVEL, gravity: 65 };
const base28 = { ...SPACE_LEVEL, gravity: 28 };

let r = parseNumericIntent('重力增加80%', base38);
check('38 +80% = 68.4, out of range', r?.error === 'numeric_target_out_of_range' && r.numeric.mathTarget === 68.4 &&
  r.numeric.allowed[0] === 28 && r.numeric.allowed[1] === 65 && r.numeric.nearest === 65, JSON.stringify(r));

r = parseNumericIntent('重力降低80%', base65);
check('65 -80% = 13, out of range, nearest 28', r?.error === 'numeric_target_out_of_range' && r.numeric.mathTarget === 13 &&
  r.numeric.nearest === 28, JSON.stringify(r));

r = parseNumericIntent('重力增加80%', base28);
check('28 +80% = 50.4 accepted, decimal preserved', !r?.error && r.patch.gravity === 50.4 && r.onlyNumeric === true, JSON.stringify(r));

r = parseNumericIntent('重力设置为45', base38);
check('direct gravity 45', !r?.error && r.patch.gravity === 45 && r.operation === 'absolute', JSON.stringify(r));

const merged = applySpacePatch(base38, { gravity: 45 });
check('single field preserves other parameters', merged.level.gravity === 45 && merged.level.thrust === 135 &&
  merged.level.fuel === 100 && merged.level.wind === 0 && merged.level.padWidth === 240, JSON.stringify(merged.level));

r = parseNumericIntent('重力增加80%，换成火星主题', base28);
check('mixed numeric + theme keeps semantic remainder', !r?.error && r.patch.gravity === 50.4 && r.onlyNumeric === false && /火星/.test(r.remainder), JSON.stringify(r));

r = parseNumericIntent('重力增加80个百分点', base38);
check('percentage points on gravity is explicitly ambiguous', r?.error === 'numeric_ambiguous' && /百分点/.test(r.numeric.message), JSON.stringify(r));

r = parseNumericIntent('温度设置为30', base38);
check('unknown numeric field rejected', r?.error === 'unsupported_field' && /温度/.test(r.numeric.message), JSON.stringify(r));

r = parseNumericIntent('重力设置为70', base38);
check('direct gravity 70 rejects with math target/range/nearest', r?.error === 'numeric_target_out_of_range' &&
  r.numeric.mathTarget === 70 && r.numeric.nearest === 65, JSON.stringify(r));

r = parseNumericIntent('侧风设置为-4', base38);
check('negative direct wind accepted', !r?.error && r.patch.wind === -4, JSON.stringify(r));

r = parseNumericIntent('重力增加10%', base38);
check('in-range percentage computes 41.8', !r?.error && r.patch.gravity === 41.8, JSON.stringify(r));

r = parseNumericIntent('重力从28增加80%', base28);
check('"从28增加80%" still deterministic', !r?.error && r.patch.gravity === 50.4 && r.onlyNumeric === true, JSON.stringify(r));

r = parseNumericIntent('重力增加5', base38);
check('absolute delta +5 -> 43', !r?.error && r.patch.gravity === 43 && r.unit === 'absolute_delta', JSON.stringify(r));

r = parseNumericIntent('重力减少5', base38);
check('absolute delta -5 -> 33', !r?.error && r.patch.gravity === 33, JSON.stringify(r));

r = parseNumericIntent('重力为45', base38);
check('direct "重力为45"', !r?.error && r.patch.gravity === 45, JSON.stringify(r));

const restored = normalizeSpaceLevel({ template: 'space', gravity: 50.4, thrust: 135, fuel: 100, wind: 0, padWidth: 240, terrain: 'craters', visual: 'mars', difficulty: 'training', title: '恢复' });
check('restore validator keeps valid state', restored.gravity === 50.4 && restored.visual === 'mars' && restored.title === '恢复', JSON.stringify(restored));
let threw = false;
try { normalizeSpaceLevel({ template: 'space', gravity: 70, extra: true }); } catch { threw = true; }
check('restore validator rejects out-of-range/unknown fields', threw);

const ok = summary('NUMERIC INTENT');
process.exit(ok ? 0 : 1);
