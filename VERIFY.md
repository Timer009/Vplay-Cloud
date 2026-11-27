# Vplay Cloud Lite · 可复现说明（RC4 冻结版）

本目录是 **RC4 的完整源码交付副本**，与线上运行版本 `d03.0.0-rc4` 的 **运行代码逐字节一致**。
线上部署镜像为 `timer009/vplay-studio@4aa4ec2`；本目录额外包含完整测试（发布镜像里只带了契约示例）。

---

## 1. 环境要求

| 项 | 要求 |
|---|---|
| Node.js | **20 LTS 或更高**（线上为 `v20.20.2`） |
| 依赖 | **零依赖**，不需要 `npm install` |
| 操作系统 | Windows / Linux / macOS 均可（代码不含平台专用分支） |

---

## 2. 跑完整测试（206 条断言）

```bash
cd vplay-cloud-source-rc4
npm test
```

**期望输出（逐行核对）**

```
SMOKE: 43/43 passed
SECURITY: 60/60 passed
ISOLATION: 20/20 passed
LEVEL-RULES: 33/33 passed
BUDGET: 25/25 passed
PROVIDER: 16/16 passed
GAME: 9/9 passed
```

合计 **206 PASS / 0 FAIL**，退出码 0。

> 测试会自己起临时服务器（端口 7861–7881 区间）、写临时目录、并在结束时清理。
> 不需要外网，不会产生任何模型费用（`PROVIDER` 套件用本地桩服务模拟上游）。

单独跑某一套：

```bash
node tests/smoke.mjs        # 29 项基础链路
node tests/security.mjs     # 60 项安全与布局契约
node tests/isolation.mjs    # 20 项跨用户隔离与限额
node tests/level-rules.mjs  # 33 项字段保护
node tests/budget.mjs       # 25 项预算预扣与结算
node tests/provider.mjs     # 16 项模型协议（含 JSON 截断重试）
node tests/game-loop.mjs    #  9 项游戏循环（node:vm 跑帧，不需要浏览器）
```

---

## 3. 本地起服务

```bash
# 最简：mock 模式（不需要任何 key）
PORT=7860 node app/server.js

# 打开 http://127.0.0.1:7860/
```

```bash
# 接真实模型（OpenAI 兼容端点）
AI_PROVIDER=openai \
AI_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1 \
AI_MODEL=qwen4-max \
AI_API_KEY=<your-key> \
PORT=7860 node app/server.js
```

**验证是真实模型还是 mock**

```bash
curl -s http://127.0.0.1:7860/api/meta | grep degraded   # false = 真实模型
curl -sI http://127.0.0.1:7860/ | grep -i x-vplay-mode   # live = 真实模型
```

---

## 4. 关键接口

| 端点 | 说明 |
|---|---|
| `GET /api/health` | 存活探针 |
| `GET /service/status` | 平台探针（部署在魔搭时需要） |
| `GET /api/meta` | 模式、限额、版本 |
| `GET /api/runtime` | 架构/内存/环境变量存在性/预算台账（只回布尔，不回密钥） |
| `POST /api/create` | 提交一句描述，返回 `jobId` |
| `GET /api/jobs/:id` | **仅创建者**可读（匿名 cookie 隔离） |
| `GET /api/public/:id` | 任何人可读，仅"已完成"，**不含 prompt** |
| `GET /play/:id` | 独立试玩页 |

---

## 5. 这个版本能做什么、不能做什么

**能**：用一句自然语言改关卡（平台/金币/陷阱/物理参数/配色/规则），模型只输出参数 JSON，
改完立刻可玩；没点名的字段不会被改；有预算与并发硬上限。

**不能**（设计选择，不是缺陷）：改引擎代码、新增玩法类型、访问文件系统、执行 shell、跨设备中继。

> 完整版 **Vplay Studio**（能改工程、能自测）是另一套东西，不在本目录内。

---

## 6. 已知与环境相关的差异

| 项 | 说明 |
|---|---|
| 平台端口 | 魔搭 Docker 空间**只允许 7860**；`ms_deploy.json` 已固定 |
| `ms_deploy.json` | 仅作"如何建等价空间"的示例，**平台部署流程不读它**；真实部署走 git push + 空间设置 |
| 免费档 | 本账号实测为 `platform/2v-cpu-8g-mem`（**不是 16g**） |
| 私有空间 | `ms.show` 匿名访问返回 403；手机端需要登录态，公开后才可匿名直达 |
| 旧任务链接 | 重新部署后 `/api/public/<id>` 会 404，页面提示「找不到该关卡（可能已过期）」 |

---

## 7. 目录结构

```
.
├── app/
│   ├── server.js              HTTP 入口（路由、安全头、限流）
│   ├── lib/
│   │   ├── config.js          环境变量与默认值（含范围校验）
│   │   ├── level.js           关卡 schema 校验 + 字段保护（合并层）
│   │   ├── provider.js        模型调用（mock / OpenAI 兼容，含截断重试）
│   │   └── jobs.js            任务队列、预算预扣与结算、产物淘汰
│   └── public/                前端（无框架，原生 JS）
├── tests/                     206 条断言（7 个套件 + 1 个工具模块）
├── Dockerfile                 非 root、零 npm install、HEALTHCHECK
├── ms_deploy.json             空间配置示例（平台不读）
├── DEPLOY.md                  部署手册
├── SECURITY.md                安全边界与已知缺口
├── ATTRIBUTION.md             OpenGame 上游归属
└── LICENSE                    Apache-2.0
```

---

## 8. 许可证

Apache-2.0。基于 [OpenGame](https://github.com/leigest519/OpenGame)（Apache-2.0）二次开发，
保留其许可证与归属说明，详见 `ATTRIBUTION.md`。
