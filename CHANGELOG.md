# Changelog

本项目的每个版本都对应一个**在真实环境里暴露出来的问题**，不是计划功能的堆叠。
记录方式：问题怎么被发现 → 根因 → 修法 → 怎么验证。

---

## [0.4.0-f01.2] — 2026-11-30（服务内标识 `f01.0.0-rc4`）

验收源 commit `4384a94`，Tree `3d56b75`。工程测试 252/252，用户真机验收 8/8。
其后只追加一次发布文档与哈希清单修正（README / VERIFY / RELEASE / CHANGELOG / `.env.example` / `SHA256SUMS`），
运行代码（`app/**`、`Dockerfile`、`package.json`）零改动，不另造 RC5。

### 新增：明确数值指令的确定性计算

**发现**：真机上“降低重力 80 个百分点”得到的仍是模型在合法范围 `[28, 65]` 内自选的数值；
系统没有任何百分比运算，越界时只提示“模型返回了超出范围的航天参数”，无法解释原因。

**修法**：新增 `app/lib/numeric-intent.js`，在服务端基于真实当前参数计算。

- `重力增加80%` / `重力降低80%`：按百分比计算，合法小数原样保留；
- `重力增加5` / `重力减少5`：绝对数值增减；`重力设置为45`：直接设值；
- 纯数值请求不调用模型，`tokens=0`；混合请求的数值字段由程序覆盖，主题等语义交给真实模型；
- “百分点”对非百分比参数返回 `numeric_ambiguous`，不猜；
- 越界返回 422，附带数学目标、合法范围、最接近允许值，不写入边界值、不创建任务、不消耗预算。

**验证**：38 +80% → 目标 68.4，422，最近 65；65 −80% → 目标 13，422，最近 28；28 +80% → 50.4。
`tests/numeric-intent.mjs` 17 条。

### 新增：同一浏览器刷新恢复

成功生成后，浏览器 localStorage 保存最近一次**经服务端校验**的航天参数；
刷新时经 `POST /api/restore-level` 做完整 schema / 白名单 / 范围 / 枚举校验后，作为 `baseLevel` 继续修改。
不保存 prompt、jobId、token 或任何凭据。“新建创作（默认参数）”清空恢复状态。

**限制**：仅同一浏览器、同一 origin；没有跨设备、账号或共享项目。

### 变更：产品名称与真实供应商标签

主标题改为 **Vplay Studio**，口号 `Create anywhere. Play everywhere.`；
模式行由协议名 `openai` 改为真实供应商 **ModelScope API-Inference**，模型 `Qwen/Qwen3.8-Flash-Next`；
降级提示改为“降级模式：未连接 AI 模型，本地程序生成，不代表真实 AI 结果”。

### 修复：任务结束瞬间的 owner 并发误报

### 测试

`tests/numeric-intent.mjs`（17）、`tests/ds01.mjs`（20）新增；`PROVIDER` 增至 24；总计 **252 断言 / 0 失败**。

---

## f01.0.0-rc3 — 2026-11-30

commit `714ce94`：出生点在安全范围内随机（`mulberry32` 可复现种子）、竖屏沉浸留白优化、只读遥测。

## f01.0.0-rc2 — 2026-11-29

commits `093bdec`、`8375254`：真机窄屏适配（`viewport-mode.js`、窄屏样式、旋转重算）；
宿主把 `screen.width` 报成 800 时兜底为 430。

## f01.0.0-rc1 — 2026-11-29

commit `0c8c2df`：新增参数驱动的航天着陆模板。
模型由 DashScope（阿里百炼）切换到 **ModelScope API-Inference**，`Qwen/Qwen3.8-Flash-Next`；DashScope 自此停用。

---

## [0.3.3-rc4] — 2026-11-27

服务内标识 `d03.0.0-rc4`。

### 修复：竖屏下触控键压住游戏主体（CLOUD-M03）

**发现**：真机验收 18/20 通过，用户反馈"竖屏时左右方向键和跳跃键盖住了角色跑动的路径"。

**根因（两层叠加）**：
1. 视口判定写的是 `h < 500 || (w > h*1.15 && h < 640)`。竖屏 390×844 两个条件都不满足，
   被判成 "wide"，于是走了**桌面布局**；
2. 桌面布局里 `#touchpad` 是 `.canvasWrap` 的**子元素**且 `position: absolute`。
   它平时 `display:none`，但 `@media (max-width:780px)` 把它打开了 —— 于是它就地浮在画布内部，
   `bottom:12px` 正好压在底边上。实测重叠 **56px，占画面高度 30%**。

横屏没这个问题：它进了 compact 分支，触控键变成 `position: fixed` 贴到视口底部，
画布又有内边距让位，再叠加 `object-fit: contain` 的左右黑边，看起来完全不挡。

**修法**（只改结构，不动物理、不动判定逻辑）：
- 新增一层 `.canvasBox` 包住 `<canvas>` 和两个遮罩，遮罩的定位基准从 `.canvasWrap` 变成 `.canvasBox`，
  **从结构上不可能再覆盖触控区**；
- 窄屏竖屏（`max-width:780px` + `portrait`）下 `.canvasWrap` 改为 flex column，
  `.touchpad` 由 `absolute` 改 `static`，独占画布下方一行；
- 横屏、桌面行为完全不变。

**验证**：真实 Chrome 读取矩形，`overlapCanvasPad = 0px`（修复前 56px）；
开始/结束遮罩对触控区重叠均为 0；横屏/桌面/沉浸三套布局逐一回归。

### 修复：桌面沉浸模式多出触控键（D12 §H1）

`body.is-immersive .touchpad{display:flex}` 无条件覆盖了 `.touchpad{display:none}`，
而桌面 `(hover:none)` / `(pointer:coarse)` / `(max-width:780px)` 三条全为 false。
用 `@media (hover:hover) and (pointer:fine)` 排除精确指针设备。

### 修复：竖屏标题区被挤压、按钮拆字

390 宽下 `.stage__head` 是一行 flex，标题和两个按钮抢空间，导致「沉浸试玩」被拆成「沉浸试/玩」、
「Lumen Run」换行。窄屏竖屏下改为标题独占一行、按钮不换行。

### 测试

- 新增 11 条布局契约静态断言（防止结构被改回去）；
- 总计 **206 断言 / 0 失败**；
- 新增 30 项几何断言（真实 Chrome 渲染后读 `getBoundingClientRect()`）。

---

## [0.3.2-rc3] — 2026-11-27

服务内标识 `d03.0.0-rc3`。

### 新增：沉浸试玩模式

一键隐藏所有创作面板，画面铺满整个 iframe；HUD 与触控键用 `env(safe-area-inset-*)` 避开刘海与 home 条。
`requestFullscreen` 只是可选增强，被拒绝也照常铺满。

### 修复：长按方向键弹系统菜单 / 选中文字

移动浏览器默认行为，需要主动接管：`touch-action:none` + `user-select:none` +
`-webkit-touch-callout:none` + 吃掉 `contextmenu/selectstart/dragstart`。
**只对按键与画布生效**，输入框和正文保持可选可粘贴。

### 修复：按住不放切后台，按键状态卡住

手指按住时锁屏/切后台，回来角色自己往右跑。
新增六个释放点：`pointercancel / lostpointercapture / blur / pagehide / visibilitychange / orientationchange`。

### 修复：`TRUST_PROXY` 解析大小写敏感

`process.env.TRUST_PROXY === 'true'` 会把 `"TRUE"` 判成 false。改为 trim + lowercase，
接受 `1/true/yes/on`。`/api/runtime` 同时报告"是否设置"与"是否生效"两个字段。

### 新增：字段点名锁定

"不要改重力"、"保持金币不变" 这类说法现在会被识别为锁定，数组与标量都生效。
按**小句**判定（逗号/句号断句），避免 "不要改重力，只把天空改深" 误锁天空。

---

## [0.3.1-rc2] — 2026-11-27

服务内标识 `d03.0.0-rc2`。

### 修复：模型偷偷改没提到的字段（金币 10→12）

**发现**：线上真实调用 `加两段窄平台，并把天空改成深空紫`，返回的 `platforms 6→8` 正确、
`hazards` 保留正确，但 `coins` 从 10 变成了 12 —— 用户从没提过金币。

**根因**：第一版的字段保护只拦"变少"（`proposedLen >= baseLen` 直接放行），拦不住"变多"。

**修法**：数组字段改成**严格版**——提示词没提到这个字段，就整段保留（增、删、改都拦）。
允许修改的条件只剩三种：明确提到该字段 / 明确要求重做关卡 / 明确要删该字段。
每次强制保留都写进 `adjustments` 返回，前端显示「已按规则保留（你未要求改动）：金币、陷阱」。

**验证**：同一提示词，真实模型复测 `coins` 保持 10，`adjustments = ["kept:coins","kept:hazards"]`。

### 修复：台账落盘失败被静默吞掉

`persist()` 里是 `catch { /* 忽略 */ }`。磁盘满或只读时，预算记账会静默停止，
重启后额度归零 —— 等于白送。改为 **fail-closed**：落盘失败或状态文件读不出，
直接拒收新任务（`429 ledger_unavailable`），`/api/runtime` 报 `budget.ledgerOk=false`。

### 修复：预扣没算重试时的修复提示开销

补 ~200 tokens 余量。

---

## [0.3.0-rc1] — 2026-11-27

服务内标识 `d03.0.0-rc1`。

### 新增：硬预算预扣 + 结算退差

原实现是"结束才记账"，并发任务在账上还是 0 时会一起通过检查、一起超支。
改为受理时按最坏情况预扣（`2 × 输入估算 + 首次输出上限 + 重试上限`），
结束按实际退差；崩溃/超时/无 usage/跨日不退。新增独立于 token 的日任务数硬上限。

### 新增：待开始状态

原来一进页面计时器就在跑，截图里直接显示"时间到"。
改为 `phase: ready → running → ended`，点「开始游戏」才计时。

### 新增：移动端触控键 + 差异表

之前手机上根本没有触控键（没法玩）。
新增 `◀ ▶ 跳` 三个键（`pointer` 事件 + pointer capture）；
生成完成后显示「AI 这次改了什么」参数对比表 + 「已按规则保留」提示。

### 修复：样例关卡按钮对比度偏低

标题 13.75:1、副标题 8.66:1。

---

## 更早的 D01–D02 基线

首版实现了：零依赖 Node 网关、Docker 非 root 镜像、`/api/health`、任务队列、
mock/真实模型双通道、匿名身份隔离、产物容量上限。

D01 阶段还修过三个问题：`JOB_TIMEOUT_MS` 下限被 clamp 到 2000ms 导致超时逻辑形同虚设、
静态扫描把注释当违规、`/play/<id>` 不认 jobId 导致分享链接播不到对应关卡。

### 来源说明（脱敏保留）

初版在线体验包于 2026-11-26 从当时的开发工作区打包，包内的 `SOURCE.txt` 记录了本机路径，
2026-11-30 起不再保留在公开树中（魔搭空间仓库历史提交 `4aa4ec2` 仍可查到）。要点：

- 产品角色：Vplay Cloud Lite —— 受控在线体验版（不是完整 Vplay Studio）；
- 约束：仅关卡级参数改写；无 shell、无文件系统、无私有网络访问；端口 7860；
- `ms_deploy.json` 不参与 git push 部署，硬件档位在创空间设置中指定（本账号免费档实测为 `platform/2v-cpu-8g-mem`）。
