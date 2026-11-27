import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function startServer(env = {}, port = 7861, opts = {}) {
  const dir = env.JOBS_DIR || path.join(ROOT, '.jobs-test', String(port));
  if (!opts.reuseState) fs.rmSync(dir, { recursive: true, force: true });
  const child = spawn(process.execPath, ['app/server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      JOBS_DIR: dir,
      AI_PROVIDER: 'mock',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs = [];
  child.stdout.on('data', (d) => logs.push(String(d)));
  child.stderr.on('data', (d) => logs.push(String(d)));
  return { child, port, logs, stop: () => new Promise((r) => { child.once('exit', r); child.kill(); }) };
}

export async function waitReady(port, timeoutMs = 15000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return true;
    } catch { /* not up yet */ }
    if (Date.now() - t0 > timeoutMs) throw new Error('server did not become ready');
    await new Promise((r) => setTimeout(r, 120));
  }
}

/** Raw request so we can send non-normalised paths like /../package.json */
export function rawRequest(port, rawPath, { method = 'GET', body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => req.destroy(new Error('timeout')));
    if (body) req.write(body);
    req.end();
  });
}

export function postJson(port, p, obj, headers = {}) {
  const body = JSON.stringify(obj);
  return rawRequest(port, p, { method: 'POST', body, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers } });
}

/** 带 cookie 的会话，用于验证"跨用户隔离"与"删 cookie 换身份"两类行为 */
export function session(port) {
  let jar = null;
  const hdr = () => (jar ? { cookie: jar } : {});
  const absorb = (res) => {
    const sc = res.headers['set-cookie'];
    const first = Array.isArray(sc) ? sc[0] : sc;
    if (first) {
      const m = /vplay_uid=([a-f0-9]{16})/.exec(first);
      if (m) jar = 'vplay_uid=' + m[1];
    }
  };
  return {
    get cookie() { return jar; },
    set cookie(v) { jar = v; },
    async get(p, headers = {}) { const r = await rawRequest(port, p, { headers: { ...hdr(), ...headers } }); absorb(r); return r; },
    async post(p, obj, headers = {}) { const r = await postJson(port, p, obj, { ...hdr(), ...headers }); absorb(r); return r; },
  };
}

const results = [];
export function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  const mark = cond ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${name}${detail ? ' — ' + detail : ''}`);
  return !!cond;
}

export function summary(title) {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${title}: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) {
    console.log('FAILED:');
    for (const f of failed) console.log('  - ' + f.name + (f.detail ? ' :: ' + f.detail : ''));
  }
  return failed.length === 0;
}
