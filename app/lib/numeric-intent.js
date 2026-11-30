import { SPACE_LIMITS, SPACE_LEVEL } from './space.js';

/**
 * Deterministic parser for explicit numeric requests on the space template.
 * It never calls a model and never clamps a target silently.
 *
 * Supported:
 *   "重力增加 80%" / "重力降低 80％"
 *   "重力增加 80 个百分点"  -> ambiguous on a non-percentage parameter
 *   "重力设置为 45" / "把重力调到 45"
 * Explicit values may be decimals and are preserved (not rounded to integers).
 */

const FIELDS = [
  { key: 'padWidth', label: '平台宽度', re: /平台宽度|着陆台宽度|着陆台|平台宽|平台/g },
  { key: 'gravity', label: '重力', re: /重力|引力/g },
  { key: 'thrust', label: '推力', re: /推力/g },
  { key: 'fuel', label: '燃料', re: /燃料/g },
  { key: 'wind', label: '侧风', re: /侧风|风力/g },
];

const NUM = '(\\d+(?:\\.\\d+)?)';
const VERB = '(增加|提高|提升|增大|降低|减少|减小|减|加)';
const REL_RE = new RegExp(`${VERB}\\s*(?:了)?\\s*${NUM}\\s*(％|%|个百分点|百分点)`, 'i');
const ABS_RE = new RegExp(`(?:设置为|设为|调到|调为|调整到|改为|改成|变成|设成|调成|为|等于|=)\\s*(-?\\d+(?:\\.\\d+)?)`, 'i');
const DELTA_RE = new RegExp(`${VERB}\\s*(?:了)?\\s*${NUM}`, 'i');
const FIELD_NUM_RE = new RegExp(`(?:^|[\\s，,、:：])${NUM}\\s*$`, 'i');
const UNKNOWN_FIELD_RE = /(?:把|将|请)?\s*([\u4e00-\u9fa5]{2,8})\s*(?:增加|提高|提升|增大|降低|减少|减小|减|设置为|设为|调到|调为|调整到|改为|改成|变成|设成|调成|为|等于|=)\s*-?\d+(?:\.\d+)?/;

const INCREASE = new Set(['增加', '提高', '提升', '增大', '加']);

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function clampNearest(v, [min, max]) {
  return Math.min(max, Math.max(min, v));
}

function findField(text) {
  for (const field of FIELDS) {
    field.re.lastIndex = 0;
    const m = field.re.exec(text);
    if (m) return { ...field, index: m.index, token: m[0] };
  }
  return null;
}

/**
 * Remove the numeric clause so we can tell whether the request also contains
 * semantic work (theme, difficulty, etc.).
 */
function semanticRemainder(prompt, field, clause) {
  let s = prompt;
  if (field) s = s.replace(field.token, ' ');
  if (clause) s = s.replace(clause, ' ');
  // "从38增加80%" / "当前38" 里的旧值只是上下文，不是需要 AI 处理的语义。
  s = s.replace(/(?:从|由|当前|现在|原本)\s*\d+(?:\.\d+)?/g, ' ');
  s = s.replace(/(^|[\s，,、:：])\d+(?:\.\d+)?(?=[\s，,、:：]|$)/g, ' ');
  s = s.replace(/[，,。；;、:：\s]/g, ' ')
    .replace(/(请|帮我|帮忙|把|将|让|一下|调整|修改|设置|改为|改成|的|为|到)/g, ' ')
    .replace(/\s+/g, '')
    .trim();
  return s;
}

export function parseNumericIntent(prompt, base = SPACE_LEVEL) {
  if (typeof prompt !== 'string' || base?.template !== 'space') return null;
  const text = prompt.trim();
  if (!text) return null;

  // Find the field first; a numeric request without a known field is rejected
  // when it clearly addresses an unsupported field, otherwise left to AI.
  const field = findField(text);
  if (!field) {
    const unknown = UNKNOWN_FIELD_RE.exec(text);
    if (unknown) {
      return {
        error: 'unsupported_field',
        numeric: {
          field: null, label: unknown[1],
          message: `“${unknown[1]}”不是航天模板的可修改数值字段。可修改：重力、推力、燃料、侧风、平台宽度。`,
        },
      };
    }
    return null;
  }

  // Look at the field's local window, plus a small left window for "降低80%的重力".
  const left = text.slice(Math.max(0, field.index - 24), field.index + field.token.length);
  const right = text.slice(field.index, Math.min(text.length, field.index + field.token.length + 48));
  const windowText = left + ' ' + right;

  let operation = null, requested = null, unit = null, clause = null;
  let m = REL_RE.exec(windowText);
  if (m) {
    operation = INCREASE.has(m[1]) ? 'increase' : 'decrease';
    requested = Number(m[2]);
    unit = m[3];
    clause = m[0];
  } else {
    m = ABS_RE.exec(windowText);
    if (m) {
      operation = 'absolute';
      requested = Number(m[1]);
      unit = 'absolute';
      clause = m[0];
    } else {
      m = DELTA_RE.exec(windowText);
      if (m) {
        // "增加 5" / "减少 5"：绝对数值增减，不是百分比。
        operation = INCREASE.has(m[1]) ? 'increase_abs' : 'decrease_abs';
        requested = Number(m[2]);
        unit = 'absolute_delta';
        clause = m[0];
      } else {
        // "重力 45" — only when the number directly follows the field token.
        const after = text.slice(field.index + field.token.length).trim();
        const nm = FIELD_NUM_RE.exec(after);
        if (nm) {
          operation = 'absolute';
          requested = Number(nm[1]);
          unit = 'absolute';
          clause = nm[0];
        }
      }
    }
  }
  if (!operation || !Number.isFinite(requested) || (operation !== 'absolute' && requested < 0)) return null;

  const baseValue = Number(base[field.key]);
  const limits = SPACE_LIMITS[field.key];
  const label = field.label;

  if (unit === '个百分点' || unit === '百分点') {
    return {
      error: 'numeric_ambiguous',
      numeric: {
        field: field.key, label, base: baseValue, requested, unit,
        message: `${label}不是百分比参数，“${requested} 个百分点”有歧义：既可理解为 ${baseValue} ${operation === 'decrease' ? '-' : '+'} ${requested}，也可理解为相对 ${requested}%。请改用“${requested}%”或“设置为数值”。`,
      },
    };
  }

  let mathTarget;
  if (operation === 'absolute') mathTarget = requested;
  else if (operation === 'increase_abs' || operation === 'decrease_abs') {
    mathTarget = baseValue + (operation === 'increase_abs' ? 1 : -1) * requested;
  } else {
    const sign = operation === 'increase' ? 1 : -1;
    mathTarget = baseValue * (1 + sign * requested / 100);
  }
  mathTarget = round3(mathTarget);

  const remainder = semanticRemainder(text, field, clause);
  const onlyNumeric = remainder.length === 0;
  const common = {
    field: field.key, label, operation, unit,
    base: baseValue, requested, mathTarget, onlyNumeric, remainder,
    patch: { [field.key]: mathTarget },
  };

  if (mathTarget < limits[0] || mathTarget > limits[1]) {
    const nearest = clampNearest(mathTarget, limits);
    return {
      error: 'numeric_target_out_of_range',
      numeric: {
        ...common,
        allowed: [limits[0], limits[1]],
        nearest,
        message: `${label}的数学目标是 ${mathTarget}，超出合法范围 ${limits[0]}–${limits[1]}；最接近的允许值是 ${nearest}。系统不会静默改成边界值。`,
        suggestedPrompt: `将${label}设置为 ${nearest}${remainder ? '，' + remainder : ''}`,
      },
    };
  }

  return common;
}
