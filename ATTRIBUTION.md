# 署名与修改声明（Apache-2.0 合规清单）

本工程是开源项目 **OpenGame** 的衍生作品（部署侧实现），不是 OpenGame 官方发布。

## 1. 上游信息

| 项 | 值 |
|---|---|
| 项目 | OpenGame — Open Agentic Coding for Games |
| 仓库 | https://github.com/leigest519/OpenGame |
| 版本基线 | `@opengame/opengame@0.6.0`（`package.json` 原文） |
| 许可证 | Apache License 2.0（GitHub API `license.spdx_id = "apache-2.0"` 核实） |
| 版权 | 归 OpenGame 作者（CUHK MMLab 团队，见上游 README 作者列表） |
| 上游再上游 | `qwen-code`（Apache-2.0）、Google Gemini CLI（Apache-2.0）、Phaser（MIT） |

## 2. Apache-2.0 义务 → 本工程落实位置

| 条款 | 义务 | 落实 |
|---|---|---|
| §4(a) | 分发时附带许可证副本 | 仓库根 `LICENSE`（Apache-2.0 全文） |
| §4(b) | 修改过的文件需**显著声明已修改** | 本文件 §3 逐项列出；新增文件均为本工程原创 |
| §4(c) | 保留所有版权、专利、商标、归属声明 | 未删除任何上游文件头；本工程为**新增目录**，未改写上游源码 |
| §4(d) | 若上游有 `NOTICE` 需随分发保留 | 上游根目录**无 NOTICE 文件**（已核实），故无此义务；本工程仍提供本文件作为事实性说明 |
| §5 | 提交贡献默认同许可 | 不适用（未向上游提交） |
| §6 | **不授予商标权** | 对外表述统一为"基于开源项目 OpenGame 二次开发"，不使用 OpenGame/Qoder/魔搭/NVIDIA 商标暗示背书 |
| §7 | 免责声明 | 见 `LICENSE` 原文第 7 条 |

## 3. 相对上游的修改与增量（截至 RC4 / `0.3.3-rc4`）

**本仓库（Vplay Cloud Lite）为独立新增实现，未修改上游任何源文件。**

> Apache-2.0 §4(b) 要求：衍生作品若修改了文件，须显著声明已修改。
> 本仓库**没有复制或修改 OpenGame 的任何文件**，全部代码为独立编写，因此不附加上游文件头；
> 一旦将来并入上游源码，必须在该目录保留原文件头并在下表登记。

| # | 文件/模块 | 性质 | 说明 |
|---|---|---|---|
| 1 | `app/server.js` | 新增（原创） | 单端口网关，零依赖 |
| 2 | `app/lib/level.js` | 新增（原创） | 关卡 schema + 白名单 clamp |
| 3 | `app/lib/provider.js` | 新增（原创） | OpenAI 兼容 / mock 双通道 |
| 4 | `app/lib/jobs.js` | 新增（原创） | 队列/并发/预算/超时/临时工作区 |
| 5 | `app/lib/config.js` | 新增（原创） | 环境变量解析与 fail-closed |
| 6 | `app/public/*` | 新增（原创） | 前端与 canvas 平台游戏 |
| 7 | `Dockerfile`、`ms_deploy.json` | 新增（原创） | 部署配置（非 root、零 npm install、HEALTHCHECK） |
| 8 | `app/public/touch.js` | 新增（原创） | pointer capture + 六点释放，RC3 引入 |
| 9 | `tests/*.mjs` | 新增（原创） | 206 条断言（含 11 条布局契约） |
| 10 | `VERIFY.md`、`CHANGELOG.md` | 新增（原创） | 复现说明与版本演进记录 |

**与 Vplay 主仓库的关系**：本仓库是公网侧受控子集，与主仓库（完整 Studio）是**两套代码**，
不共享源文件、不互相分发。对外表述不得把本仓库的版本说成主仓库的更新。

若后续把 OpenGame 的 `packages/core`、`packages/cli` 源码并入本仓库分发，
则必须在该目录保留上游文件头，并在本表新增"已修改文件清单"。

## 4. 对外文案模板（参赛材料请直接复用）

> 本作品基于开源项目 **OpenGame**（https://github.com/leigest519/OpenGame，Apache-2.0）
> 二次开发。OpenGame 提供了 Agent 驱动的端到端 Web 游戏生成框架；本作品在其架构思路基础上，
> 重新实现了面向公网演示的受控执行层（关卡参数化改写、并发/预算/超时隔离、
> 零依赖单端口部署），并新增 canvas 运行时与在线试玩界面。
> 上游版权归 OpenGame 作者所有，本作品增量部分同样以 Apache-2.0 发布。

## 5. 检查清单（合并前逐项打勾）

- [x] 根目录有 `LICENSE`（Apache-2.0 全文）
- [x] `package.json` 中 `license: "Apache-2.0"`
- [x] README 首屏含上游链接与"二次开发"表述
- [x] 未使用上游/主办方/赞助方商标作为产品名
- [x] 未把上游 README 原样当作本项目 README
- [x] 演示素材不含第三方 IP（漫威/星战等）
- [x] 无 `NOTICE` 义务（上游无 NOTICE）
- [ ] 若并入上游源码 → 需补"已修改文件清单"并保留文件头

## F01 航天着陆

玩法参考 [Spacer / Vector Lander](https://github.com/Timer009/Spacer) 的持续推力、惯性和着陆判定。Cloud 模板使用独立 Canvas 实现，未引入 Spacer 源码或资源。
