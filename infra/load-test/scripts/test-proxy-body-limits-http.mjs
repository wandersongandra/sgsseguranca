import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const nginxConfig = path.join(repoRoot, 'infra/load-test/proxy/nginx.conf');
const caddyConfig = path.join(repoRoot, 'infra/load-test/proxy/Caddyfile.ci');
const network = `sgs-proxy-http-${process.pid}`;
const names = [`${network}-upstream`, `${network}-nginx`, `${network}-caddy`];
const key = `ci-${process.pid}-${Date.now()}`;
let upstreamPort;
let edgePort;
let createdNetwork = false;

function docker(args, { allowFailure = false } = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFailure) {
    throw new Error(`docker ${args[0]} failed (${result.status}): ${result.stderr.trim()}`);
  }
  return result;
}

async function availablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert(address && typeof address === 'object');
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

async function waitFor(url, headers = {}) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(2_000) });
      if (response.status === 200) return;
    } catch {}
    await delay(500);
  }
  throw new Error(`proxy did not become ready at ${url}`);
}

function body(bytes, chunkBytes = 256 * 1024) {
  return {
    async *[Symbol.asyncIterator]() {
      const chunk = Buffer.alloc(chunkBytes, 0x41);
      let sent = 0;
      while (sent < bytes) {
        const size = Math.min(chunk.length, bytes - sent);
        yield chunk.subarray(0, size);
        sent += size;
      }
    },
  };
}

async function post(basePort, pathname, bytes, { contentLength = true, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (contentLength) requestHeaders['content-length'] = String(bytes);
  return fetch(`http://127.0.0.1:${basePort}${pathname}`, {
    method: 'POST',
    headers: requestHeaders,
    body: body(bytes),
    duplex: 'half',
    signal: AbortSignal.timeout(180_000),
  });
}

async function assertLimit(name, port, pathname, limitBytes, requireEdgeKey) {
  const headers = requireEdgeKey ? { 'x-loadtest-key': key } : {};
  const within = await post(port, pathname, limitBytes, { headers });
  assert.equal(within.status, 200, `${name}: body at limit should reach upstream`);
  assert.equal(Number(within.headers.get('x-upstream-bytes')), limitBytes);
  await within.arrayBuffer();

  const tooLarge = await post(port, pathname, limitBytes + 1, { headers });
  assert.equal(tooLarge.status, 413, `${name}: body above limit must be rejected`);
  await tooLarge.arrayBuffer();

  const chunked = await post(port, pathname, limitBytes + 1, {
    contentLength: false,
    headers,
  });
  assert.equal(chunked.status, 413, `${name}: chunked body above limit must be rejected`);
  await chunked.arrayBuffer();
  console.log(`PASS ${name}: exact boundary, +1 byte and chunked +1 byte`);
}

try {
  upstreamPort = await availablePort();
  edgePort = await availablePort();
  docker(['network', 'create', network]);
  createdNetwork = true;
  docker([
    'run', '-d', '--name', names[0], '--network', network, '--network-alias', 'api-loadtest',
    '-p', `127.0.0.1:${upstreamPort}:3001`, 'node:22-alpine', 'node', '-e',
    "require('node:http').createServer((req,res)=>{let n=0;req.on('data',c=>n+=c.length);req.on('end',()=>{res.setHeader('x-upstream-bytes',String(n));res.setHeader('x-upstream-method',req.method);res.statusCode=200;res.end('ok')})}).listen(3001,'0.0.0.0')",
  ]);
  docker([
    'run', '-d', '--name', names[1], '--network', network, '--network-alias', 'proxy-loadtest',
    '-p', '127.0.0.1::80', '-v', `${nginxConfig}:/etc/nginx/nginx.conf:ro`,
    'nginx:1.27.5-alpine@sha256:65645c7bb6a0661892a8b03b89d0743208a18dd2f3f17a54ef4b76fb8e2f2a10',
  ]);
  const mapped = docker(['port', names[1], '80/tcp']).stdout.trim().split(':').at(-1);
  const nginxPort = Number(mapped);
  assert(Number.isInteger(nginxPort) && nginxPort > 0, 'Nginx host port was not assigned');
  docker([
    'run', '-d', '--name', names[2], '--network', network,
    '-p', `127.0.0.1:${edgePort}:80`, '-e', `LOADTEST_PROXY_KEY=${key}`,
    '-v', `${caddyConfig}:/etc/caddy/Caddyfile:ro`, 'caddy:2.10.2-alpine@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d',
  ]);

  await waitFor(`http://127.0.0.1:${upstreamPort}/health/public`);
  await waitFor(`http://127.0.0.1:${nginxPort}/health/public`);
  await waitFor(`http://127.0.0.1:${edgePort}/health/public`, { 'x-loadtest-key': key });

  const health = await fetch(`http://127.0.0.1:${edgePort}/health/public`);
  assert.equal(health.status, 401, 'Caddy must reject requests without the edge key');
  await health.arrayBuffer();

  const unkeyedUpload = await post(edgePort, '/dds/00000000-0000-4000-8000-000000000001/videos', 1);
  assert.equal(unkeyedUpload.status, 401, 'Caddy must reject upload without the server-side edge key');
  await unkeyedUpload.arrayBuffer();

  const preflight = await fetch(`http://127.0.0.1:${edgePort}/dds/00000000-0000-4000-8000-000000000001/videos`, {
    method: 'OPTIONS',
    headers: {
      origin: 'http://127.0.0.1:3100',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type,x-csrf-token,x-company-id',
    },
  });
  assert.equal(preflight.status, 200, 'scoped CORS preflight should pass through the CI edge');
  assert.equal(preflight.headers.get('x-upstream-method'), 'OPTIONS');
  await preflight.arrayBuffer();
  console.log('PASS scoped OPTIONS preflight reaches upstream without browser edge key');

  await assertLimit('Nginx-global-55MiB', nginxPort, '/health/public', 55 * 1024 * 1024, false);
  await assertLimit('Nginx-dds-video-90MiB', nginxPort, '/dds/00000000-0000-4000-8000-000000000001/videos', 90 * 1024 * 1024, false);
  await assertLimit('Nginx-tenant-restore-210MiB', nginxPort, '/admin/tenants/00000000-0000-4000-8000-000000000001/restore', 210 * 1024 * 1024, false);
  await assertLimit('Caddy-global-55MiB', edgePort, '/health/public', 55 * 1024 * 1024, true);
  await assertLimit('Caddy-dds-video-90MiB', edgePort, '/dds/00000000-0000-4000-8000-000000000001/videos', 90 * 1024 * 1024, true);
  await assertLimit('Caddy-tenant-restore-210MiB', edgePort, '/admin/tenants/00000000-0000-4000-8000-000000000001/restore', 210 * 1024 * 1024, true);

  const multipartBody = Buffer.concat([
    Buffer.from('--sgs-fixture\r\nContent-Disposition: form-data; name="file"; filename="fixture.mp4"\r\nContent-Type: video/mp4\r\n\r\n'),
    Buffer.alloc(1024, 0x41),
    Buffer.from('\r\n--sgs-fixture--\r\n'),
  ]);
  const trailingSlash = await fetch(`http://127.0.0.1:${edgePort}/dds/00000000-0000-4000-8000-000000000001/videos/`, {
    method: 'POST',
    headers: {
      'x-loadtest-key': key,
      'content-type': 'multipart/form-data; boundary=sgs-fixture',
      'content-length': String(multipartBody.length),
    },
    body: multipartBody,
  });
  assert.equal(trailingSlash.status, 200, 'trailing slash multipart upload must match the video route');
  assert.equal(Number(trailingSlash.headers.get('x-upstream-bytes')), multipartBody.length);
  await trailingSlash.arrayBuffer();
  console.log('PASS trailing slash and multipart request reach the video upstream');

  for (const [method, pathname, expectedStatus] of [
    ['GET', '/dds/00000000-0000-4000-8000-000000000001/videos', 200],
    ['PUT', '/dds/00000000-0000-4000-8000-000000000001/videos', 405],
    ['GET', '/admin/tenants/00000000-0000-4000-8000-000000000001/restore', 405],
  ]) {
    const response = await fetch(`http://127.0.0.1:${nginxPort}${pathname}`, { method });
    assert.equal(response.status, expectedStatus, `${method} ${pathname} has the wrong Nginx method policy`);
    if (method === 'GET' && pathname.includes('/dds/')) {
      assert.equal(response.headers.get('x-upstream-method'), 'GET');
    }
    await response.arrayBuffer();
  }
  console.log('PASS Nginx permits video collection GET and rejects other disallowed methods');

  const wrongPath = await post(edgePort, '/dds/00000000-0000-4000-8000-000000000001/videos/extra', 55 * 1024 * 1024 + 1, {
    headers: { 'x-loadtest-key': key },
  });
  assert.equal(wrongPath.status, 413, 'video route prefix must not get the expanded upload limit');
  await wrongPath.arrayBuffer();
  console.log('PASS unmatched upload prefix is not forwarded');
} finally {
  for (const name of names.reverse()) docker(['rm', '-f', name], { allowFailure: true });
  if (createdNetwork) docker(['network', 'rm', network], { allowFailure: true });
}
