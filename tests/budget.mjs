/* D09：预算硬保护（预扣 + 结算退差）回归。
   语义从「预占后释放」改为「按上限预扣、结束退差」：
   - 崩溃 / 超时 / 无 usage 只会多扣，不会漏账
   - 并发无法同时通过检查（受理时已扣）
   - 跨日不退差（旧日的账不补贴新一天）
   全部用 OpenAI 兼容桩验证，不花钱。 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { startServer, waitReady, session, check, summary } from './_util.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STUB = 7882;
let mode = 'ok';        // ok | trunc | nouse
let perCall = 1200;
let delay = 250;
let calls = 0;

const stub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    calls += 1;
    if (req.url !== '/v1/chat/completions') { res.writeHead(404).end('{}'); return; }
    const truncated = mode === 'trunc';
    const content = truncated
      ? '{"level":{"platforms":[[0,520,900,60],[980,470,'
      : JSON.stringify({
        theme: { sky: '#123456' },
        physics: { gravity: 1100 },
        level: { platforms: [[0, 520, 900, 60], [1000, 460, 220, 24], [1400, 400, 220, 24], [1800, 520, 600, 60]] },
      });
    const body = {
      id: 'x',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: truncated ? 'length' : 'stop' }],
    };
    if (mode !== 'nouse') body.usage = { prompt_tokens: perCall - 200, completion_tokens: 200, total_tokens: perCall };
    setTimeout(() => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body)), delay);
  });
});
await new Promise((r) => stub.listen(STUB, '127.0.0.1', r));

const baseEnv = {
  AI_PROVIDER: 'openai',
  AI_BASE_URL: `http://127.0.0.1:${STUB}/v1`,
  AI_MODEL: 'stub',
  AI_API_KEY: 'sk-test-not-real',
  RATE_PER_MIN: '300',
  DAILY_JOBS_PER_OWNER: '99',
  MAX_CONCURRENT_JOBS: '4',
  MAX_CONCURRENT_PER_OWNER: '4',
  QUEUE_MAX: '8',
};

async function poll(sess, id, limit = 20000) {
  const t0 = Date.now();
  for (;;) {
    const j = JSON.parse((await sess.get('/api/jobs/' + id)).body);
    if (j.status === 'done' || j.status === 'failed') return j;
    if (Date.now() - t0 > limit) throw new Error('poll timeout');
    await sleep(120);
  }
}
const budgetOf = async (sess) => JSON.parse((await sess.get('/api/runtime')).body).budget;

try {
  // ── 1 预算只够一个任务：并发提交只能放行一个 ─────────────────
  mode = 'ok'; calls = 0;
  let srv = startServer({ ...baseEnv, DAILY_TOKEN_BUDGET: '5000' }, 7870);
  await waitReady(7870);
  {
    const A = session(7870);
    const B = session(7870);
    const [ra, rb] = await Promise.all([
      A.post('/api/create', { prompt: '用户 A 请求的内容示例' }),
      B.post('/api/create', { prompt: '用户 B 请求的内容示例' }),
    ]);
    const ok = [ra, rb].filter((r) => r.status === 202).length;
    const no = [ra, rb].filter((r) => r.status === 429).length;
    check('并发 2 个、预算只够 1 个 → 只放行 1 个', ok === 1 && no === 1, `202×${ok} / 429×${no}`);

    const win = ra.status === 202 ? ra : rb;
    const sess = ra.status === 202 ? A : B;
    const job = await poll(sess, JSON.parse(win.body).jobId);
    check('放行的任务完成', job.status === 'done', `${job.status}/${job.error}`);

    const b = await budgetOf(A);
    check('结算退差：实耗 1200 而不是预扣的约 4750', b.tokensToday === 1200, `tokensToday=${b.tokensToday}`);
    check('在途预扣归零', b.inflightCharged === 0, `inflight=${b.inflightCharged}`);

    // 退差后只剩 3800，仍不够一个新任务的预扣（约 4750）→ 应拒绝
    const C = session(7870);
    const r3 = await C.post('/api/create', { prompt: '余额不足时的第三次请求' });
    check('余额不足一个新任务的预扣 → 429 且原因是预算', r3.status === 429 && /global_token_budget/.test(r3.body), `${r3.status} ${r3.body.slice(0, 50)}`);
  }
  await srv.stop();

  // ── 2 预算充足：两个并发都能过 ───────────────────────────────
  srv = startServer({ ...baseEnv, DAILY_TOKEN_BUDGET: '12000' }, 7871);
  await waitReady(7871);
  {
    const A = session(7871);
    const B = session(7871);
    const [ra, rb] = await Promise.all([
      A.post('/api/create', { prompt: '预算充足时的第一个请求' }),
      B.post('/api/create', { prompt: '预算充足时的第二个请求' }),
    ]);
    check('预算充足 → 两个并发都放行', ra.status === 202 && rb.status === 202, `${ra.status}/${rb.status}`);
    const j1 = await poll(A, JSON.parse(ra.body).jobId);
    const j2 = await poll(B, JSON.parse(rb.body).jobId);
    check('两个任务都完成', j1.status === 'done' && j2.status === 'done', `${j1.status}/${j2.status}`);
    const b = await budgetOf(A);
    check('两任务合计按实际记账 2400', b.tokensToday === 2400, `tokensToday=${b.tokensToday}`);
  }
  await srv.stop();

  // ── 3 请求次数硬上限（独立于 token 预算）─────────────────────
  srv = startServer({ ...baseEnv, DAILY_TOKEN_BUDGET: '200000', DAILY_REQUESTS: '2' }, 7872);
  await waitReady(7872);
  {
    const S = session(7872);
    const r1 = await S.post('/api/create', { prompt: '请求次数上限测试一' });
    const r2 = await S.post('/api/create', { prompt: '请求次数上限测试二' });
    const r3 = await S.post('/api/create', { prompt: '请求次数上限测试三' });
    check('前两次通过', r1.status === 202 && r2.status === 202, `${r1.status}/${r2.status}`);
    check('第三次被请求数硬上限拦住', r3.status === 429 && /global_request_limit/.test(r3.body), `${r3.status} ${r3.body.slice(0, 50)}`);
  }
  await srv.stop();

  // ── 4 失败 + 重试：按两次调用记账 ───────────────────────────
  mode = 'trunc'; calls = 0;
  srv = startServer({ ...baseEnv, DAILY_TOKEN_BUDGET: '200000' }, 7873);
  await waitReady(7873);
  {
    const S = session(7873);
    const c = JSON.parse((await S.post('/api/create', { prompt: '必然失败的任务内容' })).body);
    const j = await poll(S, c.jobId);
    check('两次调用都截断 → 任务失败（不静默成功）', j.status === 'failed' && /model_truncated/.test(j.error), `${j.status}/${j.error}`);
    check('失败任务按两次调用记账 2400', j.tokens === 2400, `tokens=${j.tokens}`);
    const b = await budgetOf(S);
    check('失败消耗计入全站台账', b.tokensToday === 2400, `tokensToday=${b.tokensToday}`);
    check('失败后预扣归零', b.inflightCharged === 0, `inflight=${b.inflightCharged}`);
  }
  await srv.stop();

  // ── 5 usage 缺失 → 按预扣满额记账（保守，不退）──────────────
  mode = 'nouse'; calls = 0;
  srv = startServer({ ...baseEnv, DAILY_TOKEN_BUDGET: '200000' }, 7874);
  await waitReady(7874);
  {
    const S = session(7874);
    const c = JSON.parse((await S.post('/api/create', { prompt: '上游不返回 usage 的场景' })).body);
    const j = await poll(S, c.jobId);
    check('无 usage 时任务仍正常完成', j.status === 'done', `${j.status}/${j.error}`);
    check('无 usage → 按预扣满额记账（≥4000）', j.tokens >= 4000, `tokens=${j.tokens}`);
    const b = await budgetOf(S);
    check('无 usage 的消耗进了台账', b.tokensToday === j.tokens, `${b.tokensToday} vs ${j.tokens}`);
  }
  await srv.stop();

  // ── 6 重启恢复：预扣必须已落盘（崩溃不会白送额度）───────────
  mode = 'ok'; delay = 4000; calls = 0;
  const env6 = { ...baseEnv, DAILY_TOKEN_BUDGET: '200000' };
  srv = startServer(env6, 7875);
  await waitReady(7875);
  const A6 = session(7875);
  await A6.post('/api/create', { prompt: '重启恢复测试的请求内容' });
  await sleep(800);                        // 任务还在等模型
  const before = await budgetOf(A6);
  check('任务在途时预扣已体现在台账', before.tokensToday >= 4000 && before.inflightCharged >= 4000, JSON.stringify(before));
  await srv.stop();                        // 模拟容器被杀

  delay = 250;
  srv = startServer(env6, 7875, { reuseState: true });
  await waitReady(7875);
  {
    const B6 = session(7875);
    const after = await budgetOf(B6);
    check('重启后台账保留了在途预扣（不白送额度）', after.tokensToday >= 4000, `重启前 ${before.tokensToday} → 重启后 ${after.tokensToday}`);
    check('重启后在途计数从 0 重新开始', after.inflightCharged === 0, `inflight=${after.inflightCharged}`);
  }
  await srv.stop();

  // ── 7 台账不可写 → fail-closed（不能继续放行）──────────────
  const badPath = path.join(os.tmpdir(), 'ledger-blocker-' + Date.now());
  fs.writeFileSync(badPath, 'x');
  srv = startServer({ ...baseEnv, DAILY_TOKEN_BUDGET: '200000', STATE_FILE: path.join(badPath, 'state.json') }, 7876);
  await waitReady(7876);
  {
    const S = session(7876);
    const r = await S.post('/api/create', { prompt: '台账不可写时不应放行' });
    check('台账落盘失败 → 拒收新任务（fail-closed）', r.status >= 429 && /ledger_unavailable/.test(r.body), `${r.status} ${r.body.slice(0, 60)}`);
    const rt = JSON.parse((await S.get('/api/runtime')).body);
    check('/api/runtime 报出 ledgerOk=false', rt.budget.ledgerOk === false, JSON.stringify(rt.budget).slice(0, 120));
  }
  await srv.stop();
  fs.rmSync(badPath, { force: true });

  // ── 8 实际消耗超过预扣 → 台账必须补扣到实际值 ──────────────
  perCall = 6000;                      // 故意让单次 usage 远高于预扣
  srv = startServer({ ...baseEnv, DAILY_TOKEN_BUDGET: '200000' }, 7877);
  await waitReady(7877);
  {
    const S = session(7877);
    const c = JSON.parse((await S.post('/api/create', { prompt: '实际消耗超过预扣的场景' })).body);
    const j = await poll(S, c.jobId);
    check('超额消耗仍按实际记账（不截断到预扣）', j.status === 'done' && j.tokens === 6000, `${j.status} tokens=${j.tokens}`);
    const b = await budgetOf(S);
    check('超预扣部分补进全站台账', b.tokensToday === 6000, `tokensToday=${b.tokensToday}`);
    check('超额后预扣仍归零', b.inflightCharged === 0, `inflight=${b.inflightCharged}`);
  }
  await srv.stop();
  perCall = 1200;

  summary('BUDGET');
} catch (e) {
  console.error('BUDGET ERROR:', e.message);
  process.exit(1);
} finally {
  stub.close();
  process.exit(0);
}
