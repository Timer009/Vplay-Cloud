#!/usr/bin/env node
/**
 * 创空间资格预检（只读）。
 * 无 token：查询匿名可见的免费硬件档，确认 docker 是否在支持列表。
 * 有 token（MODELSCOPE_API_TOKEN）：额外调用 /users/me 确认身份。
 *
 * token 只发往 modelscope.cn，不落盘、不打印。
 */
const BASE = process.env.MS_BASE || 'https://modelscope.cn';
const TOKEN = process.env.MODELSCOPE_API_TOKEN || '';

const ok = (s) => console.log(`  ✅ ${s}`);
const warn = (s) => console.log(`  ⚠️  ${s}`);
const bad = (s) => console.log(`  ❌ ${s}`);

async function get(pathname, auth) {
  const res = await fetch(BASE + pathname, {
    headers: auth ? { authorization: `Bearer ${TOKEN}` } : {},
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* keep null */ }
  return { status: res.status, body, text };
}

(async () => {
  console.log('Vplay Cloud · 魔搭创空间预检');
  console.log('='.repeat(52));

  console.log('\n[1] 匿名可见的免费硬件');
  const hw = await get('/openapi/v1/studios/hardware');
  if (hw.status !== 200 || !hw.body?.data?.hardware) {
    bad(`查询失败 HTTP ${hw.status}`);
  } else {
    for (const h of hw.body.data.hardware) {
      const sdks = (h.supported_sdk_types || []).join(',');
      console.log(`  · ${h.name} (${h.resource_type}) sdk=[${sdks}]`);
      if (h.resource_type === 'free' && (h.supported_sdk_types || []).includes('docker')) {
        ok('免费档支持 docker → Docker 创空间可用（仍需实名认证）');
      }
    }
  }

  console.log('\n[2] 账号身份');
  if (!TOKEN) {
    warn('未设置 MODELSCOPE_API_TOKEN，跳过账号核验');
    console.log('     设置后重跑：MODELSCOPE_API_TOKEN=xxx node tools/preflight.mjs');
  } else {
    const me = await get('/openapi/v1/users/me', true);
    if (me.status === 200 && me.body?.data) {
      const u = me.body.data;
      ok(`已认证：${u.name || u.username || '(no name)'} (id=${u.id ?? '?'})`);
    } else {
      bad(`/users/me 返回 HTTP ${me.status}（token 无效或无权限）`);
    }
  }

  console.log('\n[3] 仍需你亲自确认的两件事');
  console.log('  · 阿里云账号已绑定：https://modelscope.cn/docs/accounts/aliyun-binding-and-authorization');
  console.log('  · 阿里云实名认证已完成：https://help.aliyun.com/zh/account/real-name-authentication');
  console.log('  （Docker 创空间只对实名用户开放，官方文档明确）');

  console.log('\n[4] 本工程交付物自检');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = path.resolve(import.meta.dirname, '..');
  for (const f of ['Dockerfile', 'ms_deploy.json', 'app/server.js', 'README.md', 'LICENSE']) {
    const p = path.join(root, f);
    if (fs.existsSync(p)) ok(`${f} 存在 (${fs.statSync(p).size} B)`);
    else bad(`${f} 缺失`);
  }
  const msd = JSON.parse(fs.readFileSync(path.join(root, 'ms_deploy.json'), 'utf8'));
  (msd.sdk_type === 'docker' && msd.port === 7860) ? ok('ms_deploy.json: docker/7860') : bad('ms_deploy.json 配置错误');
  console.log('');
})();
