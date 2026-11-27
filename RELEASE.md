# Release — Vplay Cloud Lite `0.3.3-rc4`

| 项 | 值 |
|---|---|
| 产品版本 | `0.3.3-rc4` |
| 服务内标识 | `d03.0.0-rc4`（`GET /api/runtime` → `.version`） |
| Git tag | `v0.3.3-rc4` |
| 构建日期 | 2026-11-27 |
| 许可证 | Apache-2.0 |

---

## 1. 这个 tag 对应的线上实例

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

---

## 2. 源码哈希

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

---

## 3. 复现命令

### 3.1 跑测试（不需要网络，不花钱）

```bash
npm test
```

期望：

```
SMOKE 43/43 ｜ SECURITY 61/61 ｜ ISOLATION 20/20 ｜ LEVEL-RULES 33/33
BUDGET 25/25 ｜ PROVIDER 16/16 ｜ GAME 9/9
合计 207 PASS / 0 FAIL
```

### 3.2 跑起来（mock 模式，无需 key）

```bash
PORT=7860 node app/server.js
# http://127.0.0.1:7860/
```

页面会明确显示「降级模式 · 未接模型」——**不会冒充真实 AI**。

### 3.3 跑起来（真实模型）

```bash
AI_PROVIDER=openai \
AI_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1 \
AI_MODEL=qwen4-max \
AI_API_KEY=<your-key> \
PORT=7860 node app/server.js

curl -s http://127.0.0.1:7860/api/meta | jq '{mode,degraded}'   # openai / false
```

### 3.4 构建镜像

```bash
docker build -t vplay-cloud:0.3.3-rc4 .
docker run --rm -p 7860:7860 -e AI_PROVIDER=mock vplay-cloud:0.3.3-rc4
```

### 3.5 部署前预检（可选，需外网）

```bash
node tools/preflight.mjs
# 检查目标平台的免费档是否支持 Docker；有 MODELSCOPE_API_TOKEN 时会额外确认身份
```

---

## 4. 本版本包含什么

详见 [`CHANGELOG.md`](CHANGELOG.md)。摘要：

- 竖屏下触控区与画布**物理分离**（`.canvasBox` 结构），修复按键压住角色路径
- 桌面沉浸模式不再显示触控键
- 字段保护：提到才放行，没提整段保留，说"别动"就锁死
- 预算：受理时按最坏情况预扣，结束按实际退差；崩溃/超时/无 usage/跨日不退
- 台账 fail-closed；独立于 token 的日任务数硬上限

---

## 5. 已知限制（发布即声明）

1. 只能改关卡参数，不能生成新玩法、不能改引擎（设计选择）。
2. 预算预扣是**保守估算**，不是数学意义上的严格上限；有日预算与日任务数两道硬限兜底。
3. `TRUST_PROXY=0` 时无 IP 级兜底，删 cookie 可换身份，唯一兜底是全站日预算。
4. 重新部署后旧 `jobId` 失效（`/api/public/<id>` 404，试玩页提示「找不到该关卡」）。
5. 横屏下触控键与画布仍有约 34px 视觉重叠，落在 `object-fit:contain` 的空白区，不挡角色。
6. 未做长时间稳定性与压力测试。

---

## 6. 获取与反馈

- 源码：本 tag
- 问题反馈：仓库 Issues
- 在线体验：`https://timer009-vplay-studio.ms.show`（写入时该空间为私有，公开后可直接访问）
