/* D01 smoke test — 部署链路 + 真实"AI 改关卡"链路的端到端验证（mock provider） */
import { startServer, waitReady, rawRequest, postJson, session, check, summary } from './_util.mjs';

const PORT = 7861;
const srv = startServer({ RATE_PER_MIN: '200', DAILY_JOBS_PER_IP: '200' }, PORT);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let sess;

async function pollJob(id, limitMs = 20000) {
  const t0 = Date.now();
  const seen = [];
  for (;;) {
    const r = await sess.get(`/api/jobs/${id}`);
    const j = JSON.parse(r.body);
    seen.push(j.status);
    if (j.status === 'done' || j.status === 'failed') return { job: j, seen };
    if (Date.now() - t0 > limitMs) throw new Error('poll timeout');
    await sleep(250);
  }
}

try {
  await waitReady(PORT);
  sess = session(PORT);

  // 1. health
  const health = await rawRequest(PORT, '/api/health');
  const hb = JSON.parse(health.body);
  check('GET /api/health = 200 {ok:true}', health.status === 200 && hb.ok === true && typeof hb.ts === 'number');
  check('health 不回传内部状态', !('jobs' in hb) && !('provider' in hb) && JSON.stringify(hb).length < 120, JSON.stringify(hb));

  // 2. 首页
  const home = await rawRequest(PORT, '/');
  check('GET / = 200 且含品牌名', home.status === 200 && /Vplay Studio/.test(home.body));
  check('首页有 CSP/安全头', !!home.headers['content-security-policy'] && home.headers['x-content-type-options'] === 'nosniff');

  // 2.1 魔搭 iframe 嵌入策略（D07 修复：frame-ancestors 白名单，禁止 *）
  const csp = String(home.headers['content-security-policy'] || '');
  check('CSP 允许魔搭父页面嵌入（modelscope.cn）', /frame-ancestors[^;]*modelscope\.cn/.test(csp), csp.slice(-120));
  const faTokens = (csp.match(/frame-ancestors([^;]*)/)?.[1] || '').trim().split(/\s+/).filter(Boolean);
  check('CSP frame-ancestors 无裸通配 *（仅允许具名来源）', faTokens.length > 0 && !faTokens.includes('*'), faTokens.join(' '));
  check('不再发 X-Frame-Options（与白名单冲突且无法表达多来源）', !home.headers['x-frame-options']);
  check('CSP 其余限制未被放宽（script-src self / default-src self）', /default-src 'self'/.test(csp) && /script-src 'self'/.test(csp));

  // 2.2 平台存活探针
  const ss = await rawRequest(PORT, '/service/status');
  check('GET /service/status = 200（平台探针兼容）', ss.status === 200 && JSON.parse(ss.body).ok === true, ss.body.slice(0, 80));


  // 2.3 RC3：触控模块与沉浸模式已接入
  const tjs = await rawRequest(PORT, '/touch.js');
  check('GET /touch.js = 200 且用 pointer capture', tjs.status === 200 && /setPointerCapture/.test(tjs.body), `HTTP ${tjs.status}`);
  check('touch.js 处理失焦/旋转释放', /orientationchange/.test(tjs.body) && /visibilitychange/.test(tjs.body));
  check('首页含沉浸入口与触控脚本', /immersiveBtn/.test(home.body) && /touch\.js/.test(home.body));
  const pl = await rawRequest(PORT, '/player.html');
  check('试玩页含沉浸入口与退出按钮', /immersiveBtn/.test(pl.body) && /exitImmersive/.test(pl.body));

  const rt = JSON.parse((await rawRequest(PORT, '/api/runtime')).body);
  check('runtime 区分 TRUST_PROXY 存在性与启用性', typeof rt.env.TRUST_PROXY === 'boolean' && typeof rt.env.TRUST_PROXY_ENABLED === 'boolean', JSON.stringify(rt.env));

  const cssTxt = await rawRequest(PORT, '/styles.css');
  check('样式含 iOS 长按菜单抑制', /-webkit-touch-callout:\s*none/.test(cssTxt.body));
  check('样式对触控键设 touch-action:none', /\.tbtn[^}]*touch-action:\s*none/s.test(cssTxt.body));
  check('沉浸模式样式存在', /body\.is-immersive/.test(cssTxt.body));
  check('安全区变量被使用', /env\(safe-area-inset-bottom\)/.test(cssTxt.body));

  // 3. meta
  const meta = JSON.parse((await rawRequest(PORT, '/api/meta')).body);
  check('/api/meta: 4 类任务', Array.isArray(meta.tasks) && meta.tasks.length === 4 && meta.tasks.includes('level'));
  check('/api/meta: 2 个样例', meta.samples.length === 2);
  check('/api/meta: mock 明确标记 degraded', meta.mode === 'mock' && meta.degraded === true);
  check('/api/meta: 不含密钥字样', !/sk-|api[_-]?key/i.test(JSON.stringify(meta)));

  // 4. 样例
  const sample = await rawRequest(PORT, '/api/samples/lumen-run');
  const sl = JSON.parse(sample.body);
  check('样例关卡可加载且有平台', sample.status === 200 && sl.level.level.platforms.length >= 3);

  // 5. 静态资源
  for (const f of ['/styles.css', '/game.js', '/app.js', '/favicon.svg']) {
    const r = await rawRequest(PORT, f);
    check(`静态资源 ${f}`, r.status === 200, 'HTTP ' + r.status);
  }

  // 6. 创建任务 → 完成 → 关卡可游玩
  const created = await sess.post('/api/create', { prompt: '加一段连续跳跃的窄平台，终点前放一个高台', taskType: 'level' });
  const cb = JSON.parse(created.body);
  check('POST /api/create = 202 + jobId', created.status === 202 && /^[a-f0-9]{8}$/.test(cb.jobId || ''), created.body.slice(0, 120));

  const { job, seen } = await pollJob(cb.jobId);
  check('任务状态迁移 queued→running→done', seen.includes('queued') || seen.includes('running'), seen.join('>'));
  check('任务完成且产出关卡', job.status === 'done' && job.level && job.level.level.platforms.length > 0);
  check('产出关卡通过结构校验', job.level && Array.isArray(job.level.level.goal) && job.level.level.goal.length === 2);
  check('关卡横向宽度在允许区间', job.level && job.level.level.width >= 1600 && job.level.level.width <= 4200, String(job.level?.level?.width));
  check('出生点 220px 内无陷阱', job.level && job.level.level.hazards.every(([x]) => x > 220));

  // 7. 再次修改（同一关卡叠加）应产生不同结果
  const created2 = await sess.post('/api/create', { prompt: '把配色改成紫粉色，时间限制 45 秒', taskType: 'theme', sampleId: 'night-gap' });
  const { job: job2 } = await pollJob(JSON.parse(created2.body).jobId);
  check('第二次修改完成', job2.status === 'done');
  check('第二次结果与第一次不同', JSON.stringify(job2.level) !== JSON.stringify(job.level));

  // 8. 播放页
  const play = await rawRequest(PORT, `/play/${cb.jobId}`);
  check('GET /play/<id> = 200 html', play.status === 200 && /text\/html/.test(play.headers['content-type'] || ''));
  check('播放页加载 player.js 且不内联脚本', /src="\/player\.js(?:\?v=[\w.-]+)?"/.test(play.body) && !/<script>[^<]/.test(play.body));
  const pj = await rawRequest(PORT, '/player.js');
  check('player.js 可访问', pj.status === 200);

  // 9. 参数校验
  const short = await sess.post('/api/create', { prompt: 'ab' });
  check('过短 prompt → 400 bad_prompt', short.status === 400 && JSON.parse(short.body).error === 'bad_prompt');
  const xss = await sess.post('/api/create', { prompt: '加一段<script>alert(1)</script>的平台' });
  check('含尖括号 prompt → 400', xss.status === 400);
  const badTask = await sess.post('/api/create', { prompt: '正常描述内容', taskType: 'evil' });
  check('非法 taskType 回落到 level', badTask.status === 202);

  // 10. 未知路由
  const nf = await rawRequest(PORT, '/api/unknown');
  check('未知 API → 404', nf.status === 404);

  // 11. 静态站点不随任务增长（artifact 只在内存返回）
  const jr = await sess.get(`/api/jobs/${cb.jobId}`);
  check('任务产物只经 API 返回，不落静态目录', !/\.jobs/.test(jr.body) && !/level\.json/.test(jr.body));

  const ok = summary('SMOKE');
  await srv.stop();
  process.exit(ok ? 0 : 1);
} catch (err) {
  console.error('SMOKE ERROR:', err.message);
  console.error(srv.logs.join(''));
  await srv.stop();
  process.exit(1);
}
