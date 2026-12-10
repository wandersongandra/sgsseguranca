'use strict';

const { readFile, mkdir, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { request } = require('@playwright/test');

const execFileAsync = promisify(execFile);
const API_ORIGIN = 'https://localhost:8089';
const APP_ORIGIN = 'https://localhost:8088';
const MAX_FILE_BYTES = 75 * 1024 * 1024;
const CONCURRENT_UPLOADS = 5;
const MEMORY_DELTA_LIMIT_BYTES = 300 * 1024 * 1024;

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function readRuntimeEnv(filePath) {
  return Object.fromEntries(
    require('node:fs')
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
      }),
  );
}

async function jsonOrNull(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function responseStatusOrThrow(response, expected, operation) {
  if (expected.includes(response.status())) return response;
  throw new Error(operation + ' returned HTTP ' + response.status());
}

function memoryUsageBytes(output) {
  const memory = output.trim().match(/^([\d.]+)(B|KiB|MiB|GiB|TiB)\s*\//);
  if (!memory) throw new Error('Docker memory metrics were not parseable.');
  const unit = {
    B: 1,
    KiB: 1024,
    MiB: 1024 ** 2,
    GiB: 1024 ** 3,
    TiB: 1024 ** 4,
  }[memory[2]];
  return Math.round(Number(memory[1]) * unit);
}

async function sampleApiMemory(containerId) {
  const { stdout } = await execFileAsync(
    'docker',
    ['stats', '--no-stream', '--format', '{{.MemUsage}}', containerId],
    { timeout: 5_000, windowsHide: true, maxBuffer: 1024 * 1024 },
  );
  return memoryUsageBytes(stdout);
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

async function writeReport(result) {
  const directory = process.env.MODULE_REPORT_DIR;
  if (!directory) throw new Error('MODULE_REPORT_DIR is required.');
  await mkdir(directory, { recursive: true });

  const report = {
    id: 'DDS-DOS-001',
    status: result.status,
    concurrentUploads: CONCURRENT_UPLOADS,
    payloadBytesEach: MAX_FILE_BYTES,
    responseStatuses: result.responseStatuses ?? [],
    accepted: (result.responseStatuses ?? []).filter((status) => status === 201).length,
    rejectedByConfiguredLimit: (result.responseStatuses ?? []).filter((status) =>
      [413, 429].includes(status),
    ).length,
    backendIdleRssBytes: result.backendIdleRssBytes ?? null,
    backendPeakRssBytes: result.backendPeakRssBytes ?? null,
    backendDeltaBytes: result.backendDeltaBytes ?? null,
    failureClass: result.failureClass ?? null,
  };
  const markdown =
    '# DDS-DOS-001\n\n' +
    'Status: **' +
    report.status +
    '**\n\n' +
    '- Concurrent uploads: ' +
    report.concurrentUploads +
    '\n' +
    '- File size: ' +
    report.payloadBytesEach +
    ' bytes each\n' +
    '- Accepted: ' +
    report.accepted +
    '\n' +
    '- Rejected by configured limit: ' +
    report.rejectedByConfiguredLimit +
    '\n' +
    '- Backend idle RSS: ' +
    (report.backendIdleRssBytes ?? 'unavailable') +
    ' bytes\n' +
    '- Backend peak RSS: ' +
    (report.backendPeakRssBytes ?? 'unavailable') +
    ' bytes\n' +
    '- Backend delta: ' +
    (report.backendDeltaBytes ?? 'unavailable') +
    ' bytes\n';

  await writeFile(
    path.join(directory, 'dds-dos-001.json'),
    JSON.stringify(report, null, 2) + '\n',
    {
      encoding: 'utf8',
      mode: 0o600,
    },
  );
  await writeFile(path.join(directory, 'dds-dos-001.md'), markdown, {
    encoding: 'utf8',
    mode: 0o600,
  });
  return report;
}

async function main() {
  const runtime = readRuntimeEnv(process.env.SGS_CI_ENV_FILE);
  const containerId = process.env.SGS_MODULE_API_CONTAINER_ID || '';
  if (!/^[0-9a-f]{12,64}$/.test(containerId)) {
    throw new Error('Disposable API container ID is unavailable.');
  }

  const api = await request.newContext({
    ignoreHTTPSErrors: true,
    extraHTTPHeaders: { origin: APP_ORIGIN },
    timeout: 5 * 60 * 1000,
  });

  let result = {
    status: 'FAIL',
    responseStatuses: [],
    failureClass: 'setup_failed',
  };
  try {
    const ready = await api.get(API_ORIGIN + '/health/ready', { timeout: 10_000 });
    await responseStatusOrThrow(ready, [200], 'API readiness check');

    const csrfResponse = await api.get(API_ORIGIN + '/auth/csrf');
    await responseStatusOrThrow(csrfResponse, [200], 'CSRF bootstrap');
    const csrfPayload = await jsonOrNull(csrfResponse);
    const csrfToken =
      csrfPayload && typeof csrfPayload.csrfToken === 'string' ? csrfPayload.csrfToken : '';
    if (!csrfToken) throw new Error('CSRF bootstrap did not return a token.');

    const loginResponse = await api.post(API_ORIGIN + '/auth/login', {
      headers: { 'x-csrf-token': csrfToken },
      data: {
        cpf: runtime.LOADTEST_TST_A_CPF,
        password: runtime.LOADTEST_TST_A_PASSWORD,
      },
    });
    await responseStatusOrThrow(loginResponse, [200], 'Synthetic TST login');
    const login = await jsonOrNull(loginResponse);
    if (
      !login ||
      typeof login.accessToken !== 'string' ||
      !login.user ||
      typeof login.user.id !== 'string' ||
      typeof login.user.company_id !== 'string' ||
      login.mfaRequired === true ||
      login.mfaEnrollRequired === true
    ) {
      throw new Error('Synthetic TST login did not return the expected session shape.');
    }

    const authHeaders = {
      authorization: 'Bearer ' + login.accessToken,
      'x-csrf-token': csrfToken,
      'x-company-id': login.user.company_id,
    };
    const documentIds = [];
    for (let index = 0; index < CONCURRENT_UPLOADS; index += 1) {
      const created = await api.post(API_ORIGIN + '/dds', {
        headers: authHeaders,
        data: {
          tema: 'DDS sintético de teste concorrente ' + (index + 1),
          conteudo: 'Registro efêmero criado exclusivamente no runner do GitHub Actions.',
          data: new Date().toISOString().slice(0, 10),
          site_id: runtime.LOADTEST_SITE_ID,
          facilitador_id: login.user.id,
          participants: [runtime.LOADTEST_WORKER_A_ID],
        },
      });
      await responseStatusOrThrow(created, [201], 'Synthetic DDS setup');
      const document = await jsonOrNull(created);
      if (!document || typeof document.id !== 'string') {
        throw new Error('Synthetic DDS setup did not return a document ID.');
      }
      documentIds.push(document.id);
    }

    const fixture = await readFile(path.join(__dirname, 'fixtures', 'sgs-functional-video.mp4'));
    if (fixture.length < 8 || fixture.subarray(4, 8).toString('ascii') !== 'ftyp') {
      throw new Error('The committed synthetic video fixture is invalid.');
    }
    const video = Buffer.alloc(MAX_FILE_BYTES);
    fixture.copy(video);

    const baselineSamples = [];
    for (let index = 0; index < 3; index += 1) {
      baselineSamples.push(await sampleApiMemory(containerId));
      if (index < 2) await delay(300);
    }
    const idleRss = median(baselineSamples);
    const samples = [];
    let sampling = true;
    const samplingTask = (async () => {
      while (sampling) {
        try {
          samples.push(await sampleApiMemory(containerId));
        } catch {
          // A missed sample is recorded by the final minimum-sample gate.
        }
        await delay(250);
      }
    })();

    let responseStatuses;
    try {
      const uploads = documentIds.map((documentId, index) =>
        api.post(API_ORIGIN + '/dds/' + encodeURIComponent(documentId) + '/videos', {
          headers: authHeaders,
          multipart: {
            file: {
              name: 'synthetic-dds-video-' + (index + 1) + '.mp4',
              mimeType: 'video/mp4',
              buffer: video,
            },
          },
          timeout: 5 * 60 * 1000,
          maxRedirects: 0,
        }),
      );
      const responses = await Promise.all(uploads);
      responseStatuses = responses.map((response) => response.status());
    } catch {
      throw new Error('Concurrent synthetic upload transport failed.');
    } finally {
      sampling = false;
      await samplingTask;
    }

    if (samples.length < 3) throw new Error('Backend memory metrics were unavailable.');
    const peakRss = Math.max(...samples);
    const delta = Math.max(0, peakRss - idleRss);
    const validStatuses = responseStatuses.every((status) => [201, 413, 429].includes(status));
    result = {
      status: validStatuses && delta <= MEMORY_DELTA_LIMIT_BYTES ? 'PASS' : 'FAIL',
      responseStatuses,
      backendIdleRssBytes: idleRss,
      backendPeakRssBytes: peakRss,
      backendDeltaBytes: delta,
      failureClass: validStatuses ? null : 'unexpected_upload_status',
    };
    if (delta > MEMORY_DELTA_LIMIT_BYTES) result.failureClass = 'backend_memory_delta_over_300_mib';
  } finally {
    await api.dispose();
  }

  const report = await writeReport(result);
  const toMiB = (bytes) => (bytes / 1024 / 1024).toFixed(1);
  console.log(
    'DDS-DOS-001 ' +
      report.status +
      ' requests=' +
      report.responseStatuses.length +
      ' accepted=' +
      report.accepted +
      ' limited=' +
      report.rejectedByConfiguredLimit +
      ' idle_mib=' +
      (report.backendIdleRssBytes === null ? 'NA' : toMiB(report.backendIdleRssBytes)) +
      ' peak_mib=' +
      (report.backendPeakRssBytes === null ? 'NA' : toMiB(report.backendPeakRssBytes)) +
      ' delta_mib=' +
      (report.backendDeltaBytes === null ? 'NA' : toMiB(report.backendDeltaBytes)),
  );
  if (report.status !== 'PASS') process.exitCode = 1;
}

main().catch(async () => {
  try {
    const report = await writeReport({ status: 'FAIL', failureClass: 'test_runner_error' });
    console.log('DDS-DOS-001 ' + report.status + ' failure_class=' + report.failureClass);
  } finally {
    process.exitCode = 1;
  }
});
