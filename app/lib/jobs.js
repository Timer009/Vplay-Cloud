/**
 * Job runner: bounded queue, per-job timeout, persisted budget/quota ledger,
 * per-owner isolation, artifact capacity cap with LRU eviction.
 *
 * Isolation model:
 *   JOBS_DIR/<jobId>/  {input.json, level.json, meta.json}   <- only place a job may write
 *   Nothing from the host workspace, no env, no source, no shell.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { applyPatchDetailed, validateLevel } from './level.js';
import { systemPromptFor } from './provider.js';
import { applySpacePatch } from './space.js';

const STATUS = { QUEUED: 'queued', RUNNING: 'running', DONE: 'done', FAILED: 'failed' };
const today = () => new Date().toISOString().slice(0, 10);

/**
 * 保守估计「输入 token」。
 * 实测：系统提示(~1500 字符英文)+基线关卡(615 字符 JSON)+任务提示 ≈ 504 tokens。
 * 这里按英文 3.2 字符/token、CJK 1.4 字符/token 折算再加 40 余量，
 * 对当前提示词约得 700，比实测高约 40% —— 宁可多扣，不可少扣。
 */
export function estimateInputTokens(...texts) {
  let ascii = 0;
  let cjk = 0;
  for (const t of texts) {
    for (const ch of String(t || '')) {
      if (ch.charCodeAt(0) > 0x2e80) cjk += 1; else ascii += 1;
    }
  }
  // 分母比实测更小 + 固定余量：对本项目提示词约得 600，高出实测 504 约 20%
  return Math.ceil(ascii / 2.9 + cjk / 1.15) + 90;
}

function resolveStateFile(cfg) {
  if (process.env.STATE_FILE) return process.env.STATE_FILE;
  // 平台持久卷：存在且可写时优先，用于跨重启保留预算台账
  const persistent = '/mnt/workspace';
  try {
    if (fs.existsSync(persistent)) {
      const dir = path.join(persistent, 'vplay-cloud');
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return path.join(dir, 'state.json');
    }
  } catch { /* fall through */ }
  return path.join(cfg.jobsDir, '_state.json');
}

export class JobRunner {
  constructor(cfg, provider) {
    this.cfg = cfg;
    this.provider = provider;
    this.jobs = new Map();
    this.queue = [];
    this.active = 0;
    this.activeByOwner = new Map();
    this.ownerInflight = new Map(); // 排队 + 执行中，按 owner 计
    this.hits = new Map();
    // 预算采用「按上限预扣、结算退差」：受理时就把最坏情况记进台账，
    // 好处是进程崩溃 / 超时 / usage 缺失都只会「多扣」不会「少扣」，不会出现漏账。
    // retryCap 与 provider 的重试上限共用同一个值，避免两处漂移。
    this.retryCap = Math.min(2400, Math.max(cfg.maxTokensPerJob * 2, 1600));
    this.persistFailed = false;
    this.inflightCharge = 0;
    this.stateFile = resolveStateFile(cfg);
    this.state = { day: today(), tokens: 0, requests: 0, owners: {}, artifactBytes: 0 };
    this.dirty = false;
    this.loadState();
    this.persist();   // 启动即试写一次：路径不可写就立刻 fail-closed，而不是等第一个任务跑完才发现

    this.gcTimer = setInterval(() => this.tick().catch(() => {}), 60 * 1000);
    this.gcTimer.unref?.();
  }

  // ── persisted ledger ────────────────────────────────────────────
  loadState() {
    let existed = false;
    try {
      existed = fs.existsSync(this.stateFile);
      const s = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      if (s && typeof s === 'object') {
        this.state = {
          day: s.day || today(),
          tokens: Number(s.tokens) || 0,
          requests: Number(s.requests) || 0,
          owners: s.owners && typeof s.owners === 'object' ? s.owners : {},
          artifactBytes: Number(s.artifactBytes) || 0,
        };
      }
    } catch {
      // 文件存在却读不出来 = 台账不可信。绝不当作"首次运行"清零放行。
      if (existed) {
        this.persistFailed = true;
        console.error('[ledger] state file unreadable, failing closed:', this.stateFile);
      }
    }
    if (this.state.day !== today()) {
      this.state.day = today();
      this.state.tokens = 0;
      this.state.requests = 0;
      this.state.owners = {};
    }
  }

  persist() {
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      const tmp = this.stateFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state));
      fs.renameSync(tmp, this.stateFile);
      this.dirty = false;
      if (this.persistFailed) console.error('[ledger] persist recovered');
      this.persistFailed = false;
    } catch (e) {
      // 落盘失败 → 重启后额度会归零，等于白送。标记后拒收新任务（fail-closed）。
      if (!this.persistFailed) console.error('[ledger] persist failed, failing closed:', e.message);
      this.persistFailed = true;
    }
  }

  rollover() {
    if (this.state.day !== today()) {
      this.state.day = today();
      this.state.tokens = 0;
      this.state.requests = 0;
      this.state.owners = {};
      this.dirty = true;
    }
  }

  // ── limits ──────────────────────────────────────────────────────
  /**
   * 限流双层：
   *  - owner（匿名 cookie）：精确配额，主控
   *  - ip：仅在 TRUST_PROXY=1（能拿到真实客户端 IP）时启用，防止"删 cookie 换身份"绕过
   *    未开 TRUST_PROXY 时平台反代会把所有用户折叠成同一个 IP，启用 IP 限流会误伤全站。
   */
  checkRate(owner, ip) {
    const now = Date.now();
    const over = (key, limit) => {
      const w = this.hits.get(key);
      if (!w || now - w.t0 > 60_000) { this.hits.set(key, { t0: now, n: 1 }); return false; }
      w.n += 1;
      return w.n > limit;
    };
    if (over('o:' + owner, this.cfg.ratePerMin)) return false;
    if (this.cfg.trustProxy && ip && over('i:' + ip, this.cfg.ipRatePerMin)) return false;
    return true;
  }

  checkQuota(owner, ip, charge) {
    this.rollover();
    if (this.persistFailed) return { ok: false, reason: 'ledger_unavailable' };
    const bump = (bucket, key, limit) => {
      const rec = this.state.owners[bucket + key] || { day: this.state.day, jobs: 0 };
      if (rec.day !== this.state.day) { rec.day = this.state.day; rec.jobs = 0; }
      if (rec.jobs >= limit) return false;
      this.state.owners[bucket + key] = rec;
      rec.jobs += 1;
      this.dirty = true;
      return true;
    };
    if (this.state.tokens + charge > this.cfg.dailyTokenBudget) return { ok: false, reason: 'global_token_budget' };
    if (this.state.requests >= this.cfg.dailyRequests) return { ok: false, reason: 'global_request_limit' };
    if (!bump('o:', owner, this.cfg.dailyJobsPerOwner)) return { ok: false, reason: 'owner_daily_quota' };
    if (this.cfg.trustProxy && ip && !bump('i:', ip, this.cfg.ipDailyJobs)) return { ok: false, reason: 'ip_daily_quota' };
    this.state.requests += 1;
    return { ok: true };
  }

  // ── submit ──────────────────────────────────────────────────────
  async submit({ prompt, taskType, base, owner, ip, numeric = null }) {
    if (!this.checkRate(owner, ip)) return { error: 'rate_limited', status: 429 };
    const activeOwner = [...this.jobs.values()]
      .filter((j) => j.owner === owner && (j.status === STATUS.QUEUED || j.status === STATUS.RUNNING)).length;
    if (activeOwner >= this.cfg.maxConcurrentPerOwner) {
      return { error: 'owner_concurrency', status: 429 };
    }
    if (this.active >= this.cfg.maxConcurrent && this.queue.length >= this.cfg.queueMax) {
      return { error: 'queue_full', status: 429 };
    }
    // 明确数值请求由程序算完，不调用模型，也不预扣 token 预算。
    const deterministic = Boolean(numeric?.onlyNumeric);
    // 最坏情况 = 两次调用（首次 + 一次修复重试）的输入 + 各自输出上限
    // 第二次调用的修复提示比首次多一段说明（实测约 60~80 tokens），按 200 留余量
    const charge = deterministic ? 0 : 2 * estimateInputTokens(systemPromptFor(base), JSON.stringify(base), prompt)
      + this.cfg.maxTokensPerJob + this.retryCap + 200;

    const q = this.checkQuota(owner, ip, charge);
    if (!q.ok) { this.persist(); return { error: q.reason, status: 429 }; }

    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    const job = {
      id, owner, status: STATUS.QUEUED, taskType, prompt,
      createdAt: Date.now(), startedAt: null, finishedAt: null,
      error: null, tokens: 0, level: null, progress: 0, bytes: 0, adjustments: [],
      charge, chargeDay: this.state.day,
      deterministic, numeric: numeric ? { ...numeric } : null,
      provider: deterministic ? 'deterministic' : this.provider.mode,
    };
    this.jobs.set(id, job);
    this.ownerInflight.set(owner, (this.ownerInflight.get(owner) || 0) + 1);
    // 先扣后算：崩溃/超时/usage 缺失都只会多扣，不会漏账
    this.state.tokens += charge;
    this.inflightCharge += charge;
    this.dirty = true;

    const dir = path.join(this.cfg.jobsDir, id);
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    await fsp.writeFile(path.join(dir, 'input.json'), JSON.stringify({ prompt, taskType, numeric }, null, 2));
    await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ id, taskType, createdAt: new Date().toISOString(), provider: job.provider, deterministic, numeric }, null, 2));

    this.queue.push({ job, base });
    this.persist();
    this.pump();
    return { job };
  }

  pump() {
    while (this.active < this.cfg.maxConcurrent && this.queue.length > 0) {
      const item = this.queue.shift();
      this.active += 1;
      this.activeByOwner.set(item.job.owner, (this.activeByOwner.get(item.job.owner) || 0) + 1);
      this.run(item).finally(() => {
        this.active -= 1;
        const f = (this.ownerInflight.get(item.job.owner) || 1) - 1;
        if (f <= 0) this.ownerInflight.delete(item.job.owner); else this.ownerInflight.set(item.job.owner, f);
        const n = (this.activeByOwner.get(item.job.owner) || 1) - 1;
        if (n <= 0) this.activeByOwner.delete(item.job.owner); else this.activeByOwner.set(item.job.owner, n);
        this.pump();
      });
    }
  }

  async run({ job, base }) {
    job.status = STATUS.RUNNING;
    job.startedAt = Date.now();
    job.progress = 10;
    const ctrl = new AbortController();
    const timer = setTimeout(() => { job.error = 'job_timeout'; ctrl.abort(); }, this.cfg.jobTimeoutMs);

    try {
      job.progress = 35;
      let patch;
      if (job.deterministic) {
        patch = job.numeric.patch;
        job.tokens = 0;
        job.progress = 70;
      } else {
        const generated = await this.provider.generate({
          prompt: job.prompt, taskType: job.taskType, base,
          signal: ctrl.signal, maxTokens: this.cfg.maxTokensPerJob, retryCap: this.retryCap,
        });
        patch = generated.patch;
        job.tokens = generated.tokens;
        // 显式数值字段由程序计算覆盖；模型只负责其余语义字段。
        if (job.numeric) patch = { ...patch, ...job.numeric.patch };
      }

      job.progress = 75;
      const isSpace = base.template === 'space';
      const merged = isSpace ? applySpacePatch(base, patch) : applyPatchDetailed(base, patch, { prompt: job.prompt });
      const level = merged.level;
      job.adjustments = merged.adjustments;
      if (job.numeric) job.numeric = { ...job.numeric, finalValue: level[job.numeric.field] };
      const errs = isSpace ? [] : validateLevel(level);
      if (errs.length) throw new Error(`invalid_level: ${errs.join(',')}`);

      const payload = JSON.stringify(level);
      if (Buffer.byteLength(payload) > this.cfg.maxArtifactBytes) throw new Error('artifact_too_large');

      await fsp.writeFile(path.join(this.cfg.jobsDir, job.id, 'level.json'), payload);
      job.bytes = Buffer.byteLength(payload);
      this.state.artifactBytes += job.bytes;

      job.level = level;
      job.status = STATUS.DONE;
      job.progress = 100;
      job.finishedAt = Date.now();
      await fsp.writeFile(path.join(this.cfg.jobsDir, job.id, 'meta.json'), JSON.stringify({
        id: job.id, taskType: job.taskType, status: job.status,
        createdAt: new Date(job.createdAt).toISOString(),
        durationMs: job.finishedAt - job.startedAt,
        tokens: job.tokens, bytes: job.bytes, provider: job.provider,
        deterministic: job.deterministic, numeric: job.numeric,
      }, null, 2));
      await this.enforceCapacity();
    } catch (err) {
      // 上游已计费但本地解析失败：把已知消耗记下来，结算时按已知消耗退差，
      // 未知（0）则按预扣上限计，避免"失败请求"绕过预算
      if (err && Number(err.tokens) > 0 && !job.tokens) job.tokens = Number(err.tokens);
      job.status = STATUS.FAILED;
      job.error = job.error || String(err.message || err).slice(0, 60);
      job.finishedAt = Date.now();
      job.progress = 100;
    } finally {
      clearTimeout(timer);
      this.settle(job);
      this.persist();
    }
  }

  /**
   * 结算：受理时已按上限预扣 charge，这里按实际消耗退差。
   * - 实际未知（超时/中断/无 usage）→ 不退，按满额计（保守）
   * - 实际小于预扣 → 退回差额
   * - 跨日 → 不退差（旧日的账不该补贴新一天的额度）
   */
  settle(job) {
    const charged = Number(job.charge) || 0;
    const known = Number(job.tokens) || 0;
    const actual = known > 0 ? known : charged;
    if (job.chargeDay === this.state.day) {
      this.state.tokens = Math.max(0, this.state.tokens + (actual - charged));
    }
    this.inflightCharge = Math.max(0, this.inflightCharge - charged);
    job.tokens = actual;
    job.charge = 0;
    this.dirty = true;
  }

  /** 产物总量上限：超限时按完成时间淘汰最旧的已完成任务 */
  async enforceCapacity() {
    if (this.state.artifactBytes <= this.cfg.maxTotalArtifactBytes) return;
    const done = [...this.jobs.values()].filter((j) => j.status === STATUS.DONE).sort((a, b) => a.finishedAt - b.finishedAt);
    for (const j of done) {
      if (this.state.artifactBytes <= this.cfg.maxTotalArtifactBytes * 0.8) break;
      this.jobs.delete(j.id);
      this.state.artifactBytes = Math.max(0, this.state.artifactBytes - (j.bytes || 0));
      await fsp.rm(path.join(this.cfg.jobsDir, j.id), { recursive: true, force: true }).catch(() => {});
    }
    this.dirty = true;
  }

  // ── read ────────────────────────────────────────────────────────
  /** 所有者视角：含状态与（完成后的）关卡 */
  getForOwner(id, owner) {
    const job = this.jobs.get(id);
    if (!job || job.owner !== owner) return null;
    return {
      id: job.id, status: job.status, taskType: job.taskType, progress: job.progress,
      error: job.error, tokens: job.tokens, provider: job.provider,
      deterministic: job.deterministic, numeric: job.numeric,
      level: job.status === STATUS.DONE ? job.level : null,
      adjustments: job.adjustments || [],
    };
  }

  /** 公开视角：只给"已完成"的关卡，不含 prompt、不含任何身份信息 */
  getPublic(id) {
    const job = this.jobs.get(id);
    if (!job || job.status !== STATUS.DONE) return null;
    return { id: job.id, status: job.status, level: job.level, createdAt: job.createdAt };
  }

  stats() {
    return {
      queued: this.queue.length, active: this.active, total: this.jobs.size,
      tokensToday: this.state.tokens, inflightCharged: this.inflightCharge,
      requestsToday: this.state.requests, dailyRequests: this.cfg.dailyRequests,
      budget: this.cfg.dailyTokenBudget, ledgerOk: !this.persistFailed,
      artifactBytes: this.state.artifactBytes, stateFile: this.stateFile,
    };
  }

  async tick() {
    if (this.dirty) this.persist();
    const cutoff = Date.now() - this.cfg.jobTtlMs;
    for (const [id, job] of this.jobs) {
      if ((job.finishedAt || job.createdAt) < cutoff) {
        this.jobs.delete(id);
        this.state.artifactBytes = Math.max(0, this.state.artifactBytes - (job.bytes || 0));
        this.dirty = true;
        await fsp.rm(path.join(this.cfg.jobsDir, id), { recursive: true, force: true }).catch(() => {});
      }
    }
    if (this.dirty) this.persist();
  }

  close() { clearInterval(this.gcTimer); if (this.dirty) this.persist(); }
}
