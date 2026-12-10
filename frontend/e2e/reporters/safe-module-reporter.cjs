const fs = require('node:fs');
const path = require('node:path');

const credentialPattern = new RegExp(
  String.raw`\b[\w-]*(?:token|secret|password|key|credential|authorization|session)[\w-]*["']?` +
    String.raw`\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s]+)`,
  'gi',
);
const cookiePattern = /\b[\w-]*cookie["']?\s*[:=]\s*[^\r\n]*/gi;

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
  }

  onError(error) {
    if (this.globalErrors.length < 5) {
      this.globalErrors.push(sanitizeError(error));
    }
  }

  onEnd(result) {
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
