import { SPACE_PROMPT, mockSpacePatch } from './space.js';

/**
 * Model provider abstraction.
 * - "openai" : any OpenAI-compatible /chat/completions endpoint (vLLM, SGLang, Ollama, ModelScope API-Inference)
 * - "mock"   : offline degraded mode, deterministic, clearly labelled in the UI
 *
 * The provider can only ever return a JSON *design patch*. It cannot write files,
 * run commands, or address the filesystem.
 */

export const SYSTEM_PROMPT = `You are Vplay, a game-design assistant. You never write code.
You output ONE JSON object describing a 2D platformer level. No markdown, no comments.

Schema (all fields optional, omitted fields keep the current value):
{
  "title": string (<=40 chars),
  "theme": {"sky":"#rrggbb","ground":"#rrggbb","accent":"#rrggbb"},
  "physics": {"gravity":500-2200,"moveSpeed":140-520,"jumpVelocity":380-900},
  "rules": {"timeLimitSec":25-180,"lives":1-5},
  "player": {"size":14-36},
  "level": {
    "width": 1600-4200,
    "platforms": [[x,y,w,h], ...] max 26, y>=300, h>=20,
    "coins": [[x,y], ...] max 24,
    "hazards": [[x,y,w,h], ...] max 10, x>=220,
    "goal": [x,y]
  }
}
Rules: ground platform spans y=520; jumps must be reachable (jumpVelocity/gravity ratio gives ~120-190px height);
keep gaps <= 190px; hazards must not sit within 220px of x=0.`;

const TASK_HINT = {
  level: 'Focus on level geometry: platforms, gaps, coins, hazards.',
  physics: 'Focus on physics: gravity, move speed, jump velocity. Keep it playable.',
  theme: 'Focus on theme colours and title only. Do not change geometry.',
  difficulty: 'Focus on difficulty: hazard count, gap size, time limit, lives.',
};

function extractJson(text) {
  if (typeof text !== 'string') return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Deterministic offline generator — used by tests and by DEMO_MODE=mock. */
function mockPatch(prompt, taskType) {
  let h = 2166136261;
  for (let i = 0; i < prompt.length; i++) {
    h ^= prompt.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rnd = () => {
    h ^= h << 13; h >>>= 0;
    h ^= h >> 17;
    h ^= h << 5; h >>>= 0;
    return h / 4294967296;
  };
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

  const theme = {
    sky: pick(['#0b1020', '#101b2d', '#1a0f2e', '#06212b']),
    ground: pick(['#1b2542', '#243b55', '#2d1b4e', '#123240']),
    accent: pick(['#4cc9f0', '#f72585', '#ffd166', '#06d6a0']),
  };
  const width = 2200 + Math.floor(rnd() * 1600);
  const platforms = [[0, 520, Math.floor(width * 0.35), 60]];
  let x = platforms[0][2] + 120;
  let y = 470;
  while (x < width - 400 && platforms.length < 14) {
    const w = 180 + Math.floor(rnd() * 160);
    platforms.push([x, y, w, 24]);
    x += w + 90 + Math.floor(rnd() * 90);
    y = Math.max(330, Math.min(500, y + (rnd() > 0.5 ? -50 : 40)));
  }
  platforms.push([width - 420, 520, 420, 60]);

  const coins = platforms.slice(1, 8).map(([px, py, pw]) => [Math.round(px + pw / 2), Math.round(py - 34)]);
  const hazards = rnd() > 0.4 ? [[Math.round(width * 0.55), 500, 80, 20]] : [];

  const patch = {
    title: `Vplay · ${prompt.slice(0, 18)}`,
    theme,
    level: { width, platforms, coins, hazards, goal: [width - 200, 460] },
  };

  if (taskType === 'physics') patch.physics = { gravity: 900 + Math.floor(rnd() * 400), moveSpeed: 220 + Math.floor(rnd() * 120), jumpVelocity: 560 + Math.floor(rnd() * 120) };
  if (taskType === 'difficulty') patch.rules = { timeLimitSec: 45 + Math.floor(rnd() * 45), lives: 1 + Math.floor(rnd() * 2) };

  // 降级模式下做最朴素的数字抽取，让"本地生成"也不至于完全不响应指令
  const sec = prompt.match(/(\d{1,3})\s*秒/);
  if (sec) patch.rules = { ...(patch.rules || {}), timeLimitSec: Number(sec[1]) };
  const lives = prompt.match(/(\d)\s*命/) || (/一命|一条命/.test(prompt) ? [null, '1'] : null);
  if (lives) patch.rules = { ...(patch.rules || {}), lives: Number(lives[1]) };

  return patch;
}

export const systemPromptFor = (base) => base.template === 'space' ? SPACE_PROMPT : SYSTEM_PROMPT;

export function createProvider(cfg) {
  const mode = cfg.provider;

  async function callOpenAI({ prompt, taskType, base, signal, maxTokens, retryCap }) {
    const systemPrompt = systemPromptFor(base);
    const taskHint = base.template === 'space' ? '' : TASK_HINT[taskType] || '';
    const messages = [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `Current level JSON:\n${JSON.stringify(base)}\n\nTask type: ${taskType}. ${taskHint}\nRequest: ${prompt}\n\nReturn the JSON patch.`,
      },
    ];

    const post = async (withJsonMode, msgs = messages, cap = maxTokens) => {
      const body = { model: cfg.model, temperature: 0.7, max_tokens: cap, messages: msgs };
      if (withJsonMode) body.response_format = { type: 'json_object' };
      return fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    };

    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), cfg.modelTimeoutMs);

    try {
      let res = await post(true);
      // 部分兼容端点（如百炼上的部分 DeepSeek 模型）不支持 response_format，降级重试一次
      if (res.status === 400) {
        const detail = await res.text().catch(() => '');
        if (/response_format|json_object|unsupported/i.test(detail)) {
          res = await post(false);
        } else {
          throw new Error(`model_http_400: ${detail.slice(0, 180)}`);
        }
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`model_http_${res.status}: ${detail.slice(0, 180)}`);
      }
      const json = await res.json();
      const text = json?.choices?.[0]?.message?.content ?? '';
      const finish = json?.choices?.[0]?.finish_reason;
      let tokens = Number(json?.usage?.total_tokens) || 0;
      let patch = extractJson(text);

      // 真实模型常见两种失败：把未改动的 platforms/coins 整段重写导致 max_tokens 截断，
      // 或夹带说明文字。只修一次：要求「最小 patch」，并放宽输出上限。
      if (!patch) {
        const repair = [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `Current level JSON:\n${JSON.stringify(base)}\n\nTask type: ${taskType}. Request: ${prompt}\n\n`
              + 'Return a MINIMAL JSON patch: include ONLY the fields you actually change. '
              + 'Omit unchanged values. No prose, JSON only.',
          },
        ];
        const cap = retryCap || Math.min(2400, Math.max(maxTokens * 2, 1600));
        let res2 = await post(true, repair, cap);
        if (res2.status === 400) res2 = await post(false, repair, cap);
        if (res2.ok) {
          const j2 = await res2.json();
          tokens += Number(j2?.usage?.total_tokens) || 0;
          patch = extractJson(j2?.choices?.[0]?.message?.content ?? '');
        }
        if (!patch) {
          // 失败也要把已消耗的 token 带出去，否则「失败调用」在台账上等于免费
          const e = new Error(finish === 'length' ? 'model_truncated' : 'model_bad_json');
          e.tokens = tokens;
          throw e;
        }
      }
      return { patch, tokens };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  return {
    mode,
    async generate({ prompt, taskType, base, signal, maxTokens, retryCap }) {
      if (mode === 'mock') {
        await new Promise((r) => setTimeout(r, 350));
        if (signal.aborted) throw new Error('job_timeout');
        return { patch: (base.template === 'space' ? mockSpacePatch(taskType, base) : mockPatch(prompt, taskType)), tokens: 0 };
      }
      return callOpenAI({ prompt, taskType, base, signal, maxTokens, retryCap });
    },
  };
}
