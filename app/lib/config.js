import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HERE, '..');

function int(name, def, [lo, hi]) {
  const raw = process.env[name];
  const n = raw === undefined || raw === '' ? def : Number(raw);
  if (!Number.isFinite(n)) return def;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

export function loadConfig() {
  const providerRaw = (process.env.AI_PROVIDER || 'mock').toLowerCase();
  let provider = providerRaw === 'openai' ? 'openai' : 'mock';
  const apiKey = process.env.AI_API_KEY || '';
  const baseUrl = process.env.AI_BASE_URL || '';
  const model = process.env.AI_MODEL || '';

  const warnings = [];
  if (provider === 'openai' && (!apiKey || !baseUrl || !model)) {
    warnings.push('AI_PROVIDER=openai but AI_API_KEY/AI_BASE_URL/AI_MODEL incomplete -> degraded to mock');
    provider = 'mock';
  }
  if (provider === 'mock') {
    warnings.push('RUNNING IN MOCK MODE: levels are procedurally generated, not model-generated');
  }

  return {
    port: int('PORT', 7860, [1, 65535]),
    host: process.env.HOST || '0.0.0.0',
    provider,
    providerWarnings: warnings,
    apiKey,
    baseUrl,
    model,
    modelTimeoutMs: int('MODEL_TIMEOUT_MS', 25000, [1000, 120000]),
    jobTimeoutMs: int('JOB_TIMEOUT_MS', 45000, [200, 180000]),
    maxTokensPerJob: int('MAX_TOKENS_PER_JOB', 1200, [64, 8000]),
    dailyTokenBudget: int('DAILY_TOKEN_BUDGET', 150000, [0, 10000000]),
    dailyRequests: int('DAILY_REQUESTS', 400, [1, 100000]),
    dailyJobsPerOwner: int('DAILY_JOBS_PER_OWNER', int('DAILY_JOBS_PER_IP', 12, [1, 500]), [1, 500]),
    ratePerMin: int('RATE_PER_MIN', 6, [1, 120]),
    maxConcurrent: int('MAX_CONCURRENT_JOBS', 2, [1, 8]),
    maxConcurrentPerOwner: int('MAX_CONCURRENT_PER_OWNER', 2, [1, 8]),
    queueMax: int('QUEUE_MAX', 8, [0, 64]),
    jobTtlMs: int('JOB_TTL_MS', 1800000, [60000, 86400000]),
    maxBodyBytes: int('MAX_BODY_BYTES', 8192, [512, 65536]),
    maxArtifactBytes: int('MAX_ARTIFACT_BYTES', 65536, [4096, 1048576]),
    maxTotalArtifactBytes: int('MAX_TOTAL_ARTIFACT_BYTES', 8 * 1024 * 1024, [1024, 512 * 1024 * 1024]),
    // 只认这几个显式真值；字符串 "0" / "false" / 空串一律为 false。
    // 之前大小写敏感（"TRUE" 会变 false），这里统一 trim + lowercase。
    trustProxy: ['1', 'true', 'yes', 'on'].includes(String(process.env.TRUST_PROXY || '').trim().toLowerCase()),
    trustProxyRaw: String(process.env.TRUST_PROXY ?? ''),
    ipDailyJobs: int('IP_DAILY_JOBS', int('DAILY_JOBS_PER_OWNER', 12, [1, 500]) * 3, [1, 2000]),
    ipRatePerMin: int('IP_RATE_PER_MIN', int('RATE_PER_MIN', 6, [1, 120]) * 3, [1, 600]),
    appDir: APP_DIR,
    publicDir: path.join(APP_DIR, 'public'),
    jobsDir: process.env.JOBS_DIR || path.join(APP_DIR, '..', '.jobs'),
    version: 'f01.0.0-rc4',
  };
}
