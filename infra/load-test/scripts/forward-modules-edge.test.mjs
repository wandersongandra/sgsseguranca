import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { test } from 'node:test';
import {
  createLoopbackForwarder,
  getLoopbackForwardings,
} from './forward-modules-edge.mjs';

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

test('forwards bytes through a listener bound to loopback only', async (t) => {
  let received = Buffer.alloc(0);
  const target = net.createServer((socket) => {
    socket.once('data', (chunk) => {
      received = chunk;
      socket.end(chunk);
    });
  });
  target.listen(0, '127.0.0.1');
  await once(target, 'listening');

  const forwarder = await createLoopbackForwarder({
    listenPort: 0,
    targetHost: '127.0.0.1',
    targetPort: target.address().port,
  });
  t.after(() => Promise.all([closeServer(target), closeServer(forwarder)]));

  assert.equal(forwarder.address().address, '127.0.0.1');
  const payload = Buffer.from('GET /health/ready HTTP/1.1\r\n\r\n');
  const forwarded = await new Promise((resolve, reject) => {
    const client = net.createConnection({
      host: '127.0.0.1',
      port: forwarder.address().port,
    });
    const chunks = [];
    client.on('connect', () => client.write(payload));
    client.on('data', (chunk) => chunks.push(chunk));
    client.on('end', () => resolve(Buffer.concat(chunks)));
    client.on('error', reject);
  });

  assert.deepEqual(received, payload);
  assert.deepEqual(forwarded, payload);
});

test('rejects a non-IPv4 upstream target', async () => {
  await assert.rejects(
    createLoopbackForwarder({
      listenPort: 8088,
      targetHost: 'proxy-loadtest',
      targetPort: 8443,
    }),
    /Invalid disposable edge forwarding configuration/,
  );
});

test('routes the browser storage host to the private S3Mock address', () => {
  assert.deepEqual(
    getLoopbackForwardings({ edgeIp: '172.30.0.2', s3mockIp: '172.29.0.4' }),
    [
      { listenPort: 8088, targetHost: '172.30.0.2', targetPort: 8443 },
      { listenPort: 8089, targetHost: '172.30.0.2', targetPort: 443 },
      { listenPort: 9000, targetHost: '172.29.0.4', targetPort: 9090 },
    ],
  );
});
