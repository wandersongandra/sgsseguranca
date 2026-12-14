const fs = require('node:fs');
const path = require('node:path');

const credentialPattern = new RegExp(
  String.raw`\b[\w-]*(?:token|secret|password|key|credential|authorization|session)[\w-]*["']?` +
    String.raw`\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s]+)`,
  'gi',
);
const cookiePattern = /\b[\w-]*cookie["']?\s*[:=]\s*[^\r\n]*/gi;
const moduleRouteFailureMarker = '[module-route-failures]';
const moduleRouteKeyPattern = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const refreshFailureKinds = [
  'origin_rejected',
  'csrf_missing',
  'csrf_mismatch',
  'refresh_token_missing',
  'refresh_token_invalid',
  'refresh_token_replayed',
  'identity_invalid',
  'tenant_context_changed',
  'context_binding_mismatch',
  'identity_context_unresolved',
  'rate_limited',
  'unauthorized_other',
  'forbidden_other',
  'server_error',
  'http_error_other',
];
const moduleRouteReasonPatterns = [
  /^navigation_missing$/,
  /^navigation_http_[1-5]\d{2}$/,
  /^auth_profile_missing$/,
  /^final_path_mismatch$/,
  /^page_errors_[1-9]\d{0,3}$/,
  /^api_error_statuses_(?:(?:-1|[1-5]\d{2})x[1-9]\d{0,5})(?:_(?:(?:-1|[1-5]\d{2})x[1-9]\d{0,5})){0,15}$/,
  /^route_exception$/,
  /^unclassified$/,
  /^ended_at_(?:login|other)$/,
  /^auth_(?:csrf|refresh|me)[1-5]\d{2}x[1-9]\d{0,3}(?:_(?:csrf|refresh|me)[1-5]\d{2}x[1-9]\d{0,3}){0,11}$/,
  new RegExp(`^refresh_(?:${refreshFailureKinds.join('|')})x[1-9]\\d{0,3}$`),
  /^profile_(?:named|named_any|unnamed)_(?:err|\d{1,2})$/,
  /^(?:headers|dialogs)_(?:err|\d{1,2})$/,
  /^profile_(?:after_wait|never)$/,
  /^dialog_(?:onboarding|site_selector|company_selector|ai_consent|sidebar|command_palette|other)$/,
];
const moduleAccessDiagnosticsMarker = '[module-access-diagnostics]';
// key=value facts only: counts, booleans, status summaries and step names.
const moduleAccessFactPatterns = {
  stage: /^[a-z_]{1,24}$/,
  usersGet: /^\d{1,4}$/,
  usersStatus: /^(?:none|[1-5]\d{2}x\d{1,4}(?:_[1-5]\d{2}x\d{1,4}){0,7})$/,
  usersSearchGet: /^\d{1,4}$/,
  usersSearchStatus: /^(?:none|[1-5]\d{2}x\d{1,4}(?:_[1-5]\d{2}x\d{1,4}){0,7})$/,
  lastSearchCount: /^-?\d{1,4}$/,
  searchValueLength: /^-?\d{1,4}$/,
  optionCount: /^-?\d{1,4}$/,
  errorToast: /^(?:true|false)$/,
  onSettings: /^(?:true|false)$/,
  onLogin: /^(?:true|false)$/,
  stepUpStatus: /^(?:none|[1-5]\d{2})$/,
  sitesNavMs: /^(?:-1|\d{1,6})$/,
  sitesHeadingMs: /^(?:-1|\d{1,6})$/,
  headingCount: /^(?:-1|\d{1,3})$/,
  mainHeadingCount: /^(?:-1|\d{1,3})$/,
  visibleHeadingCount: /^(?:-1|\d{1,3})$/,
  documentReadyState: /^(?:loading|interactive|complete|unavailable)$/,
  apiAuthMe: /^(?:none|(?:(?:[1-5]\d{2}|failure)x[1-9]\d{0,2})(?:_(?:(?:[1-5]\d{2}|failure)x[1-9]\d{0,2})){0,3})$/,
  apiAuthMeMaxMs: /^\d{1,6}$/,
  apiSites: /^(?:none|(?:(?:[1-5]\d{2}|failure)x[1-9]\d{0,2})(?:_(?:(?:[1-5]\d{2}|failure)x[1-9]\d{0,2})){0,3})$/,
  apiSitesMaxMs: /^\d{1,6}$/,
  apiOther: /^(?:none|(?:(?:[1-5]\d{2}|failure)x[1-9]\d{0,2})(?:_(?:(?:[1-5]\d{2}|failure)x[1-9]\d{0,2})){0,3})$/,
  apiOtherMaxMs: /^\d{1,6}$/,
  apiFailures: /^\d{1,3}$/,
  querySpoof:
    /^(?:companyId|tenantId|company_id)_[1-5]\d{2}_-?\d{1,3}_[01]_[01]_[01]_(?:not_denied|safe|unexpected_status|site_name_reflected|tenant_id_reflected|site_record_field_reflected)$/,
};

function sanitizeModuleAccessDiagnostics(line) {
  const markerIndex = String(line || '').indexOf(moduleAccessDiagnosticsMarker);
  if (markerIndex < 0) return null;
  const payload = line.slice(markerIndex + moduleAccessDiagnosticsMarker.length).trim();
  if (!payload || payload.length > 1024) return null;
  const facts = [];
  for (const token of payload.split(' ')) {
    const match = /^([A-Za-z]{1,24})=(.{1,64})$/.exec(token);
    const pattern = match && moduleAccessFactPatterns[match[1]];
    if (!pattern || !pattern.test(match[2])) return null;
    facts.push(`${match[1]}=${match[2]}`);
  }
  return `${moduleAccessDiagnosticsMarker} ${facts.join(' ')}`;
}

function sanitizeModuleRouteFailures(message) {
  const lines = String(message || '').split(/\r?\n/);
  for (const line of lines) {
    const markerIndex = line.indexOf(moduleRouteFailureMarker);
    if (markerIndex < 0) continue;

    const payload = line.slice(markerIndex + moduleRouteFailureMarker.length).trim();
    if (!payload || payload.length > 4096) return null;
    const entries = payload.split(';');
    if (entries.length > 30) return null;

    const seenKeys = new Set();
    const sanitizedEntries = [];
    for (const entry of entries) {
      const match = /^([a-z][a-z0-9]*(?:[.-][a-z0-9]+)*)\[([^\]]+)\]$/.exec(entry);
      if (!match || !moduleRouteKeyPattern.test(match[1]) || seenKeys.has(match[1])) {
        return null;
      }
      const reasons = match[2].split(',');
      if (reasons.length > 16) return null;
      const safeReasons = [...new Set(reasons.map((reason) =>
        moduleRouteReasonPatterns.some((pattern) => pattern.test(reason))
          ? reason
          : 'unclassified',
      ))];
      seenKeys.add(match[1]);
      sanitizedEntries.push(`${match[1]}[${safeReasons.join(',')}]`);
    }

    return `${moduleRouteFailureMarker} ${sanitizedEntries.join(';')}`;
  }
  return null;
}

function sanitizeError(error) {
  const message = String(error?.message || 'Unknown runner error')
    .replace(/[A-Za-z][A-Za-z\d+.-]*:\/\/[^\s<>"']+/gi, '[URL REDACTED]')
    .replace(/\?[^\s"']*/g, '')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+\S+/gi, 'Basic [REDACTED]')
    .replace(cookiePattern, '[COOKIE REDACTED]')
    .replace(credentialPattern, '[CREDENTIAL REDACTED]')
    .replace(/\b\d{11}\b/g, '[IDENTIFIER REDACTED]')
    .replace(
      /\b(?:\+?55[\s.-]?)?(?:\(?\d{2}\)?[\s.-]?)?\d{4,5}[\s.-]?\d{4}\b/g,
      '[PHONE REDACTED]',
    )
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL REDACTED]')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[ID REDACTED]')
    .replace(/\b[A-Za-z0-9+/_=-]{32,}\b/g, '[VALUE REDACTED]')
    .replace(/\b[A-Z]:\\Users\\[^\\\s]+/gi, '[USER PATH REDACTED]')
    .replace(/\s+/g, ' ')
    .slice(0, 400);
  const name = String(error?.name || 'Error')
    .replace(/[^A-Za-z0-9_.-]/g, '')
    .slice(0, 48) || 'Error';

  return { name, message };
}

class SafeModuleReporter {
  constructor() {
    this.globalErrors = [];
    this.stderrBuffer = '';
  }

  onError(error) {
    if (this.globalErrors.length < 5) {
      this.globalErrors.push(sanitizeError(error));
    }
  }

  onStdErr(chunk) {
    const lines = `${this.stderrBuffer}${String(chunk)}`.split(/\r?\n/);
    this.stderrBuffer = lines.pop() || '';
    if (this.stderrBuffer.length > 4096) this.stderrBuffer = '';

    for (const line of lines) {
      const diagnostic =
        sanitizeModuleRouteFailures(line) || sanitizeModuleAccessDiagnostics(line);
      if (diagnostic) {
        process.stderr.write(`${diagnostic}\n`);
      }
    }
  }

  onEnd(result) {
    if (this.stderrBuffer) {
      const diagnostic =
        sanitizeModuleRouteFailures(this.stderrBuffer) ||
        sanitizeModuleAccessDiagnostics(this.stderrBuffer);
      if (diagnostic) process.stderr.write(`${diagnostic}\n`);
      this.stderrBuffer = '';
    }

    const directory = process.env.MODULE_REPORT_DIR;
    if (!directory) throw new Error('MODULE_REPORT_DIR is required.');
    fs.mkdirSync(directory, { recursive: true });

    const shard = String(process.env.MODULE_SHARD || 'all').replace(/[^0-9a-z-]/gi, '');
    const summary = {
      status: result.status,
      shard,
      counts: { passed: 0, failed: 0, skipped: 0, timedOut: 0, interrupted: 0 },
      globalErrors: this.globalErrors,
    };
    for (const test of this.suite.allTests()) {
      const status = test.results.at(-1)?.status;
      if (status === 'passed') summary.counts.passed += 1;
      else if (status === 'failed') summary.counts.failed += 1;
      else if (status === 'skipped') summary.counts.skipped += 1;
      else if (status === 'timedOut') summary.counts.timedOut += 1;
      else if (status === 'interrupted') summary.counts.interrupted += 1;
    }

    const jsonPath = path.join(directory, `modules-report-shard-${shard}.json`);
    const markdownPath = path.join(directory, `modules-report-shard-${shard}.md`);
    fs.writeFileSync(jsonPath, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
    const diagnostics = summary.globalErrors.length
      ? `\nRunner diagnostics:\n\n${summary.globalErrors
          .map(({ name, message }) => `- ${name}: ${message}`)
          .join('\n')}\n`
      : '';
    fs.writeFileSync(
      markdownPath,
      `## Shard ${shard}\n\nStatus: **${summary.status.toUpperCase()}**\n\n` +
        `Passed: ${summary.counts.passed} · Failed: ${summary.counts.failed} · ` +
        `Skipped: ${summary.counts.skipped} · Timed out: ${summary.counts.timedOut}\n` +
        diagnostics,
      { mode: 0o600 },
    );
  }

  onBegin(config, suite) {
    this.suite = suite;
  }
}

module.exports = SafeModuleReporter;
