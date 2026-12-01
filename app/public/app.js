/* Vplay Cloud — demo UI controller (RC1) */
(function () {
  'use strict';

  const el = (id) => document.getElementById(id);
  const preview = window.VplayPreview;
  const SAVE_KEY = 'vplay_studio_state_v1';
  const state = { task: 'level', meta: null, busy: false, sampleId: null, level: null, baseLevel: null, baseJobId: null, result: '', numeric: null };

  const statusEl = el('status');
  const goBtn = el('goBtn');
  const overlay = el('overlay');
  const overlayText = el('overlayText');
  const startOverlay = el('startOverlay');
  const numericHint = el('numericHint');
  const numericMessage = el('numericMessage');
  const spaceOptions = el('spaceOptions');
  const spacePresets = el('spacePresets');
  const spaceVisual = el('spaceVisual');
  const promptField = el('prompt');
  const suggestions = el('promptSuggestions');

  const FIELD_LABEL = {
    thrust: '推力', fuel: '燃料', wind: '侧风', padWidth: '着陆台宽度',
    terrain: '地形', visual: '视觉主题', difficulty: '难度',
    sky: '天空色', ground: '地面色', accent: '强调色',
    gravity: '重力', moveSpeed: '移动速度', jumpVelocity: '跳跃力',
    timeLimitSec: '限时(秒)', lives: '生命',
    platforms: '平台数', coins: '金币数', hazards: '陷阱数', goal: '终点位置',
  };
  const KEEP_LABEL = { hazards: '陷阱', coins: '金币', platforms: '平台' };
  const SPACE_FIELDS = ['gravity', 'thrust', 'fuel', 'wind', 'padWidth', 'difficulty', 'terrain', 'visual'];
  const LUMEN_FIELDS = ['gravity', 'moveSpeed', 'jumpVelocity', 'timeLimitSec', 'lives',
    'platforms', 'coins', 'hazards', 'sky', 'ground', 'accent', 'goal'];
  const TERRAIN_LABEL = { plain: '平原', craters: '陨石坑', ridge: '山脊' };
  const DIFFICULTY_LABEL = { training: '训练', standard: '标准', expert: '专家' };
  const WORKBENCH = {
    space: {
      level: ['调整着陆台和周围地形。', '加宽着陆台', '改为崎岖山脊地形', '设计适合新手的着陆关卡'],
      physics: ['调整飞船的重力、推力、侧风和燃料。', '降低重力，增强推力', '减弱侧风', '增加燃料'],
      difficulty: ['调整着陆容错，设置练习或挑战目标。', '调整为训练难度', '缩小着陆台，增强侧风', '增加挑战，保留足够燃料'],
      theme: ['调整着陆地点的视觉风格。', '切换到木卫一火山主题', '换成欧罗巴冰蓝风格', '改成火星主题，其他参数保持不变'],
    },
    lumen: {
      level: ['布置平台、金币、陷阱和终点。', '加三段可连续跳跃的窄平台', '在高台上布置金币', '让终点前的最后一跳更短'],
      physics: ['调整奔跑速度、重力和跳跃力度。', '让角色跑得更快', '提高跳跃力度', '降低重力，让跳跃更轻盈'],
      difficulty: ['调整生命、限时和障碍密度。', '增加生命，延长限时', '减少陷阱，保留金币', '缩短限时，保留平台布局'],
      theme: ['调整天空、地面和强调色。', '把天空改成深紫色', '把地面改成深蓝色', '用青绿色作为强调色'],
    },
  };

  const setText = (id, v) => { const e = el(id); if (e) e.textContent = v; };
  const autoplay = window.VplayAutoplay.attach((draft) => {
    setDraft(draft);
    setStatus('已填入验证反馈，可编辑后手动生成。');
  }, applyValidatedRepair);

  function setDraft(text) {
    promptField.value = text;
    promptField.dispatchEvent(new Event('input'));
    promptField.focus();
  }

  function setStatus(msg, kind) {
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (kind ? ' is-' + kind : '');
  }

  function showOverlay(text) {
    state.result = text;
    overlayText.textContent = text;
    overlay.hidden = false;
  }

  function hideNumericHint() {
    if (!numericHint) return;
    numericHint.hidden = true;
    const btn = el('useNearestBtn');
    if (btn) { btn.hidden = true; btn.dataset.prompt = ''; }
  }

  function showNumericHint(message, nearest, suggestedPrompt) {
    if (!numericHint) return;
    numericMessage.textContent = message || '无法按明确数值要求计算。';
    const btn = el('useNearestBtn');
    if (btn) {
      const hasNearest = Number.isFinite(Number(nearest));
      btn.hidden = !hasNearest;
      btn.textContent = hasNearest ? `采用最近合法值 ${nearest}` : '采用最近合法值';
      btn.dataset.prompt = suggestedPrompt || '';
    }
    numericHint.hidden = false;
  }

  function saveCreativeState(level) {
    if (state.challenge || !level || level.template !== 'space') return;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        v: 1, version: state.meta?.version || '', savedAt: Date.now(),
        level: {
          template: level.template, title: level.title,
          gravity: level.gravity, thrust: level.thrust, fuel: level.fuel,
          wind: level.wind, padWidth: level.padWidth,
          terrain: level.terrain, visual: level.visual, difficulty: level.difficulty,
        },
      }));
    } catch { /* private mode / quota */ }
  }

  function clearCreativeState() {
    if (state.challenge) return;
    try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
  }

  function validateSpaceSnapshot(level, version) {
    return getJson('/api/restore-level', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ level, appVersion: version || '' }),
    });
  }

  async function restoreCreativeState() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    } catch { saved = null; }
    if (!saved?.level) return false;
    try {
      const body = await validateSpaceSnapshot(saved.level, saved.version);
      const level = body.level;
      state.baseJobId = null;
      state.sampleId = null;
      el('template').value = 'space';
      updateTemplateUi();
      play(level, '刷新恢复（服务端已校验）', 'base');
      el('diffPanel').hidden = true;
      setBusy(false);
      setStatus('已恢复上次创作的已校验参数；可继续修改，或点「新建创作」回到默认。', 'ok');
      return true;
    } catch {
      clearCreativeState();
      return false;
    }
  }

  function setSource(label, kind) {
    state.source = { label, kind };
    const tag = el('sourceTag');
    tag.textContent = label;
    tag.className = 'tag' + (kind ? ' tag--' + kind : '');
  }

  function play(level, label, kind) {
    document.body.classList.add('is-ready');
    state.level = level;
    state.baseLevel = level;
    state.result = '';
    updateSpaceOptions(level);
    renderCurrentParams(level);
    autoplay.update(level);
    syncChallengeControls();
    el('feedbackBtn').hidden = false;
    setText('levelKind', level.template === 'space' ? '场景' : '关卡');
    el('levelTitle').textContent = level.title || 'Untitled';
    setSource(label, kind);
    overlay.hidden = true;
    startOverlay.hidden = false;
    preview.mount(level, {
      onPhase: (p) => {
        if (p === 'ready') document.body.classList.add('is-ready');
        else { document.body.classList.remove('is-ready'); startOverlay.hidden = true; }
      },
      onWin: (t) => showOverlay(t || '通关！'),
      onLose: (t) => showOverlay(t || '失败'),
    });
  }

  function flatten(lv) {
    if (lv?.template === 'space') return lv;
    const L = lv?.level || {};
    return {
      sky: lv?.theme?.sky, ground: lv?.theme?.ground, accent: lv?.theme?.accent,
      gravity: lv?.physics?.gravity, moveSpeed: lv?.physics?.moveSpeed, jumpVelocity: lv?.physics?.jumpVelocity,
      timeLimitSec: lv?.rules?.timeLimitSec, lives: lv?.rules?.lives,
      platforms: (L.platforms || []).length, coins: (L.coins || []).length, hazards: (L.hazards || []).length,
      goal: L.goal?.join(' / '),
    };
  }

  function displayValue(key, value) {
    if (key === 'terrain') return TERRAIN_LABEL[value] || value;
    if (key === 'visual') return state.meta?.spaceVisuals[value] || value;
    if (key === 'difficulty') return DIFFICULTY_LABEL[value] || value;
    if (key === 'wind' && value !== 0) return `${Math.abs(value)} 向${value > 0 ? '右' : '左'}`;
    return String(value);
  }

  function renderCurrentParams(level) {
    const values = flatten(level);
    const fields = level.template === 'space' ? SPACE_FIELDS : LUMEN_FIELDS;
    const items = fields.map((key) => {
      const item = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = FIELD_LABEL[key];
      dd.dataset.param = key;
      dd.textContent = displayValue(key, values[key]);
      item.append(dt, dd);
      return item;
    });
    el('currentParams').replaceChildren(...items);
  }

  function renderDiff(before, after, origin, adjustments) {
    state.diff = { before, after, origin, adjustments };
    const a = flatten(before);
    const b = flatten(after);
    const rows = [];
    for (const k of Object.keys(FIELD_LABEL)) {
      if (a[k] === undefined || b[k] === undefined) continue;
      if (a[k] !== b[k]) {
        rows.push([FIELD_LABEL[k], displayValue(k, a[k]), displayValue(k, b[k])]);
      } else if (Object.hasOwn(KEEP_LABEL, k) &&
          JSON.stringify(before.level?.[k]) !== JSON.stringify(after.level?.[k])) {
        rows.push([FIELD_LABEL[k].replace(/数$/, ''), String(a[k]), `${b[k]} · 布局已调整`]);
      }
    }
    const panel = el('diffPanel');
    const box = el('diffRows');
    box.innerHTML = '';
    panel.hidden = false;
    panel.closest('details').open = true;
    setText('diffOrigin', origin);
    if (!rows.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = '这次没有可比较的参数变化。';
      box.appendChild(p);
    } else {
      const table = document.createElement('table');
      table.className = 'diff__table';
      table.innerHTML = '<thead><tr><th>参数</th><th>修改前</th><th>修改后</th></tr></thead>';
      const tbody = document.createElement('tbody');
      for (const [name, from, to] of rows) {
        const tr = document.createElement('tr');
        const c1 = document.createElement('td'); c1.textContent = name;
        const c2 = document.createElement('td'); c2.textContent = from; c2.className = 'diff__from';
        const c3 = document.createElement('td'); c3.textContent = to; c3.className = 'diff__to';
        tr.append(c1, c2, c3);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      box.appendChild(table);
    }

    const kept = (adjustments || [])
      .filter((x) => String(x).startsWith('kept:'))
      .map((x) => KEEP_LABEL[x.slice(5)] || x.slice(5));
    const keptRow = el('keptRow');
    if (kept.length) {
      keptRow.hidden = false;
      keptRow.textContent = '已按规则保留（你未要求改动）：' + kept.join('、');
    } else {
      keptRow.hidden = true;
      keptRow.textContent = '';
    }
  }

  async function getJson(url, opts) {
    const res = await fetch(url, opts);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(body.error || `http_${res.status}`);
      err.payload = body;
      err.status = res.status;
      throw err;
    }
    return body;
  }

  function applySpaceOption(level, label, detail, origin = label + '（手动）') {
    const before = state.level;
    state.baseJobId = null;
    state.sampleId = null;
    state.numeric = null;
    hideNumericHint();
    play(level, label, 'sample');
    saveCreativeState(level);
    renderDiff(before, level, origin);
    setStatus(`已应用${detail}。可直接试玩或继续用一句话修改。`, 'ok');
  }

  async function applyValidatedRepair(change, stillCurrent) {
    const base = state.level;
    if (state.busy || !stillCurrent() || base?.template !== 'space' ||
        !['gravity', 'thrust', 'fuel', 'wind', 'padWidth'].includes(change.key) ||
        base[change.key] !== change.before || change.before === change.after) return false;
    const expected = { ...base, [change.key]: change.after };
    setBusy(true);
    try {
      const { validated, level } = await validateSpaceSnapshot(expected, state.meta?.version);
      if (!stillCurrent() || state.level !== base) return false;
      if (!validated || !level || Object.entries(expected).some(([key, value]) => level[key] !== value)) {
        throw new Error('repair_validation_mismatch');
      }
      applySpaceOption(level, '确定性参数修正', '单参数修正', '确定性参数修正（用户确认，未调用模型）');
      return true;
    } finally {
      setBusy(false);
    }
  }

  function syncChallengeControls() {
    const inChallenge = Boolean(state.challenge);
    const load = el('repairChallenge');
    load.hidden = inChallenge;
    load.disabled = state.busy || state.level?.template !== 'space' || !state.meta?.spaceRepairChallenge;
    el('exitRepairChallenge').hidden = !inChallenge;
    el('exitRepairChallenge').disabled = state.busy;
    el('repairChallengeHint').hidden = !inChallenge;
  }

  el('repairChallenge').addEventListener('click', () => {
    if (state.busy || state.challenge || state.level?.template !== 'space') return;
    const challenge = state.meta.spaceRepairChallenge;
    if (!challenge) return;
    state.challenge = {
      level: state.level, baseJobId: state.baseJobId, sampleId: state.sampleId,
      source: state.source, prompt: promptField.value, seed: autoplay.getSeed(),
      diff: el('diffPanel').hidden ? null : state.diff, result: state.result,
    };
    autoplay.setSeed(challenge.seed);
    applySpaceOption(challenge.level, '验证挑战', challenge.level.title);
  });

  el('exitRepairChallenge').addEventListener('click', () => {
    if (state.busy || !state.challenge) return;
    const original = state.challenge;
    state.challenge = null;
    state.baseJobId = original.baseJobId;
    state.sampleId = original.sampleId;
    state.numeric = null;
    el('template').value = 'space';
    updateTemplateUi();
    autoplay.setSeed(original.seed);
    play(original.level, original.source.label, original.source.kind);
    state.result = original.result;
    if (original.diff) renderDiff(original.diff.before, original.diff.after, original.diff.origin, original.diff.adjustments);
    else el('diffPanel').hidden = true;
    setDraft(original.prompt);
    setStatus('已返回进入挑战前的关卡和草稿。', 'ok');
  });

  function initSpaceOptions(meta) {
    for (const [id, label] of Object.entries(meta.spaceVisuals)) {
      spaceVisual.add(new Option(label, id));
    }
    for (const { id, description, level } of meta.spacePresets) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'space-preset';
      button.dataset.preset = id;
      const name = document.createElement('strong');
      name.textContent = level.title;
      const detail = document.createElement('small');
      detail.textContent = description;
      button.append(name, detail);
      button.addEventListener('click', () => {
        if (state.busy || state.level?.template !== 'space') return;
        applySpaceOption(level, '场景预设', level.title);
      });
      spacePresets.appendChild(button);
    }
  }

  function updateSpaceOptions(level) {
    const isSpace = level.template === 'space';
    spaceOptions.hidden = !isSpace;
    startOverlay.classList.toggle('overlay--space-preview', isSpace);
    if (!isSpace) return;
    spaceVisual.value = level.visual;
    const presets = state.meta.spacePresets;
    for (const button of spacePresets.children) {
      const preset = presets.find(({ id }) => id === button.dataset.preset);
      const active = Object.entries(preset.level).every(([key, value]) => level[key] === value);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  spaceVisual.addEventListener('change', () => {
    const visual = spaceVisual.value;
    if (state.busy || state.level?.template !== 'space' ||
        !Object.hasOwn(state.meta.spaceVisuals, visual) || visual === state.level.visual) return;
    applySpaceOption({ ...state.level, visual }, '视觉主题', state.meta.spaceVisuals[visual]);
  });

  async function boot() {
    try {
      const meta = await getJson('/api/meta');
      state.meta = meta;
      initSpaceOptions(meta);

      const v = meta.version || 'rc1';
      setText('verBadge', v);
      setText('footVer', v);

      const badge = el('modeBadge');
      if (meta.degraded) {
        badge.textContent = '降级模式 · 未接模型';
        badge.className = 'badge badge--warn';
        el('banner').hidden = false;
      } else {
        badge.textContent = 'AI 已接入 · ' + (meta.model || '已配置模型');
        badge.className = 'badge badge--ok';
      }
      setText('kvMode', meta.providerLabel || (meta.mode === 'mock' ? '本地降级（未接模型）' : 'AI 服务'));
      setText('kvRate', meta.limits.ratePerMin + ' 次/分钟');
      setText('kvConc', meta.limits.maxConcurrentPerOwner + ' 个任务');
      setText('kvDaily', (meta.limits.dailyJobsPerOwner || 12) + ' 次');

      const wrap = el('samples');
      wrap.innerHTML = '';
      for (const s of meta.samples) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sample';
        const left = document.createElement('span');
        const t = document.createElement('b');
        t.textContent = s.title;
        const sm = document.createElement('small');
        sm.textContent = ' · ' + s.tag;
        left.append(t, sm);
        const arrow = document.createElement('span');
        arrow.className = 'sample__go';
        arrow.textContent = '载入';
        b.append(left, arrow);
        b.addEventListener('click', async () => {
          if (state.busy) return;
          await loadPreview('/api/samples/' + s.id, s.id);
        });
        wrap.appendChild(b);
      }

      const restored = await restoreCreativeState();
      if (!restored) await loadPreview('/api/base-level?template=space');
    } catch (e) {
      setStatus('初始化失败：' + e.message, 'err');
      setText('modeBadge', '离线');
    }
  }

  function updateTemplateUi() {
    const template = el('template').value;
    const space = template === 'space';
    el('sampleSection').hidden = space;
    const [description, ...examples] = WORKBENCH[template][state.task];
    setText('taskDescription', description);
    promptField.placeholder = '例如：' + examples[0];
    suggestions.replaceChildren(...examples.map((text) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'prompt-suggestion';
      button.textContent = text;
      button.disabled = state.busy;
      button.addEventListener('click', () => setDraft(text));
      return button;
    }));
  }

  async function loadPreview(url, sampleId = null) {
    setBusy(true);
    hideNumericHint();
    clearCreativeState();
    state.numeric = null;
    try {
      const { level } = await getJson(url);
      state.sampleId = sampleId;
      state.baseJobId = null;
      el('template').value = level.template === 'space' ? 'space' : 'lumen';
      updateTemplateUi();
      play(level, sampleId ? '预设样例（非 AI 生成）' : '基础关卡（非 AI 生成）', sampleId ? 'sample' : 'base');
      el('diffPanel').hidden = true;
      setStatus('输入一句改动描述，点「生成修改」');
    } catch (e) {
      if (state.level) {
        el('template').value = state.level.template === 'space' ? 'space' : 'lumen';
        updateTemplateUi();
      }
      setStatus('关卡加载失败：' + e.message, 'err');
    } finally {
      setBusy(false);
    }
  }

  el('template').addEventListener('change', () => {
    loadPreview('/api/base-level?template=' + el('template').value);
  });

  el('newCreationBtn').addEventListener('click', () => {
    if (state.busy) return;
    clearCreativeState();
    loadPreview('/api/base-level?template=' + el('template').value);
  });

  el('useNearestBtn').addEventListener('click', () => {
    if (state.busy) return;
    const p = el('useNearestBtn').dataset.prompt;
    if (!p) return;
    el('prompt').value = p;
    el('prompt').dispatchEvent(new Event('input'));
    hideNumericHint();
    setStatus('将按确认后的合法值重新计算；不会调用模型。', 'busy');
    goBtn.click();
  });

  el('feedbackBtn').addEventListener('click', () => {
    if (state.busy) return;
    setDraft(state.result ? `试玩结果：${state.result}\n希望调整：` : '');
    setStatus('补充你的试玩感受，生成修改将基于当前试玩版本');
  });

  el('taskChips').addEventListener('click', (e) => {
    if (state.busy) return;
    const b = e.target.closest('.chip');
    if (!b) return;
    for (const c of el('taskChips').querySelectorAll('.chip')) {
      c.classList.toggle('is-on', c === b);
      c.setAttribute('aria-pressed', String(c === b));
    }
    state.task = b.dataset.task;
    updateTemplateUi();
  });

  el('prompt').addEventListener('input', (e) => {
    el('promptCount').textContent = `${e.target.value.length} / 300`;
    hideNumericHint();
  });

  async function poll(jobId) {
    const started = Date.now();
    for (;;) {
      if (Date.now() - started > 70000) throw new Error('poll_timeout');
      const job = await getJson('/api/jobs/' + jobId);
      if (job.status === 'done') return job;
      if (job.status === 'failed') throw new Error(job.error || 'failed');
      const pct = job.progress || 0;
      if (job.status === 'queued') setStatus('排队中（前面还有任务）…', 'busy');
      else if (pct < 60) setStatus(`正在请求模型… ${pct}%`, 'busy');
      else setStatus(`模型已返回，正在校验关卡… ${pct}%`, 'busy');
      await new Promise((r) => setTimeout(r, 600));
    }
  }

  function setBusy(v) {
    state.busy = v;
    goBtn.disabled = v || !state.level;
    el('template').disabled = v;
    el('feedbackBtn').disabled = v;
    for (const button of el('samples').querySelectorAll('button')) button.disabled = v;
    for (const button of spacePresets.children) button.disabled = v;
    spaceVisual.disabled = v;
    goBtn.textContent = v ? '生成中…' : '生成修改';
    el('prompt').disabled = v;
    for (const c of el('taskChips').querySelectorAll('.chip')) c.disabled = v;
    for (const button of suggestions.children) button.disabled = v;
    autoplay.setBusy(v);
    syncChallengeControls();
  }

  goBtn.addEventListener('click', async () => {
    if (state.busy || !state.level) return;
    const prompt = el('prompt').value.trim();
    if (prompt.length < 4) { setStatus('请至少写 4 个字', 'err'); return; }

    const baseSnapshot = state.level;
    hideNumericHint();
    setBusy(true);
    setStatus('提交中…', 'busy');
    try {
      const created = await getJson('/api/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt, taskType: state.task, template: el('template').value,
          sampleId: state.sampleId, baseJobId: state.baseJobId,
          baseLevel: !state.baseJobId ? state.baseLevel : undefined,
        }),
      });
      const job = await poll(created.jobId);
      const deterministic = Boolean(job.deterministic || job.numeric?.onlyNumeric);
      const mixed = Boolean(job.numeric && !deterministic);
      const label = deterministic ? '确定性计算（未调用模型）' :
        state.meta?.degraded ? (mixed ? '本地降级 + 程序数值' : '本地降级（未接模型）') :
        mixed ? '真实模型 + 程序数值' : '真实模型生成';
      state.baseJobId = job.id;
      state.numeric = job.numeric || null;
      play(job.level, label, deterministic ? 'base' : 'ai');
      saveCreativeState(job.level);
      renderDiff(baseSnapshot, job.level, label, job.adjustments);
      const tok = !state.meta?.degraded && !deterministic && job.tokens ? ` · ${job.tokens} tokens` : '';
      if (deterministic) {
        setStatus(`完成 · 数值由程序确定性计算，未调用模型${job.numeric?.field ? '（' + job.numeric.field + ' → ' + job.numeric.finalValue + '）' : ''}`, 'ok');
      } else if (mixed) {
        setStatus(`完成 · ${label}${tok} · 可立即试玩并继续修正`, 'ok');
      } else {
        setStatus(`完成${tok} · 可立即试玩并继续修正`, 'ok');
      }
    } catch (e) {
      if (e.payload?.numeric) {
        showNumericHint(e.payload.message || e.payload.error, e.payload.numeric.nearest, e.payload.suggestedPrompt);
        setStatus(e.payload.error === 'numeric_ambiguous' ? '数值表达有歧义，请按提示改写' :
          e.payload.error === 'unsupported_field' ? '该字段不在航天模板白名单中' : '数值目标越界，请确认下方替代值', 'err');
        return;
      }
      const map = {
        rate_limited: '请求太快了，请等一分钟再试',
        global_token_budget: '今日全站额度已用完，请明天再来',
        global_request_limit: '今日请求次数已达上限',
        owner_daily_quota: '你今天的使用次数已用完',
        owner_concurrency: '你已有任务在跑，请等它完成',
        queue_full: '当前排队已满，请稍后再试',
        job_timeout: '生成超时，请重试',
        model_truncated: '模型输出被截断，请把描述写短一点再试',
        model_bad_json: '模型返回格式异常，请重试',
        base_unavailable: '当前试玩版本已过期，请重新载入模板或样例',
        bad_prompt: '描述不合法（4-300 字，不要尖括号）',
        payload_too_large: '内容过长',
        poll_timeout: '等待超时，请刷新页面查看结果',
        ledger_unavailable: '服务正在维护（记账不可用），请稍后再试',
      };
      const invalidSpace = e.message.startsWith('invalid_space_patch');
      setStatus(invalidSpace ? '模型返回了超出范围的航天参数，请调整描述后重试' :
        map[e.message] || '失败：' + e.message, 'err');
    } finally {
      setBusy(false);
    }
  });

  el('startBtn').addEventListener('click', () => {
    preview.start();
    startOverlay.hidden = true;
  });

  el('restartBtn').addEventListener('click', () => {
    overlay.hidden = true;
    startOverlay.hidden = false;
    preview.restart();
  });
  el('overlayBtn').addEventListener('click', () => {
    overlay.hidden = true;
    startOverlay.hidden = false;
    preview.restart();
  });

  // ── 触控与沉浸模式 ────────────────────────────────────────

  // 视口判定用 JS 而不是纯媒体查询：在魔搭 iframe 里，高度由父页面决定，
  // 媒体查询常常对不上；这里按"矮或宽"直接标记，布局更可靠。
  function detectViewport() {
    const h = window.innerHeight || 0;
    const w = window.innerWidth || 0;
    const compact = h > 0 && (h < 500 || (w > h * 1.15 && h < 640));
    document.documentElement.dataset.vp = compact ? 'compact' : 'wide';
  }
  detectViewport();
  window.addEventListener('resize', detectViewport);
  window.addEventListener('orientationchange', () => setTimeout(detectViewport, 120));

  function setImmersive(on) {
    document.body.classList.toggle('is-immersive', on);
    el('exitImmersive').hidden = !on;
    const ib = el('immersiveBtn');
    if (ib) ib.textContent = on ? '退出沉浸' : '沉浸试玩';
    if (on) {
      // 真全屏只是加分项：不支持或被拒都不影响，CSS 已能把 iframe 铺满
      try { document.documentElement.requestFullscreen?.().catch(() => {}); } catch (_) {}
    } else if (document.fullscreenElement) {
      try { document.exitFullscreen?.().catch(() => {}); } catch (_) {}
    }
    setTimeout(detectViewport, 60);
  }
  el('immersiveBtn')?.addEventListener('click', () => setImmersive(!document.body.classList.contains('is-immersive')));
  el('exitImmersive')?.addEventListener('click', () => setImmersive(false));
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && document.body.classList.contains('is-immersive')) {
      document.body.classList.remove('is-immersive');
      el('exitImmersive').hidden = true;
      if (el('immersiveBtn')) el('immersiveBtn').textContent = '沉浸试玩';
    }
  });

  updateTemplateUi();
  boot();
})();
