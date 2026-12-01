#!/usr/bin/env node
/**
 * Vplay Cloud — public demo gateway (zero runtime dependencies).
 *
 * Security posture:
 *  - no child_process, no eval, no dynamic import of user input
 *  - serves ONLY files under app/public, dotfiles rejected
 *  - no admin/control endpoints; no shell; no filesystem browsing
 *  - the model can only emit a design patch (see lib/level.js)
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from './lib/config.js';
import { createProvider } from './lib/provider.js';
import { JobRunner } from './lib/jobs.js';
import { DEFAULT_LEVEL, RANGES } from './lib/level.js';
import { SPACE_LEVEL, SPACE_PRESETS, SPACE_REPAIR_CHALLENGE, SPACE_VISUALS, normalizeSpaceLevel } from './lib/space.js';
import { parseNumericIntent } from './lib/numeric-intent.js';

const cfg = loadConfig();
const provider = createProvider(cfg);
const runner = new JobRunner(cfg, provider);

const PROVIDER_LABEL = provider.mode === 'mock'
  ? '本地降级（未接模型）'
  : (/modelscope/i.test(cfg.baseUrl) ? 'ModelScope API-Inference' : 'OpenAI 兼容服务');

const TASK_TYPES = new Set(['level', 'physics', 'theme', 'difficulty']);

const SAMPLES = [
  { id: 'lumen-run', title: 'Lumen Run', tag: '样例 · 平台跳跃', file: 'lumen-run.json', note: '随镜像预置的样例关卡（非 AI 生成）' },
  { id: 'night-gap', title: 'Night Gap', tag: '样例 · 危险间距', file: 'night-gap.json', note: '随镜像预置的样例关卡（非 AI 生成）' },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // 不再发 X-Frame-Options：它只能表达 ALLOW-FROM/DENY/SAMEORIGIN，无法给白名单，
  // 且会与本文件的 CSP frame-ancestors 冲突。现代浏览器以 CSP 为准。
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('X-Vplay-Mode', provider.mode === 'openai' ? 'live' : 'mock');
  // frame-ancestors 只放行魔搭创空间的父页面（含子域），其余一律拒绝。
  // 注意：不能用 *，否则任何站点都能嵌。
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self'; connect-src 'self'; "
    + "frame-ancestors 'self' https://modelscope.cn https://www.modelscope.cn https://*.modelscope.cn");
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  securityHeaders(res);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
  res.end(body);
}

/**
 * 客户端标识：
 *  - TRUST_PROXY=1 时（平台反代场景）取 X-Forwarded-For 的**最后一跳**（由最近代理写入）
 *  - 否则忽略该头，使用 socket 地址，避免伪造
 */
function clientIp(req) {
  if (cfg.trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.length) {
      const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length) return parts[parts.length - 1]; // 最后一跳 = 直连代理看到的来源
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

const UID_RE = /^[a-f0-9]{16}$/;

/** 匿名"使用身份"（cookie），用于配额与跨用户隔离；不收集任何个人信息 */
function ownerId(req, res) {
  const raw = req.headers.cookie || '';
  const m = raw.match(/(?:^|;\s*)vplay_uid=([a-f0-9]{16})/);
  if (m && UID_RE.test(m[1])) return m[1];
  const uid = crypto.randomBytes(8).toString('hex');
  res.setHeader('Set-Cookie', `vplay_uid=${uid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`);
  return uid;
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > cfg.maxBodyBytes) { const e = new Error('payload_too_large'); e.code = 413; throw e; }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function safeJoin(root, urlPath) {
  const rel = decodeURIComponent(urlPath.split('?')[0]).replace(/\\/g, '/');
  if (rel.split('/').some((seg) => seg.startsWith('.') && seg !== '')) return null; // dotfiles/..
  const target = path.resolve(root, '.' + (rel.startsWith('/') ? rel : '/' + rel));
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  return target;
}

function serveFile(res, filePath, cache = 'public, max-age=300') {
  fs.readFile(filePath, (err, data) => {
    if (err) { json(res, 404, { error: 'not_found' }); return; }
    securityHeaders(res);
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'content-length': data.length,
      'cache-control': cache,
    });
    res.end(data);
  });
}

async function loadSample(id) {
  const s = SAMPLES.find((x) => x.id === id);
  if (!s) return null;
  try {
    const raw = await fsp.readFile(path.join(cfg.publicDir, 'games', s.file), 'utf8');
    return JSON.parse(raw);
  } catch { return null; }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const p = url.pathname;
  const t0 = Date.now();
  const reqId = crypto.randomBytes(4).toString('hex');
  res.setHeader('X-Request-Id', reqId);
  // 结构化访问日志：只记方法/路径/状态/耗时/主体哈希，不记 prompt、不记 cookie
  res.on('finish', () => {
    console.log(JSON.stringify({
      t: new Date().toISOString(), reqId, m: req.method, p,
      s: res.statusCode, ms: Date.now() - t0,
    }));
  });

  try {
    if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'HEAD') {
      json(res, 405, { error: 'method_not_allowed' }); return;
    }

    // ---- health (no internals leaked) ----
    if (req.method === 'GET' && p === '/api/health') {
      json(res, 200, { ok: true, ts: Date.now() }); return;
    }

    // ---- 平台存活探针 ----
    // 魔搭运行时会对容器轮询这个路径（D07 运行日志实测：GET /service/status → 404）。
    // 只回固定结构，不含任何运行时或凭据信息。
    if (req.method === 'GET' && p === '/service/status') {
      json(res, 200, { ok: true, status: 'ready', ts: Date.now() }); return;
    }

    // ---- runtime（只读诊断，无凭据、无路径）----
    if (req.method === 'GET' && p === '/api/runtime') {
      const os = await import('node:os');
      json(res, 200, {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        cpus: os.cpus().length,
        cpuModel: (os.cpus()[0]?.model || '').slice(0, 60),
        memTotalMB: Math.round(os.totalmem() / 1048576),
        memFreeMB: Math.round(os.freemem() / 1048576),
        uptimeSec: Math.round(process.uptime()),
        provider: provider.mode,
        version: cfg.version,
        // 只报「是否已配置」的布尔值：用于验收环境变量是否到位，绝不回传取值。
        env: {
          AI_PROVIDER: !!process.env.AI_PROVIDER,
          AI_BASE_URL: !!process.env.AI_BASE_URL,
          AI_MODEL: !!process.env.AI_MODEL,
          AI_API_KEY: !!process.env.AI_API_KEY,
          TRUST_PROXY: !!process.env.TRUST_PROXY,        // 是否设置了（存在性）
          TRUST_PROXY_ENABLED: cfg.trustProxy,           // 实际是否启用（生效性）
        },
        budget: {
          tokensToday: runner.stats().tokensToday,
          inflightCharged: runner.stats().inflightCharged,
          requestsToday: runner.stats().requestsToday,
          dailyRequests: runner.stats().dailyRequests,
          dailyBudget: runner.stats().budget,
          ledgerOk: runner.stats().ledgerOk,
          artifactBytes: runner.stats().artifactBytes,
        },
      }); return;
    }

    // ---- public config for the UI ----
    if (req.method === 'GET' && p === '/api/meta') {
      json(res, 200, {
        version: cfg.version,
        mode: provider.mode,               // 'mock' | 'openai'（内部协议名，不在 UI 直接显示）
        providerLabel: PROVIDER_LABEL,
        protocol: provider.mode === 'openai' ? 'OpenAI-compatible' : 'local-deterministic',
        degraded: provider.mode === 'mock',
        model: cfg.model || '',
        tasks: [...TASK_TYPES],
        samples: SAMPLES.map(({ id, title, tag }) => ({ id, title, tag })),
        spacePresets: SPACE_PRESETS,
        spaceVisuals: SPACE_VISUALS,
        spaceRepairChallenge: SPACE_REPAIR_CHALLENGE,
        limits: {
          maxPrompt: 300,
          ratePerMin: cfg.ratePerMin,
          dailyJobsPerOwner: cfg.dailyJobsPerOwner,
          maxConcurrentPerOwner: cfg.maxConcurrentPerOwner,
        },
      }); return;
    }

    // ---- samples ----
    if (req.method === 'GET' && p === '/api/samples') {
      json(res, 200, { samples: SAMPLES.map(({ id, title, tag, note }) => ({ id, title, tag, note })) }); return;
    }
    const mSample = p.match(/^\/api\/samples\/([a-z0-9-]{1,32})$/);
    if (req.method === 'GET' && mSample) {
      const lv = await loadSample(mSample[1]);
      if (!lv) { json(res, 404, { error: 'not_found' }); return; }
      json(res, 200, { level: lv, source: 'sample' }); return;
    }
    if (req.method === 'GET' && p === '/api/base-level') {
      json(res, 200, { level: url.searchParams.get('template') === 'space' ? SPACE_LEVEL : DEFAULT_LEVEL }); return;
    }

    // ---- validate a browser-local creative state before restoring it ----
    // 只做 schema/白名单/范围校验，不读写 job、不消耗模型预算、不跨 owner 共享。
    if (req.method === 'POST' && p === '/api/restore-level') {
      let body;
      try { body = JSON.parse(await readBody(req) || '{}'); }
      catch (e) { json(res, e.code === 413 ? 413 : 400, { error: e.code === 413 ? 'payload_too_large' : 'bad_json' }); return; }
      try {
        const level = normalizeSpaceLevel(body.level);
        json(res, 200, { level, validated: true });
      } catch {
        json(res, 400, { error: 'invalid_space_level' });
      }
      return;
    }

    // ---- create a job (the only mutating endpoint) ----
    if (req.method === 'POST' && p === '/api/create') {
      let body;
      try { body = JSON.parse(await readBody(req) || '{}'); }
      catch (e) { json(res, e.code === 413 ? 413 : 400, { error: e.code === 413 ? 'payload_too_large' : 'bad_json' }); return; }

      const prompt = typeof body.prompt === 'string' ? body.prompt.replace(/\s+/g, ' ').trim() : '';
      const taskType = TASK_TYPES.has(body.taskType) ? body.taskType : 'level';
      if (prompt.length < 4 || prompt.length > 300) { json(res, 400, { error: 'bad_prompt', hint: '4-300 chars' }); return; }
      if (/[<>]/.test(prompt)) { json(res, 400, { error: 'bad_prompt', hint: 'no angle brackets' }); return; }

      const owner = ownerId(req, res);
      if (body.template !== undefined && !['space', 'lumen'].includes(body.template)) {
        json(res, 400, { error: 'bad_template' }); return;
      }
      const isSpace = body.template === 'space';
      let base;
      if (body.baseJobId !== undefined && body.baseJobId !== null) {
        const prior = typeof body.baseJobId === 'string' && runner.getForOwner(body.baseJobId, owner);
        if (prior?.status !== 'done' || (prior.level.template === 'space') !== isSpace) {
          json(res, 409, { error: 'base_unavailable' }); return;
        }
        base = prior.level;
      } else {
        if (isSpace && body.baseLevel) {
          try { base = normalizeSpaceLevel(body.baseLevel); }
          catch { json(res, 400, { error: 'invalid_base_level' }); return; }
        } else {
          base = isSpace ? SPACE_LEVEL : (await loadSample(String(body.sampleId || ''))) || DEFAULT_LEVEL;
        }
      }
      const numeric = isSpace ? parseNumericIntent(prompt, base) : null;
      if (numeric?.error) {
        json(res, 422, {
          error: numeric.error,
          message: numeric.numeric?.message || numeric.error,
          numeric: numeric.numeric,
          suggestedPrompt: numeric.numeric?.suggestedPrompt,
        });
        return;
      }
      const out = await runner.submit({ prompt, taskType, base, owner, ip: clientIp(req), numeric });
      if (out.error) { json(res, out.status, { error: out.error }); return; }
      json(res, 202, { jobId: out.job.id, status: out.job.status, deterministic: out.job.deterministic, numeric: out.job.numeric }); return;
    }

    // ---- job status（仅创建者可读）----
    const mJob = p.match(/^\/api\/jobs\/([a-f0-9]{8})$/);
    if (req.method === 'GET' && mJob) {
      const job = runner.getForOwner(mJob[1], ownerId(req, res));
      if (!job) { json(res, 404, { error: 'not_found' }); return; }
      json(res, 200, job); return;
    }

    // ---- 公开产物（只读、仅"已完成"、不含 prompt 与身份）----
    const mPub = p.match(/^\/api\/public\/([a-f0-9]{8})$/);
    if (req.method === 'GET' && mPub) {
      const job = runner.getPublic(mPub[1]);
      if (!job) { json(res, 404, { error: 'not_found' }); return; }
      json(res, 200, job); return;
    }

    // ---- play page (独立试玩壳，按 URL 里的 jobId 拉取已校验关卡) ----
    const mPlay = p.match(/^\/play\/([a-z0-9-]{1,32})$/);
    if (req.method === 'GET' && mPlay) {
      serveFile(res, path.join(cfg.publicDir, 'player.html'), 'no-cache'); return;
    }

    // ---- static ----
    if (req.method === 'GET' || req.method === 'HEAD') {
      const target = safeJoin(cfg.publicDir, p === '/' ? '/index.html' : p);
      if (!target) { json(res, 404, { error: 'not_found' }); return; }
      serveFile(res, target, p === '/index.html' || p === '/' ? 'no-cache' : 'public, max-age=300');
      return;
    }

    json(res, 404, { error: 'not_found' });
  } catch (err) {
    const code = err && err.code === 413 ? 413 : 500;
    json(res, code, { error: code === 413 ? 'payload_too_large' : 'server_error' });
  }
});

server.headersTimeout = 10000;
server.requestTimeout = 15000;

server.listen(cfg.port, cfg.host, () => {
  const line = `[vplay-cloud] listening on http://${cfg.host}:${cfg.port} provider=${provider.mode} concurrency=${cfg.maxConcurrent}`;
  console.log(line);
  for (const w of cfg.providerWarnings) console.warn(`[vplay-cloud] WARN ${w}`);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`[vplay-cloud] ${sig} received, shutting down`);
    runner.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

export { server, cfg, runner };
