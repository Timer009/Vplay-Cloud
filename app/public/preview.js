/* Shared game selection and controls for editor and public preview. */
(() => {
  const el = (id) => document.getElementById(id);
  let engine;
  const canvas = el('game');
  const text = (id, value) => {
    const node = el(id);
    if (node.textContent !== String(value)) node.textContent = value;
  };
  const { releaseAll: releaseTouch } = window.VplayTouch.attach(el('touchpad'), {
    setInput: (name, on) => engine?.setInput(name, on),
    jump: () => engine?.jump?.(),
  });

  window.VplayPreview = {
    mount(level, cb) {
      releaseTouch();
      engine?.stop();
      const space = level.template === 'space';
      engine = space ? window.VplaySpace : window.VplayGame;
      canvas.width = 960;
      canvas.height = 540;
      el('lumenHud').hidden = space;
      el('spaceHud').hidden = !space;
      const action = el('actionBtn');
      action.textContent = space ? '推力' : '跳';
      action.setAttribute('aria-label', space ? '主引擎推力' : '跳跃');
      action.dataset.dir = space ? 'thrust' : '';
      action.dataset.act = space ? '' : 'jump';
      text('keyboardHint', space ? '电脑：← → 旋转 · ↑ / 空格 推力' : '电脑：← → 移动 · 空格 跳跃');
      text('mobileHint', space ? '手机：长按 ◀ ▶ 旋转 · 长按 推力' : '手机：用下方 ◀ ▶ 跳');
      engine.mount(canvas, level, { ...cb, onHud: (data) => {
        for (const [key, value] of Object.entries(data)) text(key, value);
      } });
    },
    start() {
      if (!engine) return;
      canvas.focus({ preventScroll: true });
      engine.start();
    },
    restart() {
      releaseTouch();
      engine?.restart();
    },
  };
})();
