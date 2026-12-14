import { createServer } from 'node:net';
import { initializeTelemetry } from './opentelemetry.config';

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

describe('initializeTelemetry', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('inicia o SDK, expõe métricas Prometheus e encerra sem erro', async () => {
    process.env.OTEL_TRACES_SAMPLER = 'parentbased_always_off';
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://127.0.0.1:1/v1/traces';
    const port = await findFreePort();

    const runtime = await initializeTelemetry({
      serviceName: 'sgs-telemetry-spec',
      prometheusPort: port,
    });

    try {
      expect(runtime.sampler).toBe('parentbased_always_off');
      expect(runtime.prometheusPort).toBe(port);

      const response = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(response.status).toBe(200);
    } finally {
      await runtime.sdk.shutdown();
    }
  });

  it.each([
    'always_on',
    'always_off',
    'traceidratio',
    'parentbased_always_on',
    'parentbased_always_off',
    'parentbased_traceidratio',
  ])('aceita o sampler %s', async (samplerName) => {
    process.env.OTEL_TRACES_SAMPLER = samplerName;
    process.env.OTEL_TRACES_SAMPLER_ARG = '0';
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://127.0.0.1:1/v1/traces';
    const port = await findFreePort();

    const runtime = await initializeTelemetry({ prometheusPort: port });

    try {
      expect(runtime.sampler).toBe(samplerName);
    } finally {
      await runtime.sdk.shutdown();
    }
  });
});
