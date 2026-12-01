/* 验证「接真实模型」只需换 base_url：
   用本地 OpenAI 兼容桩服务替代真模型，检查请求形状、JSON 抽取、错误与超时处理。 */
import http from 'node:http';
import { startServer, waitReady, rawRequest, postJson, session, check, summary } from './_util.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 7866;
const STUB = 7899;

let stubMode = 'ok';
let lastBody = null;
let callCount = 0;

const stub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    callCount += 1;
    lastBody = JSON.parse(raw || '{}');
    if (req.url !== '/v1/chat/completions') { res.writeHead(404).end('{}'); return; }
    if (stubMode === 'http500') { res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"boom"}'); return; }
    if (stubMode === 'nojsonmode' && lastBody?.response_format) {
      res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":{"message":"response_format is not supported by this model"}}');
      return;
    }
    const spacePatches = {
      space: { gravity: 29, thrust: 145, fuel: 110, wind: -4, padWidth: 320,
        terrain: 'ridge', visual: 'mars', difficulty: 'expert', template: 'lumen' },
      'space-invalid': { thrust: 0 },
      'space-io': { visual: 'io' },
    };
    if (Object.hasOwn(spacePatches, stubMode)) {
      const patch = spacePatches[stubMode];
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(patch) } }], usage: { total_tokens: 400 },
      }));
      return;
    }
    const truncated = stubMode === 'trunc' && callCount === 1;
    const content = truncated
      ? '{"level":{"platforms":[[0,520,900,60],[980,470,'
      : (stubMode === 'badjson'
        ? 'sure! here you go: {not json'
        : JSON.stringify({
        title: 'Stub Forge',
        theme: { sky: '#001122', ground: '#112244', accent: '#ff00aa' },
        physics: { gravity: 1200, moveSpeed: 320, jumpVelocity: 640 },
        rules: { timeLimitSec: 42, lives: 2 },
        level: { width: 2400, platforms: [[0, 520, 900, 60], [1000, 460, 220, 24], [1400, 400, 220, 24], [1800, 520, 600, 60]], coins: [[1050, 410], [1450, 350], [1900, 470]], hazards: [[1650, 540, 90, 20]], goal: [2200, 460] },
      }));
    const payload = { id: 'x', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: truncated ? 'length' : 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 300, total_tokens: 1200 } };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload));
  });
});
await new Promise((r) => stub.listen(STUB, '127.0.0.1', r));

const srv = startServer({
  AI_PROVIDER: 'openai',
  AI_BASE_URL: `http://127.0.0.1:${STUB}/v1`,
  AI_MODEL: 'stub-model',
  AI_API_KEY: 'sk-test-not-a-real-key',
  RATE_PER_MIN: '100',
  DAILY_JOBS_PER_IP: '100',
  DAILY_TOKEN_BUDGET: '100000',
}, PORT);

let S;
async function poll(id, limit = 15000) {
  const t0 = Date.now();
  for (;;) {
    const j = JSON.parse((await S.get('/api/jobs/' + id)).body);
    if (j.status === 'done' || j.status === 'failed') return j;
    if (Date.now() - t0 > limit) throw new Error('poll timeout');
    await sleep(200);
  }
}

try {
  await waitReady(PORT);
  S = session(PORT);

  const meta = JSON.parse((await rawRequest(PORT, '/api/meta')).body);
  check('openai 模式下不标 degraded', meta.mode === 'openai' && meta.degraded === false, JSON.stringify({ mode: meta.mode, degraded: meta.degraded }));

  const c = JSON.parse((await S.post('/api/create', { prompt: '把天空改成深蓝，加两个浮空平台', taskType: 'level' })).body);
  const job = await poll(c.jobId);
  check('走 OpenAI 兼容路径完成任务', job.status === 'done', `${job.status}/${job.error}`);
  check('请求打到 /v1/chat/completions', !!lastBody);
  check('请求体含 model 与 response_format=json_object', lastBody?.model === 'stub-model' && lastBody?.response_format?.type === 'json_object');
  check('system prompt 限制为「只输出 JSON」', /only|output ONE JSON/i.test(lastBody?.messages?.[0]?.content || ''));
  check('模型返回值被正确应用', job.level?.title === 'Stub Forge' && job.level?.rules?.timeLimitSec === 42, `${job.level?.title}/${job.level?.rules?.timeLimitSec}`);
  check('usage 被记账（1200 tokens）', job.tokens === 1200, String(job.tokens));

  stubMode = 'http500';
  const c2 = JSON.parse((await S.post('/api/create', { prompt: '上游报错时的行为验证' })).body);
  const j2 = await poll(c2.jobId);
  check('上游 500 → 任务 failed 且错误可读', j2.status === 'failed' && /model_http_500/.test(j2.error || ''), `${j2.status}/${j2.error}`);

  stubMode = 'nojsonmode';
  const c4 = JSON.parse((await S.post('/api/create', { prompt: '端点不支持 json_object 时的降级验证' })).body);
  const j4 = await poll(c4.jobId);
  check('端点拒绝 response_format → 自动降级重试成功', j4.status === 'done', `${j4.status}/${j4.error}`);
  check('降级后请求体不再带 response_format', lastBody && lastBody.response_format === undefined);

  stubMode = 'trunc'; callCount = 0;
  const c5 = JSON.parse((await S.post('/api/create', { prompt: '首次输出被截断时的修复重试验证' })).body);
  const j5 = await poll(c5.jobId);
  check('首次输出截断（finish_reason=length）→ 修复重试后成功', j5.status === 'done', `${j5.status}/${j5.error}`);
  check('修复重试确实发了第二次请求', callCount === 2, 'calls=' + callCount);
  check('两次调用的 token 都计入预算台账', j5.tokens === 2400, 'tokens=' + j5.tokens);

  stubMode = 'badjson';
  const c3 = JSON.parse((await S.post('/api/create', { prompt: '上游返回非法 JSON 的行为验证' })).body);
  const j3 = await poll(c3.jobId);
  check('非法 JSON → model_bad_json', j3.status === 'failed' && j3.error === 'model_bad_json', `${j3.status}/${j3.error}`);
  check('失败调用也记账（两次调用 2400 tokens 不白扔）', j3.tokens === 2400, 'tokens=' + j3.tokens);
  check('失败调用也记账（两次调用 2400 tokens 不白扔）', j3.tokens === 2400, 'tokens=' + j3.tokens);

  const spaceRequest = { prompt: '降低航天着陆重力并改用火星地形', template: 'space' };
  stubMode = 'space';
  const space = await poll(JSON.parse((await S.post('/api/create', spaceRequest)).body).jobId);
  check('航天任务使用专门 schema 与航天基线', /padWidth/.test(lastBody.messages[0].content)
    && lastBody.messages[1].content.includes('"template":"space"'));
  check('航天 JSON 通过校验并应用八个参数，模板标识受保护', space.status === 'done'
    && JSON.stringify(space.level) === JSON.stringify({
      template: 'space', title: '航天着陆 · 静海', gravity: 29, thrust: 145, fuel: 110,
      wind: -4, padWidth: 320, terrain: 'ridge', visual: 'mars', difficulty: 'expert',
    }));
  check('航天任务走同一 token 结算', space.tokens === 400);
  const revision = { ...spaceRequest, baseJobId: space.id };
  check('其他会话不能用该任务继续修正', (await session(PORT).post('/api/create', revision)).status === 409);
  check('继续修正拒绝跨模板基线', (await S.post('/api/create', { ...revision, template: 'lumen' })).status === 409);
  const edited = await poll(JSON.parse((await S.post('/api/create', revision)).body).jobId);
  check('继续修正以当前航天版本发给模型', edited.status === 'done'
    && lastBody.messages[1].content.includes('"gravity":29'));
  stubMode = 'space-invalid';
  const invalid = await poll(JSON.parse((await S.post('/api/create', revision)).body).jobId);
  check('拒绝超出范围的推力并保留模型消耗', invalid.status === 'failed'
    && invalid.error === 'invalid_space_patch: thrust' && invalid.tokens === 400);
  check('无效航天产物不可公开试玩', (await S.get('/api/public/' + invalid.id)).status === 404);

  const europa = meta.spacePresets.find(({ id }) => id === 'europa-icefield').level;
  stubMode = 'space-io';
  const themedRequest = { ...spaceRequest, prompt: '换成木卫一火山主题', taskType: 'theme', baseLevel: europa };
  const themed = await poll(JSON.parse((await S.post('/api/create', themedRequest)).body).jobId);
  check('模型提示包含新主题且使用欧罗巴预设作为基线',
    lastBody.messages[0].content.includes('europa | io') && lastBody.messages[0].content.includes('io = 木卫一火山') &&
    lastBody.messages[1].content.includes(JSON.stringify(europa)));
  check('自然语言可从预设修改新主题并保留其他参数',
    themed.status === 'done' && JSON.stringify(themed.level) === JSON.stringify({ ...europa, visual: 'io' }));
  const shared = JSON.parse((await session(PORT).get('/api/public/' + themed.id)).body);
  check('独立试玩接口保留生成的新主题', shared.level?.visual === 'io');

  const ok = summary('PROVIDER');
  await srv.stop(); stub.close();
  process.exit(ok ? 0 : 1);
} catch (err) {
  console.error('PROVIDER ERROR:', err.message);
  console.error(srv.logs.join(''));
  await srv.stop(); stub.close();
  process.exit(1);
}
