(() => {
  const WORKER_URL = '/autoplay-worker.js?v=fs07';
  const WALL_TIMEOUT_MS = 8000;
  const HELP = {
    PASS: '请再进行人工试玩验收。',
    NOT_PROVEN: '本次规则控制器未证明成功，可以继续人工试玩。',
    TIMEOUT: '模拟未完成，可以用同一种子重试。',
  };
  const ADVICE = {
    '触地速度超出安全阈值': '请适度放缓下降或减弱侧风，保留当前视觉主题。',
    '触地倾角超出安全阈值': '请减弱侧风，给姿态修正留出余量。',
    '触地位置超出着陆台': '请适度加宽着陆台或减弱侧风。',
    '已飞出任务区域': '请减弱侧风，调整飞船的操控容错。',
  };
  const round = (value, digits = 1) => Number(value.toFixed(digits));
  const PARAMETERS = { gravity: '重力', thrust: '推力', fuel: '燃料', padWidth: '着陆台宽度', wind: '侧风' };

  function renderPairs(list, entries) {
    list.replaceChildren(...entries.map(([name, value]) => {
      const pair = document.createElement('div');
      const key = document.createElement('dt');
      const description = document.createElement('dd');
      key.textContent = name;
      description.textContent = value;
      pair.append(key, description);
      return pair;
    }));
    list.hidden = false;
  }

  window.VplayAutoplay = {
    attach(onFeedback, onApply) {
      const el = id => document.getElementById(id);
      const runButton = el('verifyBtn');
      const cancelButton = el('verifyCancel');
      const feedbackButton = el('verifyFeedback');
      const seedField = el('verifySeed');
      const status = el('verifyStatus');
      const metrics = el('verifyMetrics');
      const findButton = el('findRepair');
      const applyButton = el('applyRepair');
      const repairDetails = el('repairDetails');
      const repairStatus = el('repairStatus');
      const repairMetrics = el('repairMetrics');
      let snapshot;
      let active;
      let result;
      let proposal;
      let busy = false;
      let stale = false;
      let applying = false;

      function matchesFailure() {
        return result?.status === 'NOT_PROVEN' && result.seed === seedField.valueAsNumber;
      }

      function syncControls() {
        const locked = Boolean(active || busy || applying);
        runButton.disabled = locked || !snapshot;
        seedField.disabled = locked || snapshot?.template !== 'space';
        cancelButton.hidden = !active;
        cancelButton.textContent = active?.type === 'repair' ? '取消搜索' : '取消';
        feedbackButton.disabled = busy;
        findButton.hidden = !matchesFailure();
        findButton.disabled = locked;
        applyButton.hidden = !proposal;
        applyButton.disabled = locked || !matchesFailure();
      }

      function show(message, indication = '') {
        status.textContent = message;
        status.dataset.status = indication;
      }

      function stop() {
        if (!active) return;
        clearTimeout(active.timer);
        active.worker.terminate();
        active = null;
        syncControls();
      }

      function clearResult() {
        result = null;
        metrics.hidden = true;
        metrics.replaceChildren();
        feedbackButton.hidden = true;
      }

      function clearRepair() {
        proposal = null;
        repairDetails.hidden = true;
        repairMetrics.hidden = true;
        repairMetrics.replaceChildren();
        repairStatus.textContent = '';
        delete repairStatus.dataset.status;
        applyButton.hidden = true;
      }

      function showRepair(message, status) {
        repairDetails.hidden = false;
        repairStatus.textContent = message;
        repairStatus.dataset.status = status;
      }

      function showResult(outcome) {
        clearResult();
        result = outcome;
        const { telemetry: t, status: indication } = outcome;
        show([indication, outcome.reason, HELP[indication]].filter(Boolean).join(' · '), indication);
        if (!t) return;
        const entries = [
          ['种子', outcome.seed], ['模拟帧数', outcome.frames],
          ['模拟时长', round(outcome.simulatedSeconds, 2) + ' 秒'], ['剩余燃料', round(t.fuel)],
          [indication === 'PASS' || outcome.reason.startsWith('触地') ? '触地速度（横 / 纵）' : '末帧速度（横 / 纵）',
            `${round(t.vx)} / ${round(t.vy)} px/s`],
          ['末帧倾角', round(t.angleDeg) + '°'],
          ['出生点', `${t.spawn.x} / ${t.spawn.y}`], ['末帧位置', `${round(t.x)} / ${round(t.y)}`],
        ];
        renderPairs(metrics, entries);
        feedbackButton.hidden = false;
      }

      function startWorker(type, seed, onFinish) {
        const finishWith = (outcome) => {
          onFinish(outcome);
          syncControls();
        };
        try {
          const worker = new Worker(WORKER_URL, { type: 'module' });
          const task = { worker, type };
          active = task;
          const finish = (outcome) => {
            if (active !== task) return;
            stop();
            finishWith(outcome);
          };
          task.timer = setTimeout(() => finish({ status: 'TIMEOUT', reason: 'Worker 超过墙钟时间上限，已终止。' }), WALL_TIMEOUT_MS);
          worker.onmessage = ({ data }) => finish(data?.build === window.VplaySpace.build ? data : {
            status: 'SKIPPED', reason: '验证引擎与试玩引擎版本不同，请刷新后重试。',
          });
          worker.onerror = (event) => {
            event.preventDefault();
            finish({ status: 'ERROR', reason: '无法启动或运行验证 Worker。' });
          };
          worker.postMessage({ type, level: snapshot, seed });
          syncControls();
        } catch {
          stop();
          finishWith({ status: 'ERROR', reason: '无法启动验证 Worker。' });
        }
      }

      function runVerification(seed) {
        clearResult();
        clearRepair();
        stale = false;
        show('规则控制器正在验证…同一时间仅运行一次。');
        startWorker('verify', seed, showResult);
      }

      runButton.addEventListener('click', () => {
        if (active || !snapshot || busy || applying) return;
        if (snapshot.template !== 'space' || typeof Worker !== 'function') {
          showResult({ status: 'SKIPPED', reason: '当前模板或浏览器不支持自动试玩，可进行人工试玩。' });
          syncControls();
          return;
        }
        if (!seedField.reportValidity()) return;
        const seed = seedField.valueAsNumber;
        if (!Number.isInteger(seed)) {
          show('请输入 1 到 2147483647 之间的整数种子。');
          return;
        }
        runVerification(seed);
      });

      findButton.addEventListener('click', () => {
        if (active || busy || applying || !matchesFailure()) return;
        clearRepair();
        const base = snapshot;
        const failure = result;
        const seed = failure.seed;
        showRepair('正在用同一种子逐个复跑单参数候选…', 'RUNNING');
        startWorker('repair', seed, (outcome) => {
          if (snapshot !== base || result !== failure || !matchesFailure()) return;
          const count = Number.isInteger(outcome.attempted) ? `已测试 ${outcome.attempted} 个候选，共 ${outcome.frames} 帧。` : '';
          if (outcome.status !== 'FOUND' || outcome.verification.status !== 'PASS' || outcome.verification.seed !== seed) {
            showRepair([outcome.reason, count].filter(Boolean).join(' '), outcome.status);
            return;
          }
          proposal = { base, failure, seed, change: outcome.change };
          const { change, verification } = outcome;
          const t = verification.telemetry;
          showRepair('候选复跑 PASS，可由你采用后再验证。 ' + count, 'FOUND');
          renderPairs(repairMetrics, [
            [PARAMETERS[change.key], `${change.before} → ${change.after}`],
            ['种子', seed], ['通过帧数', verification.frames], ['剩余燃料', round(t.fuel)],
            ['触地速度（横 / 纵）', `${round(t.vx)} / ${round(t.vy)} px/s`],
            ['引擎结论', verification.reason],
          ]);
        });
      });

      applyButton.addEventListener('click', async () => {
        if (active || applying || busy || !proposal) return;
        const candidate = proposal;
        const stillCurrent = () => proposal === candidate && snapshot === candidate.base &&
          result === candidate.failure && matchesFailure();
        if (!stillCurrent()) {
          clearRepair();
          showRepair('修正建议已过期，请重新验证。', 'STALE');
          syncControls();
          return;
        }
        applying = true;
        syncControls();
        try {
          const applied = await onApply(candidate.change, stillCurrent);
          if (applied) {
            runVerification(candidate.seed);
            showRepair('已采用经服务端校验的修正，使用原种子复验。', 'APPLIED');
          }
        } catch {
          if (stillCurrent()) showRepair('服务端未能校验修正，当前关卡未改变。请重试。', 'ERROR');
        } finally {
          applying = false;
          syncControls();
        }
      });

      function seedChanged() {
        if (active || result || proposal) {
          stale = true;
          stop();
          clearResult();
          clearRepair();
          show('种子已更新，上次验证和建议已失效，请重新验证。');
        }
        syncControls();
      }

      function cancel() {
        const wasRepair = active?.type === 'repair';
        stop();
        if (wasRepair) showRepair('已取消本次搜索。可重新寻找修正。', 'CANCELED');
        else showResult({ status: 'SKIPPED', reason: '已取消本次验证。' });
        syncControls();
      }

      cancelButton.addEventListener('click', cancel);
      seedField.addEventListener('input', seedChanged);
      window.addEventListener('pagehide', () => { if (active) cancel(); });
      feedbackButton.addEventListener('click', () => {
        if (!result?.telemetry || busy) return;
        const { telemetry: t } = result;
        const request = ADVICE[result.reason] || (result.status === 'PASS'
          ? '请保留当前着陆参数，我会继续人工试玩。希望调整：'
          : '请结合这次模拟表现，适度改善着陆容错并保留当前视觉主题。');
        onFeedback(`自动试玩 ${result.status}（种子 ${result.seed}，${result.frames} 帧）：${result.reason}\n`
          + `遥测：剩余燃料（${round(t.fuel)}），横纵速度（${round(t.vx)} / ${round(t.vy)} px/s），倾角（${round(t.angleDeg)}°）。\n${request}`);
      });

      return {
        update(level) {
          const next = level.template === 'space' ? { ...level } : { template: 'lumen' };
          const changed = !snapshot || Object.keys(next).length !== Object.keys(snapshot).length ||
            Object.entries(next).some(([key, value]) => snapshot[key] !== value);
          if (changed) {
            snapshot = next;
            stale = stale || Boolean(active || result);
            stop();
            clearResult();
            clearRepair();
            if (next.template !== 'space') show('SKIPPED · 平台跳跃模板请人工试玩。', 'SKIPPED');
            else if (stale) show('关卡已更新，上次验证已失效，请重新验证。');
            else show('规则控制器使用当前关卡参数，不消耗 AI 额度。');
          }
          syncControls();
        },
        getSeed() { return seedField.value; },
        setSeed(value) {
          seedField.value = value;
          seedChanged();
        },
        setBusy(value) {
          busy = value;
          syncControls();
        },
      };
    },
  };
})();
