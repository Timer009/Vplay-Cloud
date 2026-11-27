# Vplay Cloud — Docker 创空间镜像
# 目标：最小、可复现、无 npm 依赖（2 vCPU 上也能秒构建）
FROM node:20-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=7860 \
    HOST=0.0.0.0 \
    JOBS_DIR=/tmp/vplay-jobs

WORKDIR /app

# 无第三方依赖：只拷贝源码，不执行 npm install（供应链面 = 0）
COPY app/ ./app/
COPY package.json ./

# 非 root 运行；jobs 目录可写但仅限容器内 /tmp
RUN groupadd -r vplay && useradd -r -g vplay -u 10001 vplay \
 && mkdir -p /tmp/vplay-jobs \
 && chown -R vplay:vplay /app /tmp/vplay-jobs

USER vplay

EXPOSE 7860

# 健康检查用 node 自带能力，镜像内不装 curl
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||7860)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "app/server.js"]
