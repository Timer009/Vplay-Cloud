# Release — Vplay Studio `f01.0.0-rc4`

| 项 | 值 |
|---|---|
| 正式产品名 | **Vplay Studio** |
| 口号 | `Create anywhere. Play everywhere.` |
| 在线版本 | `f01.0.0-rc4` |
| 包版本 | `0.4.0-f01.2` |
| RC4 验收源 commit | `4384a941bf88488f70b4ef6f615d8d9f84d04818`（Tree `3d56b753f9529e26dea2d0668cdc36f5d40e40a9`） |
| 公开仓库 | `https://github.com/Timer009/Vplay-Cloud`（`master`） |
| 发布目标空间 | `timer009/vplay-studio` |
| 正式入口 | `https://modelscope.cn/studios/timer009/vplay-studio` |
| 许可证 | Apache-2.0 |

本发布提交只修改文档与哈希清单（`README.md`、`VERIFY.md`、`RELEASE.md`、`CHANGELOG.md`、`.env.example`、`SHA256SUMS`）。
`app/**`、`Dockerfile`、`package.json` 与 RC4 验收源零差异；版本保持 `f01.0.0-rc4`，不另造 RC5。

线上实际运行版本与访问权限以平台为准，核对方式见 §3；本文不预先声明部署状态。

---

## 1. 运行环境

- Node.js 20+，零运行时依赖，不需要 `npm install`。
- Docker：`node:20-bookworm-slim`，非 root 运行，端口 `7860`，内置健康检查。
- 模型供应商：**ModelScope API-Inference**（OpenAI 兼容协议，`AI_PROVIDER=openai`）。
- 模型：`Qwen/Qwen3.8-Flash-Next`；密钥仅通过平台 Secrets 键 `AI_API_KEY` 注入，不写入仓库。

---

## 2. 源码与运行文件校验

[`SHA256SUMS`](SHA256SUMS) 覆盖仓库全部 47 个跟踪文件（清单自身除外），按**入库字节**计算。
在仓库根目录执行：

```bash
sha256sum -c SHA256SUMS        # 期望 47 行 OK，退出码 0
```

确认运行代码与 RC4 验收源一致（应无任何输出）：

```bash
git diff --stat 4384a941bf88488f70b4ef6f615d8d9f84d04818 HEAD -- app Dockerfile package.json
```

---

## 3. 线上版本核对

```bash
curl -s https://timer009-vplay-studio.ms.show/api/meta
# 期望 version=f01.0.0-rc4、mode=openai、degraded=false
#      providerLabel=ModelScope API-Inference、model=Qwen/Qwen3.8-Flash-Next
```

`degraded=true` 表示运行在本地降级模式，不是真实模型结果。

---

## 4. 复现

```bash
# 离线测试：252 条断言，不需要外网或模型 Key
npm test

# 本地 mock：页面明确显示降级模式，不冒充真实 AI
PORT=7860 node app/server.js

# 真实模型：ModelScope API-Inference
AI_PROVIDER=openai \
AI_BASE_URL=https://api-inference.modelscope.cn/v1 \
AI_MODEL=Qwen/Qwen3.8-Flash-Next \
AI_API_KEY=<your-modelscope-token> \
PORT=7860 node app/server.js
```

---

## 5. 本版本能力

- 一句话修改航天着陆与 Lumen Run 参数，生成差异表并立即试玩。
- 明确数值指令由服务端确定性计算；纯数值任务不调用模型、`tokens=0`。
- 百分比、直接设值与绝对增减有范围校验；越界返回数学目标、合法范围和最近合法值，不静默截断。
- “百分点”在非百分比参数上明确提示歧义，不猜测。
- 同一浏览器可保存并恢复最近一次经服务端校验的航天参数；刷新后可以继续修改。
- 匿名 cookie owner 隔离、参数白名单、限流、并发和全站预算保持启用。

---

## 6. 已知限制

1. 在线形态只修改关卡参数，不修改引擎代码；源码级 Agent 属于 Vplay Studio Full。
2. 刷新恢复仅限同一浏览器、同一 origin；**没有跨设备、跨浏览器、账号或共享项目同步**。
3. localStorage 可能因隐私模式或清理站点数据而丢失；不保存 prompt、jobId、token 或凭据。
4. 重新部署后旧 jobId 可能过期；公开产物只读，不含 prompt 与身份。
5. 真实模型为远程 API；不可用时任务明确失败，不以 Mock 冒充成功。
6. Vplay Studio Full：已验证的是可信局域网内的源码级创作与多端协同；完整公开安装包的安全门槛尚未通过；
   DGX Spark 只有部署方案，**未做实机验证**。

---

## 7. 回滚锚点

| 对象 | 锚点 |
|---|---|
| 魔搭空间原版本（d03 `0.3.3-rc4`） | `4aa4ec2ba3aca789f6ad14d6efd28fc6ae6a3835`；另保留分支 `archive/d03-rc4-20261130-final13` |
| GitHub 原 `master` | `2856c3b6da5b2a7de7225137da8b52ec71aa3803` |
| 候选空间 `timer009/vplay-f01-candidate`（rc3） | 部署 commit `0c2bde046ebe807fdaa14ed92bedf69f384ca663` |

回滚一律用保留历史的新提交（revert 或恢复锚点内容），不使用 force push；随后重新部署并复核 `/api/meta`。

---

## 8. 发布过程说明

- 2026-11-30 的首次发布尝试在魔搭空间仓库留下了两个文档提交 `28c7c08`、`a16b641`（经合并提交 `ded84f2` 进入历史）。
  其中 `28c7c08` 的 `SHA256SUMS` 为空文件，`a16b641` 重写文档时删除了历史记录。两者**已被本提交取代**，
  只存在于魔搭空间仓库历史中，不是发布基线。
- 空间仓库原有的 `SOURCE.txt`（含本机路径的来源说明）不再保留在公开树中；脱敏后的来源信息记入 `CHANGELOG.md`。

---

# 历史发布记录

以下为 2026-11-27 的原始记录，保留作历史，其中版本号、哈希与配置**均已过期**，不得作为当前状态使用。

说明：下文 §2 列出的 d03 哈希，就是 2026-11-30 审查中 `SHA256SUMS` 出现 16 项失败的来源——
清单停留在 d03，而文件在 rc1–rc4 期间合法变更；运行文件本身没有损坏。

## Vplay Cloud Lite `0.3.3-rc4`（服务内标识 `d03.0.0-rc4`）— 2026-11-27

| 项 | 值 |
|---|---|
| 产品版本 | `0.3.3-rc4` |
| 服务内标识 | `d03.0.0-rc4`（`GET /api/runtime` → `.version`） |
| Git tag | `v0.3.3-rc4` |
| 构建日期 | 2026-11-27 |
| 许可证 | Apache-2.0 |

### 1. 这个 tag 对应的线上实例

本 tag 的**运行代码**与魔搭私有空间的线上实例一致：

| 层 | 标识 |
|---|---|
| 本 tag（`v0.3.3-rc4`） | 见 `git rev-parse HEAD` |
| 线上部署镜像的 commit | `4aa4ec2`（魔搭空间仓库） |
| 线上服务版本 | `d03.0.0-rc4` |

**一致性怎么确认的**：13 个运行文件（`app/**`、`Dockerfile`）与本 tag **逐字节相同**；
`package.json` 只多了开源元数据（`repository`/`keywords`/`author`/`homepage`/`bugs`），
`name`/`version`/`type`/`engines`/`scripts` 全部相同，**不影响运行时行为**。

自检命令：

```bash
# 本地起服务后，版本必须一致
node app/server.js &
curl -s http://127.0.0.1:7860/api/meta | jq -r .version    # 期望 d03.0.0-rc4
```

### 2. 源码哈希

完整清单见 [`SHA256SUMS`](SHA256SUMS)（39 个文件）。关键几项：

```
dff6ab7ea4c31724f519b8df8ed20931301bda64e063cef4a5845a061788b829  app/server.js              # 入口/路由
7ac75b4a99928f0ca2355d44cbf31d4d3b40bc1ba4ffe2682ebc7a8548c7e76f  app/lib/level.js           # 字段保护
31b4fb41a2268cde2a22e9af75a6468184975a814c3c1b275135ea87ae411f46  app/lib/jobs.js            # 预算与队列
5dd4d10d9f1d916af470723d75042d022d0d5c775b5e5e40b1a898c2247c886f  app/public/styles.css      # 布局（RC4 修复点）
534c983f08b9ac43ef3b080f19506e1c48d23a1a04758d0959eaf5284ec19ee5  app/public/touch.js        # 触控
248586b47f45b929081a76ffc35dba417690cad5c5074ad43b135508a0ab61ef  Dockerfile                 # 镜像
94d311583c731f79c83ce9e26502078cc1129c8b4704ca3302dc557ff3446198  package.json               # 元数据
```

校验方式：

```bash
# Linux
sha256sum -c SHA256SUMS
# macOS
shasum -a 256 -c SHA256SUMS
# Windows (Git Bash)
sha256sum -c SHA256SUMS
```

### 3. 复现命令

#### 3.1 跑测试（不需要网络，不花钱）

```bash
npm test
```

期望：

```
SMOKE 43/43 ｜ SECURITY 61/61 ｜ ISOLATION 20/20 ｜ LEVEL-RULES 33/33
BUDGET 25/25 ｜ PROVIDER 16/16 ｜ GAME 9/9
合计 207 PASS / 0 FAIL
```

#### 3.2 跑起来（mock 模式，无需 key）

```bash
PORT=7860 node app/server.js
# http://127.0.0.1:7860/
```

页面会明确显示「降级模式 · 未接模型」——**不会冒充真实 AI**。

#### 3.3 跑起来（真实模型）— 历史记录，此配置已停用

> 以下为当时的实际配置（DashScope / `qwen4-max`），2026-11-29 起停用；当前配置见本文 §4。

```bash
AI_PROVIDER=openai \
AI_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1 \
AI_MODEL=qwen4-max \
AI_API_KEY=<your-key> \
PORT=7860 node app/server.js

curl -s http://127.0.0.1:7860/api/meta | jq '{mode,degraded}'   # openai / false
```

#### 3.4 构建镜像

```bash
docker build -t vplay-cloud:0.3.3-rc4 .
docker run --rm -p 7860:7860 -e AI_PROVIDER=mock vplay-cloud:0.3.3-rc4
```

#### 3.5 部署前预检（可选，需外网）

```bash
node tools/preflight.mjs
# 检查目标平台的免费档是否支持 Docker；有 MODELSCOPE_API_TOKEN 时会额外确认身份
```

### 4. 本版本包含什么

详见 [`CHANGELOG.md`](CHANGELOG.md)。摘要：

- 竖屏下触控区与画布**物理分离**（`.canvasBox` 结构），修复按键压住角色路径
- 桌面沉浸模式不再显示触控键
- 字段保护：提到才放行，没提整段保留，说"别动"就锁死
- 预算：受理时按最坏情况预扣，结束按实际退差；崩溃/超时/无 usage/跨日不退
- 台账 fail-closed；独立于 token 的日任务数硬上限

### 5. 已知限制（发布即声明）

1. 只能改关卡参数，不能生成新玩法、不能改引擎（设计选择）。
2. 预算预扣是**保守估算**，不是数学意义上的严格上限；有日预算与日任务数两道硬限兜底。
3. `TRUST_PROXY=0` 时无 IP 级兜底，删 cookie 可换身份，唯一兜底是全站日预算。
4. 重新部署后旧 `jobId` 失效（`/api/public/<id>` 404，试玩页提示「找不到该关卡」）。
5. 横屏下触控键与画布仍有约 34px 视觉重叠，落在 `object-fit:contain` 的空白区，不挡角色。
6. 未做长时间稳定性与压力测试。

### 6. 获取与反馈

- 源码：本 tag
- 问题反馈：仓库 Issues
- 在线体验：`https://timer009-vplay-studio.ms.show`（写入时该空间为私有，公开后可直接访问）
