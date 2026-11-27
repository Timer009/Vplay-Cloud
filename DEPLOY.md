# 部署到魔搭 Docker 创空间（D01 实测流程）

> 全部平台规则均来自官方文档/官方 OpenAPI，链接见 `docs/STUDIO-FACTS.md`。
> 本文件只描述操作步骤，不含任何真实密钥。

## 0. 前置门槛（**无法代做，必须账号本人完成**）

| 门槛 | 为什么 | 自查方式 |
|---|---|---|
| 魔搭账号已登录 | 一切前提 | modelscope.cn |
| **绑定阿里云账号** | Docker 创空间的硬性要求 | 个人中心 → 账号绑定 |
| **完成阿里云实名认证** | 「Docker 创空间只向完成实名认证的用户开放」 | 阿里云控制台 → 实名认证 |
| 拿到访问令牌 | git push 用 | https://modelscope.cn/my/myaccesstoken |

> 资格核验（可选）：`node tools/preflight.mjs`（无 token 时会给出匿名可见信息与后续步骤）。

## 1. 本地先跑通（不碰平台）

```bash
cd vplay-cloud-d01
node app/server.js
# 另开一个终端
curl -s http://127.0.0.1:7860/api/health        # {"ok":true,...}
curl -s http://127.0.0.1:7860/api/meta | head -c 200
```

浏览器打开 http://127.0.0.1:7860 ，确认：
- 左上角标题下方有可玩关卡；
- 输入一句改动 → 「生成修改」→ 关卡变化（mock 模式下会显示"降级模式"横幅）。

## 2. 先建**私有**空间（强烈建议）

第一次部署先选「非公开」，用 `https://modelscope.cn/studios/<owner>/vplay-cloud` 自己访问验证，
确认 `/api/health`、页面、`/api/meta` 的 `degraded` 都正常后再改公开。
改公开只是设置项，不需要重新构建。

## 3. 建创空间（网页方式）

1. https://modelscope.cn/studios/create → 切到「编程式创建 / 自定义创建」；
2. 填写：
   - 英文名：`vplay-cloud`（小写，短横线）
   - SDK：**Docker**
   - 云资源：`platform/2v-cpu-16g-mem`（免费档）
   - 是否公开：**公开**
   - License：`apache-2.0`
3. 创建完成后，在「空间内容」页拿到 git 地址。

## 4. 推送文件

```bash
git lfs install
git clone https://oauth2:<ACCESS_TOKEN>@www.modelscope.cn/studios/<owner>/vplay-cloud.git
cd vplay-cloud
# 把本工程内容拷入（至少：Dockerfile、ms_deploy.json、app/、README.md、package.json）
git add -A && git commit -m "D01: minimal docker studio" && git push
```

`.dockerignore` 已排除 tests/docs/deploy，镜像只含 `app/` 与 `package.json`。

## 5. 上线与观察

1. 「空间内容」→「立即发布」（或设置页「上线」）；
2. 首次构建约 1–3 分钟（本地实测：零依赖，只有 2 个 COPY 层）；
3. 失败时看日志：
   ```bash
   curl -s -H "Authorization: Bearer $MS_TOKEN" \
     "https://modelscope.cn/openapi/v1/studios/<owner>/vplay-cloud/logs/build?page_size=100"
   curl -s -H "Authorization: Bearer $MS_TOKEN" \
     "https://modelscope.cn/openapi/v1/studios/<owner>/vplay-cloud/logs/run?page_size=100"
   ```
   `log_type` 只有 `build` 与 `run` 两种，支持 `page_num/page_size(≤500)/keyword/start_timestamp/end_timestamp`。

## 6. 配置环境变量与密钥

**普通变量**（可见）：设置页 → 环境变量，或
```bash
curl -X POST -H "Authorization: Bearer $MS_TOKEN" -H 'content-type: application/json' \
  -d '{"name":"MAX_CONCURRENT_JOBS","value":"2"}' \
  https://modelscope.cn/openapi/v1/studios/<owner>/vplay-cloud/variables
```

**密文变量**（值不可回读，用于 `AI_API_KEY`）：
```bash
curl -X POST -H "Authorization: Bearer $MS_TOKEN" -H 'content-type: application/json' \
  -d '{"key":"AI_API_KEY","value":"<key>","description":"demo 用的受限额度 key"}' \
  https://modelscope.cn/openapi/v1/studios/<owner>/vplay-cloud/secrets
```
- `GET /secrets` 只返回 key 名，不返回值；`value` 上限 4096，`description` 上限 512。
- **改完环境变量/密文变量必须重启创空间**才生效（官方文档明确）。

## 7. 切到真模型（拿到 key 之后）

环境变量改成：
```
AI_PROVIDER=openai
AI_BASE_URL=https://api-inference.modelscope.cn/v1
AI_MODEL=<你想用的模型 ID>
```
`AI_API_KEY` 放密文变量。重启后 `GET /api/meta` 的 `mode` 应从 `mock` 变 `openai`、
`degraded` 应为 `false`。**这是切真模型成功的唯一判据。**

> 若你的 key 是私有 DGX Spark/vLLM 的，`AI_BASE_URL` 必须是**该机器可被创空间访问的地址**；
> 默认不要做端口映射，走隧道（D02 范围）。

## 8. 部署后验收（5 条命令）

```bash
B=https://<your-studio-url>
curl -s $B/api/health                                   # {"ok":true,...}
curl -sI $B/ | grep -i x-vplay-mode                     # live 或 mock
curl -s $B/api/meta | head -c 200                       # degraded 字段
curl -s -o /dev/null -w '%{http_code}\n' $B/.env         # 必须 404
curl -s -o /dev/null -w '%{http_code}\n' $B/api/admin    # 必须 404
```

## 9. 平台约束清单（照抄，别踩）

| 约束 | 值 |
|---|---|
| 对外端口 | **7860**，必须监听 `0.0.0.0`，不可改 |
| 8080 | 平台自带进程占用，勿用 |
| 保留 Header | `Authorization`、`X-modelscope-*`、`X-studio-*` 不要在后端接口里用 |
| 磁盘 | 重启即丢；持久化只有 `/mnt/workspace`（迁移/重命名仍会丢） |
| 多端口 | 对外只有一个；需要多个用 Nginx 反代（本工程单端口，无需） |
| 空闲 | 平台可能自动休眠/重启 → 所有状态必须可重建（本工程任务在内存，重启即清空，属预期） |
