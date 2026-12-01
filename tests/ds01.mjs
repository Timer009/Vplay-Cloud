/* DS-01: deterministic numeric requests, budget, restore validation, product naming */
import { startServer, waitReady, rawRequest, postJson, session, check, summary } from './_util.mjs';

const PORT = 7864;
const srv = startServer({ RATE_PER_MIN: '200', DAILY_JOBS_PER_IP: '200' }, PORT);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function poll(sess, id, limit = 15000) {
  const t0 = Date.now();
  for (;;) {
    const r = await sess.get(`/api/jobs/${id}`);
    const j = JSON.parse(r.body);
    if (j.status === 'done' || j.status === 'failed') return j;
    if (Date.now() - t0 > limit) throw new Error('poll timeout');
    await sleep(120);
  }
}

try {
  await waitReady(PORT);
  const sess = session(PORT);

  const home = await rawRequest(PORT, '/');
  check('home uses Vplay Studio', home.status === 200 && /Vplay Studio/.test(home.body) && !/Vplay Cloud/.test(home.body));
  const player = await rawRequest(PORT, '/player.html');
  check('player page uses Vplay Studio', player.status === 200 && /Vplay Studio/.test(player.body) && !/Vplay Cloud/.test(player.body));
  const meta = JSON.parse((await sess.get('/api/meta')).body);
  check('meta version rc4', meta.version === 'f01.0.0-rc4', meta.version);
  check('meta labels provider without raw openai', meta.providerLabel && meta.providerLabel !== 'openai' && meta.protocol, JSON.stringify(meta));
  check('meta in mock is clearly degraded', meta.mode === 'mock' && meta.degraded === true);

  check('three presets and five themes are published',
    meta.spacePresets.map(({ id }) => id).join(',') === 'moon-training,mars-crosswind,europa-icefield' &&
    Object.keys(meta.spaceVisuals).join(',') === 'moon,mars,ice,europa,io');
  for (const { id, level } of meta.spacePresets) {
    const res = await sess.post('/api/restore-level', { level });
    check(`${id} passes server restore with all parameters intact`, res.status === 200 &&
      JSON.stringify(JSON.parse(res.body).level) === JSON.stringify(level), res.body);
  }
  const europa = meta.spacePresets.find(({ id }) => id === 'europa-icefield').level;
  for (const visual of Object.keys(meta.spaceVisuals)) {
    const res = await sess.post('/api/restore-level', { level: { ...europa, visual } });
    check(`${visual} can be restored`, res.status === 200 && JSON.parse(res.body).level.visual === visual);
  }
  const invalidTheme = await sess.post('/api/restore-level', { level: { ...europa, visual: 'unknown' } });
  check('unknown themes remain rejected', invalidTheme.status === 400);
  const invalidPresetEdit = await sess.post('/api/create', {
    template: 'space', taskType: 'physics', prompt: '侧风增加2', baseLevel: { ...europa, wind: 7 },
  });
  check('a preset-derived base still rejects out-of-range wind', invalidPresetEdit.status === 400 &&
    JSON.parse(invalidPresetEdit.body).error === 'invalid_base_level');

  const beforeRuntime = JSON.parse((await sess.get('/api/runtime')).body);
  const oob = await sess.post('/api/create', { prompt: '重力增加80%', taskType: 'physics', template: 'space' });
  const oobBody = JSON.parse(oob.body);
  check('38 +80% returns 422 with 68.4 / 28-65 / nearest 65',
    oob.status === 422 && oobBody.error === 'numeric_target_out_of_range' &&
    oobBody.numeric.mathTarget === 68.4 && oobBody.numeric.allowed[0] === 28 &&
    oobBody.numeric.allowed[1] === 65 && oobBody.numeric.nearest === 65, oob.body);
  const afterOob = JSON.parse((await sess.get('/api/runtime')).body);
  check('out-of-range numeric does not consume model budget', afterOob.budget.tokensToday === beforeRuntime.budget.tokensToday, `${beforeRuntime.budget.tokensToday}->${afterOob.budget.tokensToday}`);

  const amb = await sess.post('/api/create', { prompt: '重力增加80个百分点', taskType: 'physics', template: 'space' });
  check('percentage points on gravity returns 422 ambiguity', amb.status === 422 && JSON.parse(amb.body).error === 'numeric_ambiguous', amb.body);

  const unknown = await sess.post('/api/create', { prompt: '温度设置为30', taskType: 'physics', template: 'space' });
  check('unknown numeric field is rejected without a model call', unknown.status === 422 && JSON.parse(unknown.body).error === 'unsupported_field', unknown.body);

  const set = await sess.post('/api/create', { prompt: '重力设置为28', taskType: 'physics', template: 'space' });
  const setId = JSON.parse(set.body).jobId;
  const first = await poll(sess, setId);
  check('direct gravity 28 completes deterministically with 0 tokens',
    first.status === 'done' && first.level.gravity === 28 && first.deterministic === true &&
    first.tokens === 0 && first.provider === 'deterministic', JSON.stringify({ status: first.status, gravity: first.level?.gravity, tokens: first.tokens, provider: first.provider }));

  const inc = await sess.post('/api/create', { prompt: '重力增加80%', taskType: 'physics', template: 'space', baseJobId: setId });
  const incBody = JSON.parse(inc.body);
  if (!incBody.jobId) throw new Error(`inc create failed: ${inc.status} ${inc.body}`);
  const incJob = await poll(sess, incBody.jobId);
  check('true base 28 +80% -> 50.4, single field, other parameters preserved',
    incJob.status === 'done' && incJob.level.gravity === 50.4 && incJob.level.thrust === 135 &&
    incJob.level.fuel === 100 && incJob.level.wind === 0 && incJob.level.padWidth === 240, JSON.stringify(incJob.level));

  const bad = await sess.post('/api/create', { prompt: '重力设置为70', taskType: 'physics', template: 'space', baseJobId: setId });
  const badBody = JSON.parse(bad.body);
  check('direct 70 rejects with nearest 65 and no silent clamp', bad.status === 422 &&
    badBody.numeric.mathTarget === 70 && badBody.numeric.nearest === 65, bad.body);

  const mixed = await sess.post('/api/create', { prompt: '重力增加80%，换成火星主题', taskType: 'theme', template: 'space', baseJobId: setId });
  const mixedBody = JSON.parse(mixed.body);
  if (!mixedBody.jobId) throw new Error(`mixed create failed: ${mixed.status} ${mixed.body}`);
  const mixedJob = await poll(sess, mixedBody.jobId);
  check('mixed numeric + theme keeps program gravity and model theme',
    mixedJob.status === 'done' && mixedJob.level.gravity === 50.4 && mixedJob.level.visual === 'mars' &&
    mixedJob.deterministic === false && mixedJob.numeric?.finalValue === 50.4, JSON.stringify({ gravity: mixedJob.level?.gravity, visual: mixedJob.level?.visual, numeric: mixedJob.numeric }));

  const restore = await sess.post('/api/restore-level', {
    level: { template: 'space', title: '刷新恢复', gravity: 50.4, thrust: 135, fuel: 100, wind: 0, padWidth: 240, terrain: 'craters', visual: 'mars', difficulty: 'training', junk: 1 },
  });
  check('restore endpoint rejects unknown fields', restore.status === 400 && JSON.parse(restore.body).error === 'invalid_space_level', restore.body);

  const restoreOk = await sess.post('/api/restore-level', {
    level: { template: 'space', title: '刷新恢复', gravity: 50.4, thrust: 135, fuel: 100, wind: 0, padWidth: 240, terrain: 'craters', visual: 'mars', difficulty: 'training' },
  });
  const restored = JSON.parse(restoreOk.body);
  check('restore endpoint validates and sanitizes a legal state', restoreOk.status === 200 &&
    restored.validated === true && restored.level.gravity === 50.4 && restored.level.title === '刷新恢复', restoreOk.body);

  const restoreBad = await sess.post('/api/restore-level', { level: { template: 'space', gravity: 70 } });
  check('restore endpoint rejects out-of-range', restoreBad.status === 400, restoreBad.body);

  const cont = await sess.post('/api/create', {
    prompt: '重力增加10%', taskType: 'physics', template: 'space',
    baseLevel: restored.level,
  });
  const contBody = JSON.parse(cont.body);
  if (!contBody.jobId) throw new Error(`continuation create failed: ${cont.status} ${cont.body}`);
  const contJob = await poll(sess, contBody.jobId);
  check('restored level can continue editing without a live jobId', contJob.status === 'done' &&
    contJob.level.gravity === 55.44 && contJob.level.thrust === 135, JSON.stringify({ gravity: contJob.level?.gravity, status: contJob.status }));

  const badBase = await sess.post('/api/create', {
    prompt: '重力增加10%', taskType: 'physics', template: 'space',
    baseLevel: { template: 'space', gravity: 70, extra: true },
  });
  check('client-supplied baseLevel is validated', badBase.status === 400 && JSON.parse(badBase.body).error === 'invalid_base_level', badBase.body);

  const other = session(PORT);
  const isolated = await other.get(`/api/jobs/${setId}`);
  check('anonymous owner isolation retained', isolated.status === 404, `${isolated.status} ${isolated.body}`);

  const owner = await sess.get(`/api/jobs/${setId}`);
  check('owner can still read own job', owner.status === 200 && JSON.parse(owner.body).level.gravity === 28, owner.body);

  await srv.stop();
  const ok = summary('DS01 NUMERIC/STATE/NAMING');
  process.exit(ok ? 0 : 1);
} catch (error) {
  console.error(error);
  await srv.stop();
  process.exit(1);
}
