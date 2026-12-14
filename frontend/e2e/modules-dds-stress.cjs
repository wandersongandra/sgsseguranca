'use strict';

const { createHash } = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { request } = require('@playwright/test');
const {
  evaluateConcurrentUploadStatuses,
  evaluateRateLimitStatuses,
  processRssDeltaBytes,
  classifyMetricsFailure,
  classifyForbiddenResponse,
  sanitizeFailureStage,
  sanitizedFailureDetails,
} = require('./helpers/dds-stress-contract.cjs');

const execFileAsync = promisify(execFile);
const API_ORIGIN = 'https://localhost:8089';
const APP_ORIGIN = 'https://localhost:8088';
const STORAGE_ORIGIN = 'http://localhost:9000';
const MAX_FILE_BYTES = 75 * 1024 * 1024;
const CONCURRENT_UPLOADS = 5;
const RATE_LIMIT_PER_MINUTE = 10;
const MEMORY_DELTA_LIMIT_BYTES = 300 * 1024 * 1024;
const METRICS_SCRIPT = '/opt/load-test/scripts/collect-api-metrics.cjs';
const STORAGE_SUMMARY_SCRIPT = '/opt/load-test/scripts/s3mock-object-summary.cjs';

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

function expectStatus(response, accepted, operation) {
  if (!accepted.includes(response.status())) {
    throw new Error(operation + '_http_' + response.status());
  }
}

async function loginSynthetic(api, cpf, password, label) {
  const csrfResponse = await api.get(API_ORIGIN + '/auth/csrf');
  expectStatus(csrfResponse, [200], label + '_csrf');
  const csrfPayload = await jsonOrNull(csrfResponse);
  const csrfToken =
    csrfPayload && typeof csrfPayload.csrfToken === 'string' ? csrfPayload.csrfToken : '';
  if (!csrfToken) throw new Error(label + '_csrf_token_missing');

  const loginResponse = await api.post(API_ORIGIN + '/auth/login', {
    headers: { 'x-csrf-token': csrfToken },
    data: { cpf, password },
  });
  expectStatus(loginResponse, [200], label + '_login');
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
    throw new Error(label + '_login_session_shape_invalid');
  }

  return {
    api,
    user: login.user,
    headers: {
      authorization: 'Bearer ' + login.accessToken,
      'x-csrf-token': csrfToken,
      'x-company-id': login.user.company_id,
    },
  };
}

async function createSyntheticDds(api, session, runtime, suffix, tenant) {
  const isTenantB = tenant === 'B';
  const requestApi = session.api || api;
  const response = await requestApi.post(API_ORIGIN + '/dds', {
    headers: session.headers,
    data: {
      tema: 'DDS sintético de teste ' + suffix,
      conteudo: 'Registro efêmero criado exclusivamente no runner do GitHub Actions.',
      data: new Date().toISOString().slice(0, 10),
      site_id: isTenantB ? runtime.LOADTEST_SITE_TWO_ID : runtime.LOADTEST_SITE_ID,
      facilitador_id: session.user.id,
      participants: [
        isTenantB ? runtime.LOADTEST_WORKER_B_ID : runtime.LOADTEST_WORKER_A_ID,
      ],
    },
  });
  if (response.status() === 403) {
    const errorPayload = await jsonOrNull(response);
    throw new Error(
      'synthetic_dds_setup_http_403_' + classifyForbiddenResponse(errorPayload),
    );
  }
  expectStatus(response, [201], 'synthetic_dds_setup');
  const document = await jsonOrNull(response);
  if (!document || typeof document.id !== 'string') {
    throw new Error('synthetic_dds_setup_response_invalid');
  }
  return document.id;
}

async function uploadVideo(api, session, documentId, fileName, buffer, timeout = 60_000) {
  const requestApi = session.api || api;
  return requestApi.post(API_ORIGIN + '/dds/' + encodeURIComponent(documentId) + '/videos', {
    headers: session.headers,
    multipart: {
      file: { name: fileName, mimeType: 'video/mp4', buffer },
    },
    timeout,
    maxRedirects: 0,
  });
}

// O upload interrompido vai direto ao contêiner da API. O Caddy e o Nginx da
// pilha de teste retêm o corpo até ele chegar inteiro (medido: nenhuma conexão
// alcançava a porta 3001 enquanto o cliente enviava), então pelo proxy o abort
// nunca chegaria ao Nest e a limpeza do backend não seria exercitada.
function abortVideoUpload(session, documentId, buffer, direct) {
  const boundary = 'sgs-ci-abort-' + Date.now();
  const prefix = Buffer.from(
    '--' + boundary + '\r\n' +
      'Content-Disposition: form-data; name="file"; filename="synthetic-aborted.mp4"\r\n' +
      'Content-Type: video/mp4\r\n\r\n',
  );
  const suffix = Buffer.from('\r\n--' + boundary + '--\r\n');
  const chunk = buffer.subarray(0, Math.min(buffer.length, 1024 * 1024));

  return new Promise((resolve, reject) => {
    let uploadRequest;
    let abortInitiated = false;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(true);
    };
    const timeout = setTimeout(() => {
      uploadRequest?.destroy();
      finish(new Error('client_abort_timeout'));
    }, 20_000);

    uploadRequest = http.request(
      new URL(direct.origin + '/dds/' + encodeURIComponent(documentId) + '/videos'),
      {
        method: 'POST',
        headers: {
          ...session.headers,
          cookie: direct.cookie,
          origin: APP_ORIGIN,
          // Os mesmos cabeçalhos de encaminhamento que o Nginx da pilha envia.
          host: 'api-loadtest.sgsseguranca.com.br',
          'x-real-ip': '127.0.0.1',
          'x-forwarded-for': '127.0.0.1',
          'x-forwarded-proto': 'http',
          'content-type': 'multipart/form-data; boundary=' + boundary,
          // Declara o corpo inteiro, como um navegador faz, e envia só o começo.
          'content-length': String(prefix.length + buffer.length + suffix.length),
        },
      },
    );
    uploadRequest.once('response', (response) => {
      response.resume();
      if (!abortInitiated) finish(new Error('server_responded_before_client_abort'));
    });
    uploadRequest.once('error', () => {
      if (abortInitiated) finish();
      else finish(new Error('client_abort_transport_failed'));
    });
    uploadRequest.once('close', () => {
      if (abortInitiated) finish();
      else finish(new Error('client_abort_connection_closed_early'));
    });
    uploadRequest.write(prefix, (prefixError) => {
      if (prefixError) {
        finish(new Error('client_abort_transport_failed'));
        return;
      }
      uploadRequest.write(chunk, (chunkError) => {
        if (chunkError) {
          finish(new Error('client_abort_transport_failed'));
          return;
        }
        // Interrompe só depois que a API começou a gravar o upload no diretório
        // temporário; antes disso, as checagens de limpeza passariam sem que o
        // backend tivesse recebido a requisição.
        direct.waitUntilBackendReceiving().then(
          () => {
            if (settled) return;
            abortInitiated = true;
            uploadRequest.destroy();
          },
          (error) => {
            finish(error);
            uploadRequest.destroy();
          },
        );
      });
    });
  });
}

async function listAttachments(api, session, documentId) {
  const requestApi = session.api || api;
  const response = await requestApi.get(
    API_ORIGIN + '/dds/' + encodeURIComponent(documentId) + '/videos',
    { headers: session.headers, timeout: 20_000 },
  );
  expectStatus(response, [200], 'video_attachment_list');
  const attachments = await jsonOrNull(response);
  if (!Array.isArray(attachments)) throw new Error('video_attachment_list_shape_invalid');
  return attachments;
}

function exposesStorageLocator(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(exposesStorageLocator);
  return Object.entries(value).some(([key, entry]) => {
    if (
      /^(?:url|storage_url|storage_key|object_key|bucket)$/i.test(key) &&
      typeof entry === 'string' &&
      entry.length > 0
    ) {
      return true;
    }
    return exposesStorageLocator(entry);
  });
}

async function verifyStoredVideo(api, session, documentId, expectedSize, expectedHash) {
  const requestApi = session.api || api;
  const attachments = await listAttachments(api, session, documentId);
  if (attachments.length !== 1) throw new Error('video_attachment_persistence_mismatch');
  const attachment = attachments[0];
  if (
    typeof attachment.id !== 'string' ||
    Number(attachment.size_bytes) !== expectedSize ||
    attachment.file_hash !== expectedHash
  ) {
    throw new Error('video_attachment_metadata_mismatch');
  }

  const accessResponse = await requestApi.get(
    API_ORIGIN +
      '/dds/' +
      encodeURIComponent(documentId) +
      '/videos/' +
      encodeURIComponent(attachment.id) +
      '/access',
    { headers: session.headers, timeout: 20_000 },
  );
  expectStatus(accessResponse, [200], 'video_attachment_access');
  const access = await jsonOrNull(accessResponse);
  if (typeof access?.url !== 'string' || access.availability !== 'ready') {
    throw new Error('video_attachment_storage_access_unavailable');
  }

  let signedUrl;
  try {
    signedUrl = new URL(access.url);
  } catch {
    throw new Error('video_attachment_storage_url_invalid');
  }
  if (signedUrl.origin !== STORAGE_ORIGIN) {
    throw new Error('video_attachment_storage_destination_not_local');
  }

  let download;
  try {
    download = await api.get(access.url, { timeout: 30_000, maxRedirects: 0 });
  } catch {
    throw new Error('video_attachment_storage_download_transport_failed');
  }
  expectStatus(download, [200], 'video_attachment_storage_download');
  const bytes = await download.body();
  if (
    bytes.length !== expectedSize ||
    createHash('sha256').update(bytes).digest('hex') !== expectedHash
  ) {
    throw new Error('video_attachment_storage_integrity_mismatch');
  }
  return attachment.id;
}

async function deleteAttachment(api, session, documentId, attachmentId) {
  const requestApi = session.api || api;
  const response = await requestApi.delete(
    API_ORIGIN +
      '/dds/' +
      encodeURIComponent(documentId) +
      '/videos/' +
      encodeURIComponent(attachmentId),
    { headers: session.headers, timeout: 30_000 },
  );
  expectStatus(response, [200], 'synthetic_video_cleanup');
}

async function collectApiMetrics(containerId) {
  let stdout;
  try {
    ({ stdout } = await execFileAsync(
      'docker',
      ['exec', containerId, 'node', METRICS_SCRIPT],
      { timeout: 5_000, windowsHide: true, maxBuffer: 1024 * 1024 },
    ));
  } catch (error) {
    const stderr =
      error && typeof error === 'object' && 'stderr' in error
        ? error.stderr
        : '';
    throw new Error('metrics_' + classifyMetricsFailure(stderr));
  }
  const metrics = JSON.parse(stdout);
  for (const name of [
    'processRssBytes',
    'cgroupCurrentBytes',
    'cgroupFileCacheBytes',
    'tempFileCount',
    'tempFileBytes',
  ]) {
    if (!Number.isFinite(metrics[name]) || metrics[name] < 0) {
      throw new Error('backend_metrics_invalid');
    }
  }
  return metrics;
}

async function summarizeStorage(containerId) {
  const { stdout } = await execFileAsync(
    'docker',
    ['exec', containerId, 'node', STORAGE_SUMMARY_SCRIPT],
    { timeout: 15_000, windowsHide: true, maxBuffer: 1024 * 1024 },
  );
  const summary = JSON.parse(stdout);
  if (
    !Number.isInteger(summary.objectCount) ||
    !Number.isFinite(summary.totalBytes) ||
    typeof summary.manifestSha256 !== 'string'
  ) {
    throw new Error('storage_summary_invalid');
  }
  return summary;
}

async function inspectContainer(containerId) {
  const { stdout } = await execFileAsync(
    'docker',
    ['inspect', '--format', '{{.State.Status}}|{{.RestartCount}}|{{.State.OOMKilled}}', containerId],
    { timeout: 5_000, windowsHide: true, maxBuffer: 1024 * 1024 },
  );
  const [state, restartCount, oomKilled] = stdout.trim().split('|');
  return {
    state,
    restartCount: Number(restartCount),
    oomKilled: oomKilled === 'true',
  };
}

async function countUnhandledRejections(containerId) {
  const { stdout } = await execFileAsync(
    'docker',
    ['logs', containerId],
    { timeout: 10_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
  return (stdout.match(/unhandledpromise|unhandledrejection/gi) || []).length;
}

async function s3MockRequest(containerId, action) {
  await execFileAsync(
    'docker',
    [action, containerId],
    { timeout: 10_000, windowsHide: true, maxBuffer: 1024 * 1024 },
  );
}

async function waitForS3Mock(api) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await api.get(STORAGE_ORIGIN + '/favicon.ico', { timeout: 3_000 });
      if (response.status() === 200) return;
    } catch {
      // The disposable storage container is allowed up to 30 seconds to restart.
    }
    await delay(500);
  }
  throw new Error('disposable_s3mock_did_not_restart');
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

function assertTempClean(metrics, label) {
  if (metrics.tempFileCount !== 0 || metrics.tempFileBytes !== 0) {
    throw new Error(label + '_temporary_upload_cleanup_failed');
  }
}

// Conexões estabelecidas na porta 3001 da API e KiB recebidos que ela ainda não
// leu, para o motivo da falha dizer se a requisição chegou ao processo.
async function apiSocketDiagnostics(containerId) {
  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['exec', containerId, 'sh', '-c', 'cat /proc/net/tcp /proc/net/tcp6 2>/dev/null; true'],
      { timeout: 5_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    );
    let established = 0;
    let unread = 0;
    for (const line of stdout.split('\n')) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 5 || fields[3] !== '01' || !/:0BB9$/i.test(fields[1])) continue;
      established += 1;
      unread += Number.parseInt(fields[4].split(':')[1], 16) || 0;
    }
    return 'est_' + established + '_unread_kib_' + Math.round(unread / 1024);
  } catch {
    return 'sockets_unavailable';
  }
}

// O cookie de CSRF que o contexto do Playwright guarda desde o login; sem ele
// a API recusaria o POST antes do upload começar.
async function csrfCookieHeader(session) {
  const state = await session.api.storageState();
  const csrf = state.cookies.find((cookie) => cookie.name === 'csrf-token');
  if (!csrf) throw new Error('client_abort_csrf_cookie_missing');
  return 'csrf-token=' + csrf.value;
}

async function apiDirectOriginOf(containerId) {
  const { stdout } = await execFileAsync(
    'docker',
    ['inspect', '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}', containerId],
    { timeout: 5_000, windowsHide: true, maxBuffer: 1024 * 1024 },
  );
  const address = stdout.trim().split(/\s+/).find((value) => net.isIPv4(value));
  if (!address) throw new Error('client_abort_api_address_unavailable');
  return 'http://' + address + ':3001';
}

// O limite por empresa conta em janelas fixas do relógio
// (ratelimit:<empresa>:<escopo>:minute:<floor(agora/60s)>). Se a sequência
// cruzar a virada do minuto, o contador zera no meio e a 11ª requisição passa
// sem que o limite tenha falhado. Começa logo depois de uma virada.
async function waitForFreshMinuteWindow(minimumRemainingMs) {
  const remainingMs = 60_000 - (Date.now() % 60_000);
  if (remainingMs < minimumRemainingMs) await delay(remainingMs + 500);
  return Math.floor(Date.now() / 60_000);
}

async function waitForBackendUpload(containerId) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if ((await collectApiMetrics(containerId)).tempFileCount > 0) return;
    await delay(150);
  }
  throw new Error(
    'client_abort_backend_not_reached_' + (await apiSocketDiagnostics(containerId)),
  );
}

async function waitForTempClean(containerId, label) {
  const deadline = Date.now() + 10_000;
  let metrics = await collectApiMetrics(containerId);
  while ((metrics.tempFileCount !== 0 || metrics.tempFileBytes !== 0) && Date.now() < deadline) {
    await delay(250);
    metrics = await collectApiMetrics(containerId);
  }
  assertTempClean(metrics, label);
}

function sameStorageSummary(left, right) {
  return (
    left.objectCount === right.objectCount &&
    left.totalBytes === right.totalBytes &&
    left.manifestSha256 === right.manifestSha256
  );
}

async function writeReport(result) {
  const directory = process.env.MODULE_REPORT_DIR;
  if (!directory) throw new Error('MODULE_REPORT_DIR is required.');
  await mkdir(directory, { recursive: true });

  const report = {
    id: 'DDS-DOS-001',
    status: result.status,
    concurrentUploads: CONCURRENT_UPLOADS,
    expectedConcurrentAcceptances: CONCURRENT_UPLOADS,
    payloadBytesEach: MAX_FILE_BYTES,
    concurrentResponseStatuses: result.concurrentResponseStatuses ?? [],
    attachmentTenantIsolation: result.attachmentTenantIsolation ?? null,
    clientAbortCleanupVerified: result.clientAbortCleanupVerified === true,
    acceptedAndPersisted: result.acceptedAndPersisted ?? 0,
    integrityChecks: result.integrityChecks ?? 0,
    oversizedPayloadStatus: result.oversizedPayloadStatus ?? null,
    rateLimitStatuses: result.rateLimitStatuses ?? [],
    failureInducedStatus: result.failureInducedStatus ?? null,
    processRssBytes: result.processRssBytes ?? null,
    processRssDeltaBytes: result.processRssDeltaBytes ?? null,
    processRssDeltaLimitBytes: MEMORY_DELTA_LIMIT_BYTES,
    containerCgroupBytes: result.containerCgroupBytes ?? null,
    containerFileCacheBytes: result.containerFileCacheBytes ?? null,
    tempFiles: result.tempFiles ?? null,
    backendRestartCountBefore: result.backendBefore?.restartCount ?? null,
    backendRestartCountAfter: result.backendAfter?.restartCount ?? null,
    unhandledRejectionsBefore: result.unhandledRejectionsBefore ?? null,
    unhandledRejectionsAfter: result.unhandledRejectionsAfter ?? null,
    cleanupFailures: result.cleanupFailures ?? 0,
    failureClass: result.failureClass ?? null,
    failureStage:
      result.status === 'PASS' ? null : sanitizeFailureStage(result.failureStage),
    errorType: result.errorType ?? null,
    errorCode: result.errorCode ?? null,
    errorReasonCode: result.errorReasonCode ?? null,
  };
  const mib = (bytes) => (bytes / (1024 * 1024)).toFixed(1);
  const rss = report.processRssBytes;
  const cgroup = report.containerCgroupBytes;
  const cache = report.containerFileCacheBytes;
  const markdown =
    '# DDS-DOS-001\n\n' +
    'Status: **' + report.status + '**\n\n' +
    '- Concurrent uploads accepted, persisted and integrity-checked: ' +
    report.acceptedAndPersisted + '/' + report.expectedConcurrentAcceptances + '\n' +
    '- Concurrent upload HTTP statuses: ' + report.concurrentResponseStatuses.join(', ') + '\n' +
    '- Oversized payload rejection: HTTP ' + (report.oversizedPayloadStatus ?? 'unavailable') + '\n' +
    '- Rate-limit responses: ' + report.rateLimitStatuses.join(', ') + '\n' +
    '- Induced storage failure response: HTTP ' + (report.failureInducedStatus ?? 'unavailable') + '\n' +
    '- Cross-tenant attachment list/access/delete checks: ' +
    (report.attachmentTenantIsolation
      ? [
          report.attachmentTenantIsolation.listStatus,
          report.attachmentTenantIsolation.accessStatus,
          report.attachmentTenantIsolation.deleteStatus,
        ].join('/') +
        '; retained object integrity: ' +
        (report.attachmentTenantIsolation.retainedAndIntegrityVerified ? 'verified' : 'failed')
      : 'not run') + '\n' +
    '- Interrupted client upload cleanup: ' +
    (report.clientAbortCleanupVerified ? 'verified' : 'not verified') + '\n' +
    '- Cleanup failures: ' + report.cleanupFailures + '\n' +
    '- Failure stage: ' + (report.failureStage ?? 'none') + '\n' +
    '- Backend process RSS (Linux /proc VmRSS; baseline / peak / after): ' +
    (rss ? [rss.baseline, rss.peak, rss.after].map(mib).join(' / ') + ' MiB' : 'unavailable') + '\n' +
    '- Process RSS delta (peak minus baseline): ' +
    (report.processRssDeltaBytes === null ? 'unavailable' : mib(report.processRssDeltaBytes) + ' MiB') +
    ' (limit 300 MiB)\n' +
    '- Container cgroup memory.current (baseline / peak / after): ' +
    (cgroup ? [cgroup.baseline, cgroup.peak, cgroup.after].map(mib).join(' / ') + ' MiB' : 'unavailable') +
    ' (includes cgroup-accounted file cache)\n' +
    '- Container cgroup file cache (baseline / peak / after): ' +
    (cache ? [cache.baseline, cache.peak, cache.after].map(mib).join(' / ') + ' MiB' : 'unavailable') + '\n' +
    '- Temporary upload files (before / during peak / after): ' +
    (report.tempFiles
      ? report.tempFiles.before.fileCount + '/' + report.tempFiles.duringPeak.fileCount + '/' +
        report.tempFiles.after.fileCount + ' files; ' +
        report.tempFiles.before.bytes + '/' + report.tempFiles.duringPeak.bytes + '/' +
        report.tempFiles.after.bytes + ' bytes'
      : 'unavailable') + '\n' +
    '- Backend restarts: ' +
    (report.backendRestartCountBefore === null
      ? 'unavailable'
      : report.backendRestartCountBefore + ' → ' + report.backendRestartCountAfter) + '\n';

  await writeFile(
    path.join(directory, 'dds-dos-001.json'),
    JSON.stringify(report, null, 2) + '\n',
    { encoding: 'utf8', mode: 0o600 },
  );
  await writeFile(path.join(directory, 'dds-dos-001.md'), markdown, {
    encoding: 'utf8',
    mode: 0o600,
  });
  return report;
}

async function main() {
  const runtime = readRuntimeEnv(process.env.SGS_CI_ENV_FILE);
  const apiContainerId = process.env.SGS_MODULE_API_CONTAINER_ID || '';
  const s3MockContainerId = process.env.SGS_MODULE_S3MOCK_CONTAINER_ID || '';
  if (!/^[0-9a-f]{12,64}$/.test(apiContainerId)) {
    throw new Error('Disposable API container ID is unavailable.');
  }
  if (!/^[0-9a-f]{12,64}$/.test(s3MockContainerId)) {
    throw new Error('Disposable S3Mock container ID is unavailable.');
  }

  const api = await request.newContext({
    extraHTTPHeaders: { origin: APP_ORIGIN },
    timeout: 60_000,
  });
  const sessionApis = [];

  const result = {
    status: 'FAIL',
    failureClass: 'setup_failed',
    failureStage: 'runner_setup',
    concurrentResponseStatuses: [],
    rateLimitStatuses: [],
    acceptedAndPersisted: 0,
    integrityChecks: 0,
    documentIds: [],
    attachments: [],
    attachmentTenantIsolation: null,
    clientAbortCleanupVerified: false,
    api: null,
    storage: null,
    metricsBefore: [],
    metricsDuring: [],
    metricsAfter: [],
    initialTempFiles: null,
    peakTempFiles: null,
    backendBefore: null,
    backendAfter: null,
    unhandledRejectionsBefore: null,
    unhandledRejectionsAfter: null,
    cleanupFailures: 0,
    s3MockStopped: false,
  };
  let sampling = false;
  let samplingTask;
  let samplingError = false;
  let initialStorage = null;

  try {
    result.failureStage = 'api_readiness';
    const ready = await api.get(API_ORIGIN + '/health/ready', { timeout: 10_000 });
    expectStatus(ready, [200], 'api_readiness');

    result.failureStage = 'tenant_a_login';
    const tenantAApi = await request.newContext({
      extraHTTPHeaders: { origin: APP_ORIGIN },
      timeout: 60_000,
    });
    sessionApis.push(tenantAApi);
    const tenantA = await loginSynthetic(
      tenantAApi,
      runtime.LOADTEST_TST_A_CPF,
      runtime.LOADTEST_TST_A_PASSWORD,
      'synthetic_tst_a',
    );
    result.failureStage = 'tenant_b_login';
    const tenantBApi = await request.newContext({
      extraHTTPHeaders: { origin: APP_ORIGIN },
      timeout: 60_000,
    });
    sessionApis.push(tenantBApi);
    const tenantB = await loginSynthetic(
      tenantBApi,
      runtime.LOADTEST_TST_B_CPF,
      runtime.LOADTEST_TST_B_PASSWORD,
      'synthetic_tst_b',
    );

    result.failureStage = 'video_fixture';
    const fixture = await readFile(path.join(__dirname, 'fixtures', 'sgs-functional-video.mp4'));
    if (fixture.length < 8 || fixture.subarray(4, 8).toString('ascii') !== 'ftyp') {
      throw new Error('synthetic_video_fixture_invalid');
    }
    const expectedHash = createHash('sha256').update(
      Buffer.concat([fixture, Buffer.alloc(MAX_FILE_BYTES - fixture.length)]),
    ).digest('hex');
    const concurrentVideo = Buffer.alloc(MAX_FILE_BYTES);
    fixture.copy(concurrentVideo);
    const tooLargeVideo = Buffer.alloc(MAX_FILE_BYTES + 2);
    fixture.copy(tooLargeVideo);

    result.failureStage = 'backend_preflight';
    result.backendBefore = await inspectContainer(apiContainerId);
    if (
      result.backendBefore.state !== 'running' ||
      result.backendBefore.oomKilled ||
      result.backendBefore.restartCount !== 0
    ) {
      throw new Error('backend_not_stable_before_test');
    }
    result.unhandledRejectionsBefore = await countUnhandledRejections(apiContainerId);
    if (result.unhandledRejectionsBefore !== 0) {
      throw new Error('backend_unhandled_rejection_present_before_test');
    }
    result.failureStage = 'metrics_preflight';
    result.initialTempFiles = await collectApiMetrics(apiContainerId);
    assertTempClean(result.initialTempFiles, 'initial');
    result.failureStage = 'storage_preflight';
    initialStorage = await summarizeStorage(apiContainerId);

    result.failureClass = 'concurrent_upload_contract';
    result.failureStage = 'concurrent_dds_setup';
    const concurrentDocuments = [];
    for (let index = 0; index < CONCURRENT_UPLOADS; index += 1) {
      const id = await createSyntheticDds(
        api,
        tenantA,
        runtime,
        'concorrente ' + (index + 1),
        'A',
      );
      result.documentIds.push({ id, session: tenantA });
      concurrentDocuments.push(id);
    }

    for (let index = 0; index < 3; index += 1) {
      result.metricsBefore.push(await collectApiMetrics(apiContainerId));
      if (index < 2) await delay(300);
    }
    const processRssBaseline = median(result.metricsBefore.map((sample) => sample.processRssBytes));
    const cgroupBaseline = median(result.metricsBefore.map((sample) => sample.cgroupCurrentBytes));
    const cacheBaseline = median(result.metricsBefore.map((sample) => sample.cgroupFileCacheBytes));

    sampling = true;
    samplingTask = (async () => {
      while (sampling) {
        try {
          result.metricsDuring.push(await collectApiMetrics(apiContainerId));
        } catch {
          samplingError = true;
          sampling = false;
          break;
        }
        if (sampling) await delay(500);
      }
    })();

    result.failureStage = 'concurrent_uploads';
    const concurrentResponses = await Promise.all(
      concurrentDocuments.map((documentId, index) =>
        uploadVideo(
          api,
          tenantA,
          documentId,
          'synthetic-dds-video-' + (index + 1) + '.mp4',
          concurrentVideo,
          5 * 60 * 1000,
        ),
      ),
    );
    result.concurrentResponseStatuses = concurrentResponses.map((response) => response.status());
    const concurrentContract = evaluateConcurrentUploadStatuses(
      result.concurrentResponseStatuses,
      CONCURRENT_UPLOADS,
    );
    if (!concurrentContract.passed) {
      throw new Error('concurrent_upload_threshold_not_met');
    }

    for (const documentId of concurrentDocuments) {
      result.failureStage = 'concurrent_integrity';
      const attachmentId = await verifyStoredVideo(
        api,
        tenantA,
        documentId,
        MAX_FILE_BYTES,
        expectedHash,
      );
      result.attachments.push({ documentId, attachmentId, session: tenantA });
      result.acceptedAndPersisted += 1;
      result.integrityChecks += 1;
    }
    result.failureStage = 'cross_tenant_attachment_isolation';
    const protectedAttachment = result.attachments[0];
    const crossTenantAttachmentList = await tenantB.api.get(
      API_ORIGIN +
        '/dds/' +
        encodeURIComponent(protectedAttachment.documentId) +
        '/videos',
      { headers: tenantB.headers, timeout: 20_000 },
    );
    expectStatus(
      crossTenantAttachmentList,
      [403, 404],
      'cross_tenant_attachment_list',
    );
    const crossTenantAttachmentAccess = await tenantB.api.get(
      API_ORIGIN +
        '/dds/' +
        encodeURIComponent(protectedAttachment.documentId) +
        '/videos/' +
        encodeURIComponent(protectedAttachment.attachmentId) +
        '/access',
      { headers: tenantB.headers, timeout: 20_000 },
    );
    expectStatus(
      crossTenantAttachmentAccess,
      [403, 404],
      'cross_tenant_attachment_access',
    );
    if (exposesStorageLocator(await jsonOrNull(crossTenantAttachmentAccess))) {
      throw new Error('cross_tenant_attachment_storage_locator_exposed');
    }
    const crossTenantAttachmentDelete = await tenantB.api.delete(
      API_ORIGIN +
        '/dds/' +
        encodeURIComponent(protectedAttachment.documentId) +
        '/videos/' +
        encodeURIComponent(protectedAttachment.attachmentId),
      { headers: tenantB.headers, timeout: 20_000 },
    );
    expectStatus(
      crossTenantAttachmentDelete,
      [403, 404],
      'cross_tenant_attachment_delete',
    );
    const retainedAttachmentId = await verifyStoredVideo(
      api,
      tenantA,
      protectedAttachment.documentId,
      MAX_FILE_BYTES,
      expectedHash,
    );
    result.attachmentTenantIsolation = {
      listStatus: crossTenantAttachmentList.status(),
      accessStatus: crossTenantAttachmentAccess.status(),
      deleteStatus: crossTenantAttachmentDelete.status(),
      retainedAndIntegrityVerified:
        retainedAttachmentId === protectedAttachment.attachmentId,
    };
    if (!result.attachmentTenantIsolation.retainedAndIntegrityVerified) {
      throw new Error('cross_tenant_attachment_mutation_detected');
    }
    const afterConcurrentStorage = await summarizeStorage(apiContainerId);
    if (
      afterConcurrentStorage.objectCount - initialStorage.objectCount !== CONCURRENT_UPLOADS ||
      afterConcurrentStorage.totalBytes - initialStorage.totalBytes !==
        CONCURRENT_UPLOADS * MAX_FILE_BYTES
    ) {
      throw new Error('concurrent_storage_object_count_or_size_mismatch');
    }

    for (const attachment of result.attachments) {
      result.failureStage = 'concurrent_cleanup';
      await deleteAttachment(
        api,
        attachment.session,
        attachment.documentId,
        attachment.attachmentId,
      );
    }
    result.attachments = [];
    if (!sameStorageSummary(await summarizeStorage(apiContainerId), initialStorage)) {
      throw new Error('concurrent_storage_cleanup_mismatch');
    }
    assertTempClean(await collectApiMetrics(apiContainerId), 'concurrent');

    result.failureClass = 'client_aborted_upload';
    result.failureStage = 'client_upload_abort';
    const abortedUploadDocument = await createSyntheticDds(
      api,
      tenantA,
      runtime,
      'upload interrompido pelo cliente',
      'A',
    );
    result.documentIds.push({ id: abortedUploadDocument, session: tenantA });
    const storageBeforeAbort = await summarizeStorage(apiContainerId);
    const metricsBeforeAbort = await collectApiMetrics(apiContainerId);
    assertTempClean(metricsBeforeAbort, 'before_client_abort');
    await abortVideoUpload(tenantA, abortedUploadDocument, concurrentVideo, {
      origin: await apiDirectOriginOf(apiContainerId),
      cookie: await csrfCookieHeader(tenantA),
      waitUntilBackendReceiving: () => waitForBackendUpload(apiContainerId),
    });
    await waitForTempClean(apiContainerId, 'after_client_abort');
    const abortedAttachments = await listAttachments(
      api,
      tenantA,
      abortedUploadDocument,
    );
    if (abortedAttachments.length !== 0) {
      throw new Error('client_aborted_upload_created_attachment');
    }
    if (!sameStorageSummary(await summarizeStorage(apiContainerId), storageBeforeAbort)) {
      throw new Error('client_aborted_upload_created_storage_object');
    }
    result.clientAbortCleanupVerified = true;

    result.failureClass = 'oversized_payload_rejection';
    result.failureStage = 'oversized_upload';
    const tooLargeDocument = await createSyntheticDds(
      api,
      tenantA,
      runtime,
      'rejeição de tamanho',
      'A',
    );
    result.documentIds.push({ id: tooLargeDocument, session: tenantA });
    const storageBeforeOversize = await summarizeStorage(apiContainerId);
    const tooLargeResponse = await uploadVideo(
      api,
      tenantA,
      tooLargeDocument,
      'synthetic-dds-video-oversized.mp4',
      tooLargeVideo,
    );
    result.oversizedPayloadStatus = tooLargeResponse.status();
    expectStatus(tooLargeResponse, [400, 413], 'oversized_payload');
    if ((await listAttachments(api, tenantA, tooLargeDocument)).length !== 0) {
      throw new Error('oversized_payload_created_database_attachment');
    }
    if (!sameStorageSummary(await summarizeStorage(apiContainerId), storageBeforeOversize)) {
      throw new Error('oversized_payload_created_storage_object');
    }
    assertTempClean(await collectApiMetrics(apiContainerId), 'oversized');

    result.failureClass = 'tenant_rate_limit';
    result.failureStage = 'tenant_rate_limit';
    const rateLimitDocument = await createSyntheticDds(
      api,
      tenantB,
      runtime,
      'rate limit',
      'B',
    );
    result.documentIds.push({ id: rateLimitDocument, session: tenantB });
    const rateLimitStorageBefore = await summarizeStorage(apiContainerId);
    const rateLimitWindow = await waitForFreshMinuteWindow(40_000);
    const allowedRateLimitResponses = await Promise.all(
      Array.from({ length: RATE_LIMIT_PER_MINUTE }, (_, index) =>
        uploadVideo(
          api,
          tenantB,
          rateLimitDocument,
          'synthetic-rate-limit-' + (index + 1) + '.mp4',
          fixture,
        ),
      ),
    );
    const allowedRateLimitStatuses = allowedRateLimitResponses.map((response) =>
      response.status(),
    );
    if (allowedRateLimitStatuses.some((status) => status !== 201)) {
      result.rateLimitStatuses = allowedRateLimitStatuses;
      throw new Error('tenant_rate_limit_allowed_request_rejected');
    }
    const storageAfterAllowedRateLimit = await summarizeStorage(apiContainerId);
    if (Math.floor(Date.now() / 60_000) !== rateLimitWindow) {
      throw new Error('tenant_rate_limit_window_crossed');
    }
    const limitedResponse = await uploadVideo(
      api,
      tenantB,
      rateLimitDocument,
      'synthetic-rate-limit-blocked.mp4',
      fixture,
    );
    result.rateLimitStatuses = [...allowedRateLimitStatuses, limitedResponse.status()];
    const rateLimitContract = evaluateRateLimitStatuses(
      result.rateLimitStatuses,
      RATE_LIMIT_PER_MINUTE,
    );
    if (!rateLimitContract.passed) {
      throw new Error('tenant_rate_limit_contract_not_met');
    }
    const rateLimitAttachments = await listAttachments(api, tenantB, rateLimitDocument);
    if (rateLimitAttachments.length !== RATE_LIMIT_PER_MINUTE) {
      throw new Error('rate_limited_request_created_database_attachment');
    }
    for (const attachment of rateLimitAttachments) {
      result.attachments.push({
        documentId: rateLimitDocument,
        attachmentId: attachment.id,
        session: tenantB,
      });
    }
    const rateLimitStorageAfter = await summarizeStorage(apiContainerId);
    if (
      rateLimitStorageAfter.objectCount - rateLimitStorageBefore.objectCount !==
        RATE_LIMIT_PER_MINUTE ||
      rateLimitStorageAfter.totalBytes - rateLimitStorageBefore.totalBytes !==
        RATE_LIMIT_PER_MINUTE * fixture.length
    ) {
      throw new Error('rate_limit_storage_object_count_or_size_mismatch');
    }
    if (!sameStorageSummary(rateLimitStorageAfter, storageAfterAllowedRateLimit)) {
      throw new Error('rate_limited_request_created_storage_object');
    }
    for (const attachment of result.attachments.filter(
      (item) => item.documentId === rateLimitDocument,
    )) {
      await deleteAttachment(api, attachment.session, attachment.documentId, attachment.attachmentId);
    }
    result.attachments = result.attachments.filter(
      (item) => item.documentId !== rateLimitDocument,
    );
    if (!sameStorageSummary(await summarizeStorage(apiContainerId), rateLimitStorageBefore)) {
      throw new Error('rate_limit_storage_cleanup_mismatch');
    }
    assertTempClean(await collectApiMetrics(apiContainerId), 'rate_limit');
    result.failureClass = 'induced_storage_failure';
    result.failureStage = 'storage_recovery';
    const failureDocument = await createSyntheticDds(
      api,
      tenantA,
      runtime,
      'falha de storage',
      'A',
    );
    result.documentIds.push({ id: failureDocument, session: tenantA });
    const storageBeforeFailure = await summarizeStorage(apiContainerId);
    const tempBeforeFailure = await collectApiMetrics(apiContainerId);
    await s3MockRequest(s3MockContainerId, 'stop');
    result.s3MockStopped = true;
    try {
      const failureResponse = await uploadVideo(
        api,
        tenantA,
        failureDocument,
        'synthetic-storage-failure.mp4',
        fixture,
        45_000,
      );
      result.failureInducedStatus = failureResponse.status();
      if (failureResponse.status() < 500 || failureResponse.status() > 599) {
        throw new Error('induced_storage_failure_not_reported_as_server_error');
      }
    } finally {
      await s3MockRequest(s3MockContainerId, 'start');
      result.s3MockStopped = false;
    }
    await waitForS3Mock(api);
    const recovered = await api.get(API_ORIGIN + '/health/ready', { timeout: 10_000 });
    expectStatus(recovered, [200], 'api_recovery_after_storage_failure');
    if ((await listAttachments(api, tenantA, failureDocument)).length !== 0) {
      throw new Error('induced_storage_failure_created_database_attachment');
    }
    if (!sameStorageSummary(await summarizeStorage(apiContainerId), storageBeforeFailure)) {
      throw new Error('induced_storage_failure_created_storage_object');
    }
    const tempAfterFailure = await collectApiMetrics(apiContainerId);
    assertTempClean(tempAfterFailure, 'induced_failure');

    sampling = false;
    await samplingTask;
    if (samplingError) throw new Error('backend_metrics_sampling_failed');
    if (result.metricsDuring.length < 3) throw new Error('backend_memory_samples_insufficient');

    const peakProcessRss = Math.max(
      ...result.metricsDuring.map((sample) => sample.processRssBytes),
    );
    const peakCgroup = Math.max(
      ...result.metricsDuring.map((sample) => sample.cgroupCurrentBytes),
    );
    const peakCache = Math.max(
      ...result.metricsDuring.map((sample) => sample.cgroupFileCacheBytes),
    );
    result.metricsAfter = [];
    result.failureStage = 'final_metrics';
    for (let index = 0; index < 3; index += 1) {
      await delay(index === 0 ? 1000 : 250);
      result.metricsAfter.push(await collectApiMetrics(apiContainerId));
    }

    result.backendAfter = await inspectContainer(apiContainerId);
    result.unhandledRejectionsAfter = await countUnhandledRejections(apiContainerId);
    if (
      result.backendAfter.state !== 'running' ||
      result.backendAfter.oomKilled ||
      result.backendAfter.restartCount !== result.backendBefore.restartCount
    ) {
      throw new Error('backend_crash_or_restart_detected');
    }
    if (result.unhandledRejectionsAfter !== result.unhandledRejectionsBefore) {
      throw new Error('backend_unhandled_rejection_detected');
    }

    const processRssAfter = median(
      result.metricsAfter.map((sample) => sample.processRssBytes),
    );
    const cgroupAfter = median(
      result.metricsAfter.map((sample) => sample.cgroupCurrentBytes),
    );
    const cacheAfter = median(
      result.metricsAfter.map((sample) => sample.cgroupFileCacheBytes),
    );
    const processRssDelta = processRssDeltaBytes(processRssBaseline, peakProcessRss);
    if (processRssDelta > MEMORY_DELTA_LIMIT_BYTES) {
      throw new Error('backend_process_rss_delta_over_300_mib');
    }
    assertTempClean(result.metricsAfter.at(-1), 'after_test');

    result.processRssBytes = {
      baseline: processRssBaseline,
      peak: peakProcessRss,
      after: processRssAfter,
    };
    result.processRssDeltaBytes = processRssDelta;
    result.containerCgroupBytes = {
      baseline: cgroupBaseline,
      peak: peakCgroup,
      after: cgroupAfter,
    };
    result.containerFileCacheBytes = {
      baseline: cacheBaseline,
      peak: peakCache,
      after: cacheAfter,
    };
    result.tempFiles = {
      before: {
        fileCount: result.initialTempFiles.tempFileCount,
        bytes: result.initialTempFiles.tempFileBytes,
      },
      duringPeak: {
        fileCount: Math.max(...result.metricsDuring.map((sample) => sample.tempFileCount)),
        bytes: Math.max(...result.metricsDuring.map((sample) => sample.tempFileBytes)),
      },
      after: {
        fileCount: result.metricsAfter.at(-1).tempFileCount,
        bytes: result.metricsAfter.at(-1).tempFileBytes,
      },
    };
    result.failureClass = null;
    result.status = 'PASS';
  } catch (error) {
    result.status = 'FAIL';
    Object.assign(result, sanitizedFailureDetails(error));
  } finally {
    sampling = false;
    if (samplingTask) {
      try {
        await samplingTask;
      } catch {
        samplingError = true;
      }
    }
    if (result.s3MockStopped) {
      await s3MockRequest(s3MockContainerId, 'start').catch(() => undefined);
      result.s3MockStopped = false;
      await waitForS3Mock(api).catch(() => undefined);
    }
    const attachmentsToDelete = new Map();
    for (const attachment of result.attachments) {
      attachmentsToDelete.set(
        attachment.documentId + ':' + attachment.attachmentId,
        attachment,
      );
    }
    for (const document of result.documentIds) {
      try {
        const attachments = await listAttachments(api, document.session, document.id);
        for (const attachment of attachments) {
          if (typeof attachment?.id !== 'string') continue;
          attachmentsToDelete.set(
            document.id + ':' + attachment.id,
            {
              documentId: document.id,
              attachmentId: attachment.id,
              session: document.session,
            },
          );
        }
      } catch {
        result.cleanupFailures += 1;
      }
    }
    for (const attachment of attachmentsToDelete.values()) {
      try {
        await deleteAttachment(
          api,
          attachment.session,
          attachment.documentId,
          attachment.attachmentId,
        );
      } catch {
        result.cleanupFailures += 1;
      }
    }
    for (const document of result.documentIds) {
      try {
        const response = await document.session.api.delete(
          API_ORIGIN + '/dds/' + encodeURIComponent(document.id),
          {
          headers: document.session.headers,
          timeout: 20_000,
          },
        );
        expectStatus(response, [200, 204], 'synthetic_dds_cleanup');
      } catch {
        result.cleanupFailures += 1;
      }
    }
    if (initialStorage) {
      try {
        if (!sameStorageSummary(await summarizeStorage(apiContainerId), initialStorage)) {
          result.cleanupFailures += 1;
        }
      } catch {
        result.cleanupFailures += 1;
      }
    }
    for (const sessionApi of sessionApis) await sessionApi.dispose();
    await api.dispose();
  }

  if (result.cleanupFailures > 0 || samplingError) {
    result.status = 'FAIL';
    result.failureClass =
      result.failureClass || (samplingError ? 'memory_sampling_failed' : 'cleanup_failed');
  }
  const report = await writeReport(result);
  console.log(
    'DDS-DOS-001 ' +
      report.status +
      ' concurrent_accepted=' +
      report.acceptedAndPersisted +
      '/' +
      CONCURRENT_UPLOADS +
      ' concurrent_http=' +
      report.concurrentResponseStatuses.join(',') +
      ' oversized_http=' +
      (report.oversizedPayloadStatus ?? 'NA') +
      ' rate_limit=' +
      report.rateLimitStatuses.join(',') +
      ' failure_http=' +
      (report.failureInducedStatus ?? 'NA') +
      ' cleanup_failures=' +
      report.cleanupFailures +
      ' rss_delta_mib=' +
      (report.processRssDeltaBytes === null
        ? 'NA'
        : (report.processRssDeltaBytes / (1024 * 1024)).toFixed(1)) +
      ' failure_class=' +
      (report.failureClass ?? 'none') +
      ' failure_stage=' +
      (report.failureStage ?? 'none') +
      ' error_type=' +
      (report.errorType ?? 'NA') +
      ' error_code=' +
      (report.errorCode ?? 'NA') +
      ' reason=' +
      (report.errorReasonCode ?? 'NA'),
  );
  if (report.status !== 'PASS') process.exitCode = 1;
}

main().catch(async (error) => {
  try {
    const report = await writeReport({
      status: 'FAIL',
      failureClass: 'test_runner_error',
      failureStage: 'report_generation',
      ...sanitizedFailureDetails(error),
    });
    console.log('DDS-DOS-001 ' + report.status + ' failure_class=' + report.failureClass);
  } finally {
    process.exitCode = 1;
  }
});
