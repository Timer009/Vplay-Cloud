# Vplay Studio

**用一句自然语言改游戏关卡，AI 真的改了，而且立刻能玩。**

这是 Vplay Studio 的在线参数级体验版：输入一句中文描述，模型输出**关卡设计参数**（不是代码），
服务端做结构与语义校验后直接渲染成可玩的 2D 平台关卡。

| | |
|---|---|
| 版本 | `f01.0.0-rc4`（包版本 `0.4.0-f01.2`）；线上实际版本以 `/api/meta` 为准 |
| 许可证 | Apache-2.0（基于 [OpenGame](https://github.com/leigest519/OpenGame) 二次开发） |
| 依赖 | **零运行时依赖**，不需要 `npm install` |
| 运行环境 | Node.js 20+ / Linux / Docker |
| 在线体验 | `https://modelscope.cn/studios/timer009/vplay-studio`（发布状态与权限见 [RELEASE.md](RELEASE.md)） |

---

## 1. 这是什么

一个**受控的 AI 关卡编辑器**：

```
你写一句话  →  模型输出 JSON（只含关卡参数）  →  服务端校验 + 字段保护  →  可玩的关卡
```

能改的东西：平台布局、金币、陷阱、重力、移速、跳跃力、限时、命数、配色。

**改不动的东西**（这是设计，不是缺陷）：引擎代码、玩法类型、文件系统、shell。

---

## 2. 这不是什么（先划清边界）

| 容易误会成 | 实际是 |
|---|---|
| 一个能改任意游戏工程的 AI Agent | **只改关卡参数**。工程级修改属于 Vplay Studio Full，不在本仓库 |
| 一个通用代码生成器 | 模型**不写代码**。schema 里没有代码字段，多余输出按构造丢弃 |
| 一个能跑命令的开发环境 | **不执行 shell、不访问文件系统、不发起外部网络请求** |

> 说清楚这条很重要：**参数化生成 ≠ 任意工程开发**。把它宣传成后者，是经不起问的。

---

## 3. 60 秒跑起来（不需要任何 API Key）

```bash
git clone <this-repo> vplay-cloud && cd vplay-cloud
PORT=7860 node app/server.js
# 打开 http://127.0.0.1:7860/
```

默认 `AI_PROVIDER=mock`：内置一个**确定性的本地生成器**，不联网、不花钱，
用于跑通链路与看界面。**mock 模式会在页面上明确显示"降级模式 · 未接模型"，不会冒充真实 AI。**

---

## 4. 接真实模型

线上使用 **ModelScope API-Inference**（OpenAI 兼容协议），模型为 `Qwen/Qwen3.8-Flash-Next`。任何 OpenAI 兼容端点均可接入：

```bash
AI_PROVIDER=openai \
AI_BASE_URL=https://api-inference.modelscope.cn/v1 \
AI_MODEL=Qwen/Qwen3.8-Flash-Next \
AI_API_KEY=<your-modelscope-token> \
PORT=7860 node app/server.js
```

> 历史：2026-11-29 之前曾使用 DashScope（阿里百炼）兼容端点与 `qwen4-max`，已停用，不再作为可执行配置。

怎么确认真的接上了：

```bash
curl -s http://127.0.0.1:7860/api/meta   # 期望 mode=openai、degraded=false、providerLabel=ModelScope API-Inference
curl -sI http://127.0.0.1:7860/ | grep -i x-vplay-mode          # 期望 live
```

**密钥怎么放**：

- 本地：环境变量或 `.env`（`.env` 已在 `.gitignore` 里）
- 魔搭/云端：平台「密文变量」
- **任何情况下都不要写进 `Dockerfile`、`ms_deploy.json`、代码或提交历史**
- `/api/runtime` 只回"是否配置了"的布尔，**不回传任何取值**

---

## 5. Docker

```bash
docker build -t vplay-cloud .
docker run --rm -p 7860:7860 \
  -e AI_PROVIDER=openai \
  -e AI_BASE_URL=https://api-inference.modelscope.cn/v1 \
  -e AI_MODEL=Qwen/Qwen3.8-Flash-Next \
  -e AI_API_KEY=<your-key> \
  vplay-cloud
```

镜像特性：`node:20-bookworm-slim` 基础、**非 root 运行**、不执行 `npm install`、
内置 `HEALTHCHECK`、只 `COPY app/` 与 `package.json`（测试与文档不进镜像）。

---

## 6. 部署到魔搭创空间

关键约束（踩过的坑，直接给你）：

| 项 | 要求 |
|---|---|
| SDK 类型 | **Docker** |
| 端口 | **只能 7860**（平台占用其他端口） |
| 免费档 | `platform/2v-cpu-8g-mem`（**8 GB**，没有 16g 这个免费档） |
| 部署方式 | `git push` → 网页「重新部署」。**push 不会自动触发重建** |
| git 换行 | 必须加 `.gitattributes`（`* -text`），否则 Dockerfile 会被 CRLF 破坏 |

`ms_deploy.json` 只是"如何建一个等价空间"的示例，**平台的 git 部署流程不读它**。
详细步骤见 [`DEPLOY.md`](DEPLOY.md)。

---

## 7. 预算与配额（真实口径，不美化）

单次任务最多两次模型调用（首次 + 一次修复重试）。

| 机制 | 默认 | 作用 |
|---|---|---|
| `MAX_TOKENS_PER_JOB` | 1200 | 单次调用**输出**上限 |
| `DAILY_TOKEN_BUDGET` | 150000 | 全站日 token 预算，到顶即 429（参考：线上生产设为 **60000**） |
| `DAILY_REQUESTS` | 400 | 全站日**任务数**硬上限（参考：生产设为 **100**） |
| `DAILY_JOBS_PER_OWNER` | 12 | 单人日配额（参考：生产设为 **8**） |
| `MAX_CONCURRENT_JOBS` | 2 | 全局并发 |
| `RATE_PER_MIN` | 6 | 每人每分钟请求数 |

**机制说明（重要，别当成硬保证）**：

受理时按**最坏情况预扣**（`2 × 输入估算 + 首次输出上限 + 重试上限`），任务结束按实际退差。
崩溃、超时、上游不返回 `usage`、跨日——这四种情况**不退差**，按满额计。

所以：**这是"保守估算 + 硬熔断"，不是数学意义上的严格 token 上限。**
极端分词下可能瞬间小幅超出，兜底是全站日预算和日任务数两道硬限。

---

## 8. 安全边界

| 项 | 做法 |
|---|---|
| 模型能力 | 只输出 JSON，schema 里没有代码/路径/shell 字段；多余字段按构造丢弃 |
| 输入校验 | 长度上限、任务类型白名单、逐字段 clamp、`ensurePlayable()` 结构兜底 |
| 身份隔离 | 匿名 `vplay_uid` cookie；`/api/jobs/:id` 仅创建者可读，他人 404 |
| 公开产物 | `/api/public/:id` 只给"已完成"的关卡，**不含 prompt、不含身份** |
| 敏感路径 | `/.env`、`/.git/` 一律拒绝；仓库根文件不经 HTTP 暴露 |
| 响应头 | CSP（`script-src 'self'`）、`nosniff`、`no-referrer`；`frame-ancestors` **只放行魔搭域名** |
| 台账 | 落盘失败即 **fail-closed**（拒收新任务），不静默放行 |

**已知缺口**（诚实披露）：`TRUST_PROXY=0` 时无法识别真实客户端 IP，删除 cookie 可换身份；
此时唯一兜底是全站日预算。详见 [`SECURITY.md`](SECURITY.md)。

---

## 9. 与 Vplay Studio Full 的关系

**两个不同的产品，不互相替代。**

| | **在线参数级创作（本仓库）** | **Vplay Studio Full（另一套，不在本仓库）** |
|---|---|---|
| 输入 | 一句话（≤300 字符） | 自然语言 + 工程上下文 |
| 输出 | 关卡参数 JSON | 代码改动、文件、构建产物 |
| 执行 | 无 | shell、构建、浏览器自测 |
| 记忆/回退 | 无 | 项目记忆、版本回退 |
| 部署形态 | 公网容器（单端口、无状态） | 单机工作站（需可写工作区与长驻进程） |

Vplay Studio Full 已验证的是**可信局域网内**的源码级创作、Diff 审查、人工审批与多端协同；
**完整公开安装包的安全门槛尚未通过**，不在本仓库。
本地模型（vLLM）与 DGX Spark 目前只有部署方案，**未在 ARM64 / DGX Spark 实机验证**。
本仓库只代表 Vplay Studio 的在线参数级创作形态。

---

## 10. 测试

```bash
npm test
```

```
SMOKE 43 ｜ SECURITY 61 ｜ ISOLATION 20 ｜ LEVEL-RULES 33
BUDGET 25 ｜ PROVIDER 24 ｜ GAME 9 ｜ NUMERIC 17 ｜ DS01 20
合计 252 断言，0 失败
```

全部离线可跑（`PROVIDER` 套件用本地桩服务模拟上游），不产生任何模型费用。
逐套件说明与期望输出见 [`VERIFY.md`](VERIFY.md)。

---

## 11. 目录结构

```
app/
├── server.js              路由、安全头、限流、静态资源
├── lib/
│   ├── config.js          环境变量与默认值（含范围校验）
│   ├── level.js           关卡 schema 校验 + 字段保护（合并层）
│   ├── provider.js        模型调用（mock / OpenAI 兼容，含截断重试）
│   └── jobs.js            任务队列、预算预扣与结算、产物淘汰
└── public/                前端（原生 JS，无框架，无构建）
tests/                     252 条断言
DEPLOY.md                  魔搭部署手册（含踩坑清单）
SECURITY.md                安全边界与已知缺口
ATTRIBUTION.md             OpenGame 上游归属与修改声明
VERIFY.md                  复现说明
```

---

## 12. 许可证与归属

本项目以 **Apache-2.0** 发布。

基于 **[OpenGame](https://github.com/leigest519/OpenGame)（Apache-2.0）** 二次开发：
本仓库为**独立新增实现**，未修改上游任何源文件；上游的名称与商标未被使用，
也不暗示上游对本项目的背书。逐项合规对照见 [`ATTRIBUTION.md`](ATTRIBUTION.md)。
