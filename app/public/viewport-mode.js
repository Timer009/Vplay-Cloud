/* D-FINAL-06：真机窄屏判定 + 旋转自适应（必须在 CSS 之前同步执行，避免首屏按 1280 宽闪一下）。
 *
 * 背景：魔搭 H5 外壳把应用放进固定 1280px 宽的 iframe，真机在 iframe 内拿到的 innerWidth 恒为 1280，
 *      纯宽度媒体查询会把手机误判成桌面，导致横向裁切。
 * 做法：用「粗指针/无 hover + screen.width」识别真机窄屏，给 <html> 加 vp-narrow 并写入 --vp-narrow-w，
 *      由 styles.css 把页面收进设备宽度列。不访问、也不试图修改跨域父级 iframe。
 * 旋转：真机横竖屏切换时 screen.width 会变（390 <-> 844），因此监听 orientationchange / resize 重算。
 * 说明：本文件必须外链（应用 CSP 为 script-src 'self'，内联脚本会被拒绝）。
 * QA 开关：?vp=narrow / ?vp=wide 可强制切换，用于本地验证。
 */
(function () {
  var de = document.documentElement;
  if (!de) return;

  function forced() {
    try { return new URLSearchParams(location.search).get('vp'); } catch (e) { return null; }
  }

  function apply() {
    try {
      var vp = forced();
      var coarse = false;
      if (window.matchMedia) {
        coarse = window.matchMedia('(pointer: coarse)').matches
          || window.matchMedia('(hover: none)').matches;
      }
      var sw = (window.screen && window.screen.width) || 0;
      // 800 是 Chrome 在无法获知真实屏宽时的默认值（嵌套 iframe 常见），按未知处理
      var unknownScreen = (sw === 0 || sw === 800);
      var narrow = vp === 'narrow' || (vp !== 'wide' && coarse && (unknownScreen || sw < 1280));
      if (narrow) {
        var w = (!unknownScreen && sw > 0 && sw < 1280) ? sw : (unknownScreen ? 430 : 390);
        de.style.setProperty('--vp-narrow-w', w + 'px');
        de.classList.add('vp-narrow');
      } else {
        de.classList.remove('vp-narrow');
        de.style.removeProperty('--vp-narrow-w');
      }
    } catch (err) {
      /* 判定失败时保持现状（桌面布局），不阻塞渲染 */
    }
  }

  apply();

  try {
    window.addEventListener('orientationchange', function () { setTimeout(apply, 60); });
    window.addEventListener('resize', function () { setTimeout(apply, 60); });
    if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) {
      window.screen.orientation.addEventListener('change', function () { setTimeout(apply, 60); });
    }
  } catch (e) { /* 老浏览器忽略 */ }
})();
