/* D02 隔离与限额验证：跨用户隔离、公开产物、预算持久化、产物容量、代理限流、日志脱敏 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, waitReady, rawRequest, session, check, summary } from './_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitDone(s, id, limit = 12000) {
  const t0 = Date.now();
  for (;;) {
    const j = JSON.parse((await s.get('/api/jobs/' + id)).body);
    if (j.status === 'done' || j.status === 'failed') return j;
    if (Date.now() - t0 > limit) throw new Error('poll timeout');
    await sleep(120);
  }
}

// ── A. 跨用户隔离 + 公开产物 ──────────────────────────────────────
{
  const PORT = 7871;
  const srv = startServer({ RATE_PER_MIN: '50', DAILY_JOBS_PER_OWNER: '50' }, PORT);
  try {
    await waitReady(PORT);
    const A = session(PORT);
    const B = session(PORT);

    const c = JSON.parse((await A.post('/api/create', { prompt: '做一个双层地形的跳跃关卡' })).body);
    check('A 能创建任务', !!c.jobId, JSON.stringify(c).slice(0, 60));

    const bRead = await B.get('/api/jobs/' + c.jobId);
    check('B 读不到 A 的任务（404，不可枚举）', bRead.status === 404, 'HTTP ' + bRead.status);

    const aRead = await A.get('/api/jobs/' + c.jobId);
    check('A 能读自己的任务', aRead.status === 200, 'HTTP ' + aRead.status);

    const early = await rawRequest(PORT, '/api/public/' + c.jobId);
    check('未完成时公开产物不可读', early.status === 404, 'HTTP ' + early.status);

    await waitDone(A, c.jobId);
    const pub = await rawRequest(PORT, '/api/public/' + c.jobId);
    const pubBody = JSON.parse(pub.body);
    check('完成后任何人可读公开产物', pub.status === 200 && !!pubBody.level, 'HTTP ' + pub.status);
    check('公开产物不含 prompt/owner 字段', !('prompt' in pubBody) && !('owner' in pubBody) && !("prompt" in (pubBody.level || {})));
    check('公开产物含可玩关卡', Array.isArray(pubBody.level.level.platforms) && pubBody.level.level.platforms.length > 0);
  } finally { await srv.stop(); }
}

// ── B. 配额跨重启持久化 ──────────────────────────────────────────
{
  const PORT = 7872;
  const jobsDir = path.join(ROOT, '.jobs-test', 'persist');
  fs.rmSync(jobsDir, { recursive: true, force: true });
  const env = { RATE_PER_MIN: '50', DAILY_JOBS_PER_OWNER: '2', MAX_CONCURRENT_PER_OWNER: '10', JOBS_DIR: jobsDir, STATE_FILE: path.join(jobsDir, '_state.json') };

  const s1 = startServer(env, PORT);
  await waitReady(PORT);
  const A = session(PORT);
  const cookie = (await A.post('/api/create', { prompt: '第一次创建任务内容' })).headers['set-cookie'];
  await A.post('/api/create', { prompt: '第二次创建任务内容' });
  const third = await A.post('/api/create', { prompt: '第三次创建任务内容' });
  check('当日第 3 次被限额（内存态）', third.status === 429 && /owner_daily_quota/.test(third.body), 'HTTP ' + third.status);
  await s1.stop();

  const stateFile = path.join(jobsDir, '_state.json');
  check('预算台账已落盘', fs.existsSync(stateFile), stateFile);
  const ledger = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  check('台账含 day/tokens/owners', !!ledger.day && typeof ledger.tokens === 'number' && !!ledger.owners);

  const s2 = startServer(env, PORT, { reuseState: true });
  await waitReady(PORT);
  const A2 = session(PORT);
  A2.cookie = (Array.isArray(cookie) ? cookie[0] : cookie).split(';')[0];
  const afterRestart = await A2.post('/api/create', { prompt: '重启后再创建任务内容' });
  check('重启后同一身份仍被限额（持久化生效）', afterRestart.status === 429, 'HTTP ' + afterRestart.status + ' ' + afterRestart.body.slice(0, 50));
  await s2.stop();
}

// ── C. 删 cookie 换身份 vs 代理 IP 兜底 ───────────────────────────
{
  const PORT = 7873;
  // C1: 未开 TRUST_PROXY → XFF 被忽略，删 cookie 可换身份（诚实记录该缺口）
  const srv1 = startServer({ RATE_PER_MIN: '50', DAILY_JOBS_PER_OWNER: '1', TRUST_PROXY: '0' }, PORT);
  await waitReady(PORT);
  const c1 = session(PORT);
  await c1.post('/api/create', { prompt: '身份一的任务内容' });
  const c1again = await c1.post('/api/create', { prompt: '身份一的第二个任务' });
  check('同一 cookie 第 2 次被限额', c1again.status === 429, 'HTTP ' + c1again.status);
  const c2 = session(PORT);
  const c2first = await c2.post('/api/create', { prompt: '换个 cookie 再试一次' }, { 'x-forwarded-for': '9.9.9.9' });
  check('未信任代理时：新 cookie 可继续（已知缺口，仅靠全局预算兜底）', c2first.status === 202, 'HTTP ' + c2first.status);
  await srv1.stop();

  // C2: 开 TRUST_PROXY → 同一真实 IP 触发 IP 级兜底
  const PORT2 = 7874;
  const srv2 = startServer({ RATE_PER_MIN: '50', DAILY_JOBS_PER_OWNER: '1', IP_DAILY_JOBS: '1', TRUST_PROXY: '1' }, PORT2);
  await waitReady(PORT2);
  const d1 = session(PORT2);
  await d1.post('/api/create', { prompt: '代理模式下的第一个任务' }, { 'x-forwarded-for': '203.0.113.7' });
  const d2 = session(PORT2);
  const d2r = await d2.post('/api/create', { prompt: '换 cookie 但同 IP 再试' }, { 'x-forwarded-for': '203.0.113.7' });
  check('信任代理时：换 cookie 仍被 IP 级限额拦住', d2r.status === 429 && /ip_daily_quota/.test(d2r.body), 'HTTP ' + d2r.status + ' ' + d2r.body.slice(0, 50));
  const d3 = session(PORT2);
  const d3r = await d3.post('/api/create', { prompt: '不同 IP 的用户应当可用' }, { 'x-forwarded-for': '203.0.113.8' });
  check('不同真实 IP 不受影响', d3r.status === 202, 'HTTP ' + d3r.status);
  await srv2.stop();
}

// ── D. 产物容量上限与淘汰 ────────────────────────────────────────
{
  const PORT = 7875;
  const srv = startServer({ RATE_PER_MIN: '50', DAILY_JOBS_PER_OWNER: '50', MAX_TOTAL_ARTIFACT_BYTES: '900', JOB_TTL_MS: '600000' }, PORT);
  try {
    await waitReady(PORT);
    const A = session(PORT);
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const c = JSON.parse((await A.post('/api/create', { prompt: `容量测试第 ${i} 个关卡` })).body);
      ids.push(c.jobId);
      await waitDone(A, c.jobId);
    }
    const first = await rawRequest(PORT, '/api/public/' + ids[0]);
    const last = await rawRequest(PORT, '/api/public/' + ids[ids.length - 1]);
    check('超容量后最旧产物被淘汰（404）', first.status === 404, 'HTTP ' + first.status);
    check('最新产物仍可用', last.status === 200, 'HTTP ' + last.status);
  } finally { await srv.stop(); }
}

// ── E. 日志脱敏 ──────────────────────────────────────────────────
{
  const PORT = 7876;
  const srv = startServer({ RATE_PER_MIN: '50', DAILY_JOBS_PER_OWNER: '50' }, PORT);
  try {
    await waitReady(PORT);
    const A = session(PORT);
    const secretish = 'SENTINEL-PROMPT-7f3a';
    const c = JSON.parse((await A.post('/api/create', { prompt: secretish + ' 请加两个平台' })).body);
    await waitDone(A, c.jobId);
    const logs = srv.logs.join('');
    check('访问日志为结构化 JSON 行', /\{"t":"[^"]+","reqId":"[a-f0-9]{8}","m":"POST","p":"\/api\/create"/.test(logs));
    check('日志不含用户 prompt 原文', !logs.includes(secretish));
    check('日志不含 cookie 值', !/vplay_uid=[a-f0-9]{16}/.test(logs));
  } finally { await srv.stop(); }
}

const ok = summary('ISOLATION');
process.exit(ok ? 0 : 1);
