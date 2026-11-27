/* /play/<jobId> 独立试玩页：从 URL 取 id，拉取服务端已校验的关卡 */
(function () {
  'use strict';
  const el = (id) => document.getElementById(id);
  const canvas = el('game');
  const statusEl = el('status');
  const overlay = el('overlay');
  const startOverlay = el('startOverlay');

  function hud(d) {
    if (d.lives !== undefined) el('lives').textContent = d.lives;
    if (d.time !== undefined) el('time').textContent = d.time;
    if (d.coins !== undefined) el('coins').textContent = d.coins;
  }

  function play(level) {
    document.body.classList.add('is-ready');
    el('levelTitle').textContent = level.title || 'Untitled';
    overlay.hidden = true;
    startOverlay.hidden = false;
    window.VplayGame.mount(canvas, level, {
      onHud: hud,
      onPhase: (p) => {
        if (p === 'ready') document.body.classList.add('is-ready');
        else { document.body.classList.remove('is-ready'); startOverlay.hidden = true; }
      },
      onWin: (t) => { el('overlayText').textContent = t || '通关！'; overlay.hidden = false; },
      onLose: (t) => { el('overlayText').textContent = t || '失败'; overlay.hidden = false; },
    });
  }

  fetch('/api/meta')
    .then((r) => r.json())
    .then((m) => { el('verBadge').textContent = m.version || 'rc'; })
    .catch(() => {});

  const m = location.pathname.match(/^\/play\/([a-z0-9-]{1,32})$/);
  if (!m) {
    statusEl.textContent = '无效地址';
  } else {
    fetch('/api/public/' + m[1])
      .then((r) => r.json().then((b) => ({ ok: r.ok, b })))
      .then(({ ok, b }) => {
        if (!ok || b.status !== 'done') {
          statusEl.textContent = ok ? `该关卡不可用（状态：${b.status}）` : '找不到该关卡（可能已过期）';
          return;
        }
        el('sourceTag').textContent = 'AI 生成';
        el('sourceTag').className = 'tag tag--ai';
        statusEl.textContent = '点「开始游戏」后计时开始';
        play(b.level);
      })
      .catch(() => { statusEl.textContent = '加载失败'; });
  }

  el('startBtn').addEventListener('click', () => {
    window.VplayGame.start();
    startOverlay.hidden = true;
  });
  el('restartBtn').addEventListener('click', () => {
    overlay.hidden = true;
    startOverlay.hidden = false;
    window.VplayGame.restart();
  });
  el('overlayBtn').addEventListener('click', () => {
    overlay.hidden = true;
    startOverlay.hidden = false;
    window.VplayGame.restart();
  });

  // ── 触控与沉浸模式 ────────────────────────────────────────
  window.VplayTouch.attach(el('touchpad'), {
    setInput: (n, on) => window.VplayGame.setInput(n, on),
    jump: () => window.VplayGame.jump(),
  });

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


})();
