import net from 'node:net';
import { pathToFileURL } from 'node:url';

export function getLoopbackForwardings({ edgeIp, s3mockIp }) {
  return [
    { listenPort: 8088, targetHost: edgeIp, targetPort: 8443 },
    { listenPort: 8089, targetHost: edgeIp, targetPort: 443 },
    { listenPort: 9000, targetHost: s3mockIp, targetPort: 9090 },
  ];
}

export async function createLoopbackForwarder({
  listenPort,
  targetHost,
  targetPort,
}) {
  if (
    !Number.isInteger(listenPort) ||
    listenPort < 0 ||
    listenPort > 65535 ||
    !net.isIPv4(typeof targetHost === 'string' ? targetHost : '') ||
    !Number.isInteger(targetPort) ||
    targetPort < 1 ||
    targetPort > 65535
  ) {
    throw new TypeError('Invalid disposable edge forwarding configuration.');
  }

  const server = net.createServer((clientSocket) => {
    const upstreamSocket = net.createConnection({
      host: targetHost,
      port: targetPort,
    });

    clientSocket.pipe(upstreamSocket);
    upstreamSocket.pipe(clientSocket);
    clientSocket.once('error', () => upstreamSocket.destroy());
    upstreamSocket.once('error', () => clientSocket.destroy());
  });

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(listenPort, '127.0.0.1');
  });

  return server;
}

async function main() {
  const edgeIp = process.env.SGS_MODULE_EDGE_IP;
  if (!net.isIPv4(edgeIp ?? '')) {
    throw new Error('Disposable edge private IPv4 is unavailable.');
  }
  const s3mockIp = process.env.SGS_MODULE_S3MOCK_IP;
  if (!net.isIPv4(s3mockIp ?? '')) {
    throw new Error('Disposable S3Mock private IPv4 is unavailable.');
  }

  const servers = [];
  try {
    for (const forwarding of getLoopbackForwardings({ edgeIp, s3mockIp })) {
      servers.push(await createLoopbackForwarder(forwarding));
    }
  } catch (error) {
    await Promise.all(
      servers.map(
        (server) =>
          new Promise((resolve) => {
            server.close(resolve);
          }),
      ),
    );
    throw error;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    const message =
      error instanceof Error ? error.message : 'Unknown forwarder startup error.';
    process.stderr.write(message + '\n');
    process.exitCode = 1;
  });
}
