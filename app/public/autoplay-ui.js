(() => {
  const WORKER_URL = '/autoplay-worker.js?v=fs06';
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

  window.VplayAutoplay = {
    attach(onFeedback) {
      const el = id => document.getElementById(id);
      const runButton = el('verifyBtn');
      const cancelButton = el('verifyCancel');
      const feedbackButton = el('verifyFeedback');
      const seedField = el('verifySeed');
      const status = el('verifyStatus');
      const metrics = el('verifyMetrics');
      let snapshot;
      let active;
      let result;
      let busy = false;
      let stale = false;

      function syncControls() {
        runButton.disabled = !!active || !snapshot || busy;
        seedField.disabled = !!active || snapshot?.template !== 'space';
        cancelButton.hidden = !active;
        feedbackButton.disabled = busy;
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
        for (const [name, value] of entries) {
          const pair = document.createElement('div');
          const key = document.createElement('dt');
          const description = document.createElement('dd');
          key.textContent = name;
          description.textContent = value;
          pair.append(key, description);
          metrics.append(pair);
        }
        metrics.hidden = false;
        feedbackButton.hidden = false;
      }

      runButton.addEventListener('click', () => {
        if (active || !snapshot || busy) return;
        if (snapshot.template !== 'space' || typeof Worker !== 'function') {
          showResult({ status: 'SKIPPED', reason: '当前模板或浏览器不支持自动试玩，可进行人工试玩。' });
          return;
        }
        if (!seedField.reportValidity()) return;
        const seed = seedField.valueAsNumber;
        if (!Number.isInteger(seed)) {
          show('请输入 1 到 2147483647 之间的整数种子。');
          return;
        }
        clearResult();
        stale = false;
        show('规则控制器正在验证…同一时间仅运行一次。');
        try {
          const worker = new Worker(WORKER_URL, { type: 'module' });
          const task = { worker };
          active = task;
          const finish = (outcome) => {
            if (active !== task) return;
            stop();
            showResult(outcome);
          };
          task.timer = setTimeout(() => finish({ status: 'TIMEOUT', reason: 'Worker 超过墙钟时间上限，已终止。' }), WALL_TIMEOUT_MS);
          worker.onmessage = ({ data }) => finish(data.build === window.VplaySpace.build ? data : {
            status: 'SKIPPED', reason: '验证引擎与试玩引擎版本不同，请刷新后重试。',
          });
          worker.onerror = (event) => {
            event.preventDefault();
            finish({ status: 'ERROR', reason: '无法启动或运行验证 Worker。' });
          };
          worker.postMessage({ level: snapshot, seed });
          syncControls();
        } catch {
          stop();
          showResult({ status: 'ERROR', reason: '无法启动验证 Worker。' });
        }
      });

      function cancel() {
        stop();
        showResult({ status: 'SKIPPED', reason: '已取消本次验证。' });
      }

      cancelButton.addEventListener('click', cancel);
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
          snapshot = next;
          if (changed) {
            stale = stale || Boolean(active || result);
            stop();
            clearResult();
            if (next.template !== 'space') show('SKIPPED · 平台跳跃模板请人工试玩。', 'SKIPPED');
            else if (stale) show('关卡已更新，上次验证已失效，请重新验证。');
            else show('规则控制器使用当前关卡参数，不消耗 AI 额度。');
          }
          syncControls();
        },
        setBusy(value) {
          busy = value;
          syncControls();
        },
      };
    },
  };
})();
