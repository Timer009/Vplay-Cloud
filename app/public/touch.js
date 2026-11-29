/* Vplay Cloud — 触控按键（RC3）
   目标：长按不弹系统菜单、不选中文字；多指互不干扰；失焦/锁屏/旋转一律释放。
   只接管触控板自己，不影响页面滚动与输入框的复制粘贴。 */
(function () {
  'use strict';

  function attach(pad, api) {
    if (!pad || !api) return;
    const active = new Map();          // pointerId -> { btn, dir }

    const press = (btn, pointerId) => {
      const dir = btn.dataset.dir || '';
      const act = btn.dataset.act || '';
      if (dir) api.setInput(dir, true);
      if (act === 'jump') api.jump();
      btn.classList.add('is-down');
      active.set(pointerId, { btn, dir });
      try { btn.setPointerCapture(pointerId); } catch (_) { /* 某些浏览器不支持，忽略 */ }
    };

    const releaseOne = (pointerId) => {
      const rec = active.get(pointerId);
      if (!rec) return;
      active.delete(pointerId);
      if (![...active.values()].some(({ btn }) => btn === rec.btn)) {
        if (rec.dir) api.setInput(rec.dir, false);
        rec.btn.classList.remove('is-down');
      }
      try { rec.btn.releasePointerCapture(pointerId); } catch (_) { /* noop */ }
    };

    function releaseAll() {
      for (const id of [...active.keys()]) releaseOne(id);
      // 双保险：即便记录的 pointerId 丢了，也把方向键清零
      api.setInput('left', false);
      api.setInput('right', false);
      api.setInput('thrust', false);
      for (const b of pad.querySelectorAll('.tbtn')) b.classList.remove('is-down');
    }

    const btnFrom = (e) => e.target.closest?.('.tbtn') || null;

    pad.addEventListener('pointerdown', (e) => {
      const btn = btnFrom(e);
      if (!btn) return;
      e.preventDefault();                    // 阻断文本选择 / 长按菜单
      if (active.has(e.pointerId)) return;   // 同一指重复按下
      press(btn, e.pointerId);
    }, { passive: false });

    pad.addEventListener('pointerup', (e) => { e.preventDefault(); releaseOne(e.pointerId); }, { passive: false });
    pad.addEventListener('pointercancel', (e) => releaseOne(e.pointerId));
    pad.addEventListener('lostpointercapture', (e) => releaseOne(e.pointerId));
    pad.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') releaseOne(e.pointerId); });

    // iOS 的额外保险：长按 500ms 会触发 callout/选择，这里直接吃掉
    pad.addEventListener('touchstart', (e) => { e.preventDefault(); }, { passive: false });
    pad.addEventListener('touchend', (e) => { e.preventDefault(); }, { passive: false });
    pad.addEventListener('touchmove', (e) => { e.preventDefault(); }, { passive: false });
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
    pad.addEventListener('selectstart', (e) => e.preventDefault());
    pad.addEventListener('dragstart', (e) => e.preventDefault());

    // 失焦 / 切后台 / 锁屏 / 旋转 → 全部释放，避免"按键卡住一直往右跑"
    window.addEventListener('blur', releaseAll);
    window.addEventListener('pagehide', releaseAll);
    window.addEventListener('orientationchange', releaseAll);
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
    // 屏幕旋转后指针状态不可信，统一清一次
    window.addEventListener('resize', () => { setTimeout(releaseAll, 0); });

    return { releaseAll };
  }

  window.VplayTouch = { attach };
})();
