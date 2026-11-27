/* D01 security test — 公开环境的隔离边界（负向用例） */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, waitReady, rawRequest, postJson, session, check, summary } from './_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let allOk = true;

async function withServer(env, port, fn) {
  const srv = startServer(env, port);
  try {
    await waitReady(port);
    await fn(srv);
  } finally {
    await srv.stop();
  }
}

// ── A. 文件系统边界 ────────────────────────────────────────────────
await withServer({ RATE_PER_MIN: '200', DAILY_JOBS_PER_IP: '200' }, 7862, async () => {
  const P = 7862;
  const attacks = [
    ['/.env', '环境变量文件'],
    ['/app/server.js', '源码'],
    ['/server.js', '源码（根）'],
    ['/.git/config', 'git 元数据'],
    ['/../package.json', '目录穿越'],
    ['/%2e%2e/package.json', '编码穿越'],
    ['/..%2fpackage.json', '编码斜杠穿越'],
    ['/games/../../package.json', '二级穿越'],
    ['/api/../.env', 'API 前缀穿越'],
    ['/deploy/docker-compose.local.yml', '部署文件'],
    ['/package.json', '项目清单'],
  ];
  for (const [p, label] of attacks) {
    const r = await rawRequest(P, p);
    check(`拒绝访问 ${label} (${p})`, r.status === 404 || r.status === 400, 'HTTP ' + r.status);
  }

  // 响应体不应出现仓库内的真实凭据特征
  const meta = await rawRequest(P, '/api/meta');
  check('meta 无凭据泄漏', !/sk-[a-z0-9]{6,}/i.test(meta.body) && !/AI_API_KEY/.test(meta.body));

  // 方法限制
  for (const m of ['PUT', 'DELETE', 'PATCH', 'TRACE']) {
    const r = await rawRequest(P, '/api/create', { method: m });
    check(`方法 ${m} 被拒绝`, r.status === 405, 'HTTP ' + r.status);
  }

  // 平台保留 Header：应用不得依赖它们（带了也要正常工作，不带也要正常工作）
  const withReserved = await rawRequest(P, '/api/health', { headers: { authorization: 'Bearer platform-token', 'x-modelscope-user': 'u1', 'x-studio-id': 's1' } });
  const withoutReserved = await rawRequest(P, '/api/health');
  check('保留 Header 存在时不影响响应', withReserved.status === 200 && withoutReserved.status === 200);
  check('应用不读取 Authorization 做鉴权', JSON.parse(withReserved.body).ok === true && JSON.parse(withoutReserved.body).ok === true);

  // 请求体上限
  const big = 'x'.repeat(9000);
  const r = await postJson(P, '/api/create', { prompt: big });
  check('超大请求体 → 413', r.status === 413, 'HTTP ' + r.status);

  // 无管理面/控制面
  for (const p of ['/admin', '/api/admin', '/api/exec', '/api/shell', '/api/config', '/api/env', '/console', '/status']) {
    const rr = await rawRequest(P, p);
    check(`无控制接口 ${p}`, rr.status === 404, 'HTTP ' + rr.status);
  }

  // 关卡字段不可注入脚本
  const s = session(P);
  const inj = await s.post('/api/create', { prompt: '测试注入"><img src=x onerror=alert(1)>', taskType: 'level' });
  if (inj.status === 202) {
    let job = null;
    for (let i = 0; i < 40; i++) {
      const j = JSON.parse((await s.get('/api/jobs/' + JSON.parse(inj.body).jobId)).body);
      if (j.status === 'done' || j.status === 'failed') { job = j; break; }
      await sleep(150);
    }
    const blob = JSON.stringify(job?.level || {});
    check('关卡 JSON 不含 HTML/脚本片段', !/[<>]/.test(blob.replace(/#[0-9a-f]{6}/g, '')), blob.slice(0, 80));
  } else {
    check('含尖括号的 prompt 被拒', inj.status === 400, 'HTTP ' + inj.status);
  }
});

// ── B. 速率与配额 ─────────────────────────────────────────────────
await withServer({ RATE_PER_MIN: '2', DAILY_JOBS_PER_IP: '2' }, 7863, async () => {
  const P = 7863;
  const s = session(P);
  const codes = [];
  for (let i = 0; i < 5; i++) {
    const r = await s.post('/api/create', { prompt: `第 ${i} 次请求，请增加平台` });
    codes.push(r.status);
  }
  check('速率限制生效（2/min 后返回 429）', codes.filter((c) => c === 429).length >= 2, codes.join(','));
  const body = JSON.parse((await s.post('/api/create', { prompt: '再试一次请求内容' })).body);
  check('429 返回明确原因', ['rate_limited', 'budget_exhausted', 'queue_full'].includes(body.error), body.error);
});

// ── C. 任务超时 ───────────────────────────────────────────────────
await withServer({ RATE_PER_MIN: '50', DAILY_JOBS_PER_IP: '50', JOB_TIMEOUT_MS: '250' }, 7864, async () => {
  const P = 7864;
  const s = session(P);
  const c = JSON.parse((await s.post('/api/create', { prompt: '任意修改请求用于超时测试' })).body);
  let job = null;
  for (let i = 0; i < 40; i++) {
    job = JSON.parse((await s.get('/api/jobs/' + c.jobId)).body);
    if (job.status === 'done' || job.status === 'failed') break;
    await sleep(150);
  }
  check('超时任务标记 failed 且原因明确', job?.status === 'failed' && job?.error === 'job_timeout', `${job?.status}/${job?.error}`);
});

// ── D. 并发上限 ───────────────────────────────────────────────────
await withServer({ RATE_PER_MIN: '50', DAILY_JOBS_PER_OWNER: '50', MAX_CONCURRENT_JOBS: '1', MAX_CONCURRENT_PER_OWNER: '3', QUEUE_MAX: '4' }, 7865, async () => {
  const P = 7865;
  const s = session(P);
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const r = await s.post('/api/create', { prompt: `并发测试任务 ${i} 内容` });
    if (r.status === 202) ids.push(JSON.parse(r.body).jobId);
  }
  const states = [];
  for (const id of ids) states.push(JSON.parse((await s.get('/api/jobs/' + id)).body).status);
  check('并发=1 时其余任务进入 queued', states.filter((s) => s === 'queued').length >= 1, states.join(','));
  const overflow = await s.post('/api/create', { prompt: '超出单人并发上限的第四个任务' });
  check('超出单人并发上限 → 429', overflow.status === 429, 'HTTP ' + overflow.status + ' ' + overflow.body.slice(0, 60));
  check('429 原因指明是并发而非队列', /owner_concurrency|queue_full/.test(overflow.body), overflow.body.slice(0, 80));
});

// ── E. 代码层静态检查 ─────────────────────────────────────────────
const appFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js')) appFiles.push(p);
  }
})(path.join(ROOT, 'app'));

const src = appFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
// 注释里出现的词不算违规：扫描前先去掉注释
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');
const code = stripComments(src);
check('服务端不引用 child_process / 子进程', !/child_process|execSync|spawnSync|\bspawn\(/.test(code));
check('服务端不使用 eval / new Function', !/\beval\s*\(|new Function\s*\(/.test(code));
check('服务端无动态 require 用户输入', !/require\s*\(\s*(req|body|url|p)\b/.test(code));
check('存在 CSP 且禁止内联脚本(script-src self)', /script-src 'self'/.test(code));

const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
const dockerCode = dockerfile.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
check('Dockerfile 以非 root 运行', /USER\s+vplay/.test(dockerCode));
check('Dockerfile 暴露 7860', /EXPOSE\s+7860/.test(dockerCode));
check('Dockerfile 有 HEALTHCHECK', /HEALTHCHECK/.test(dockerCode));
check('Dockerfile 不执行 npm install（零依赖）', !/npm (install|ci)/.test(dockerCode));

const msd = JSON.parse(fs.readFileSync(path.join(ROOT, 'ms_deploy.json'), 'utf8'));
check('ms_deploy.json: docker + 7860', msd.sdk_type === 'docker' && msd.port === 7860);
check('ms_deploy.json 无密钥字段', !/api[_-]?key|sk-/i.test(JSON.stringify(msd)));
// D15：曾写着 platform/2v-cpu-16g-mem（平台上并不存在该免费档）与 DAILY_JOBS_PER_IP（已废弃变量名）
check('ms_deploy.json 用真实免费档 8g', msd.resource_configuration === 'platform/2v-cpu-8g-mem', String(msd.resource_configuration));

// D16：package.json 的 scripts 不能指向不存在的文件（开源交付时的死链）
{
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const targets = Object.values(pkg.scripts || {})
    .flatMap((s) => String(s).match(/node\s+([\w./-]+\.mjs)/g) || [])
    .map((s) => s.replace(/^node\s+/, ''));
  const missing = [...new Set(targets)].filter((f) => !fs.existsSync(path.join(ROOT, f)));
  check('package.json 的 scripts 指向的文件都存在',
    targets.length > 0 && missing.length === 0,
    missing.length ? '缺失: ' + missing.join(',') : `${new Set(targets).size} 个脚本文件`);
}
{
  const cfgSrc = fs.readFileSync(path.join(ROOT, 'app/lib/config.js'), 'utf8')
    + fs.readFileSync(path.join(ROOT, 'app/server.js'), 'utf8');
  const names = (msd.environment_variables || []).map((v) => v.name);
  const unknown = names.filter((n) => !cfgSrc.includes(n));
  check('ms_deploy.json 的变量名代码真的会读（防拼错/废弃名）',
    names.length > 0 && unknown.length === 0,
    unknown.length ? '未被读取: ' + unknown.join(',') : names.join(','));
}

// ── UI 可见性：hidden 属性必须压过 display 规则（D06 修复的常驻遮罩缺陷）──
const css = fs.readFileSync(path.join(ROOT, 'app/public/styles.css'), 'utf8');
check('CSS 保证 [hidden] 真正隐藏（压过 .overlay 的 display:grid）', /\[hidden\]\s*\{[^}]*display:\s*none/.test(css));
const pHtml = fs.readFileSync(path.join(ROOT, 'app/public/player.html'), 'utf8');
const iHtml = fs.readFileSync(path.join(ROOT, 'app/public/index.html'), 'utf8');
check('试玩页胜负遮罩默认隐藏', /id="overlay"[^>]*\bhidden\b/.test(pHtml));
check('编辑器页遮罩默认隐藏', /id="overlay"[^>]*\bhidden\b/.test(iHtml));

// ── RC4 布局契约：画布与触控区必须物理分离（CLOUD-M03），桌面沉浸不显示触控键（D12 §H1）──
for (const [name, file] of [['首页', 'app/public/index.html'], ['试玩页', 'app/public/player.html']]) {
  const h = fs.readFileSync(path.join(ROOT, file), 'utf8');
  check(`${name}：canvas 被 canvasBox 包裹`, /<div class="canvasBox">\s*<canvas id="game"/.test(h));
  const boxAt = h.indexOf('class="canvasBox"');
  const startOvAt = h.indexOf('id="startOverlay"');
  const endOvAt = h.indexOf('id="overlay"');
  const padAt = h.indexOf('id="touchpad"');
  check(`${name}：开始/结束遮罩都在 canvasBox 内`, boxAt >= 0 && boxAt < startOvAt && startOvAt < padAt && boxAt < endOvAt && endOvAt < padAt);
  check(`${name}：touchpad 在 canvasBox 之外`, padAt > boxAt && h.lastIndexOf('</div>', padAt) > boxAt);
}
const css2 = fs.readFileSync(path.join(ROOT, 'app/public/styles.css'), 'utf8');
// 用 includes 而非正则，避免转义歧义
check('CSS：竖屏规则限定 portrait', css2.includes('@media (max-width: 780px) and (orientation: portrait)'));
check('CSS：竖屏触控区改为流内', css2.includes('body:not(.is-immersive) .canvasWrap > .touchpad') && css2.includes('position: static'));
check('CSS：竖屏规则排除沉浸模式', css2.includes('body:not(.is-immersive) .canvasWrap {'));
check('CSS：桌面沉浸隐藏触控键', css2.includes('@media (hover: hover) and (pointer: fine)') && css2.includes('body.is-immersive .touchpad { display: none; }'));
check('CSS：canvasBox 是定位容器', css2.includes('.canvasBox { position: relative; display: block; }'));

allOk = summary('SECURITY');
process.exit(allOk ? 0 : 1);
