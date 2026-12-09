const fs = require('node:fs');
const path = require('node:path');

class SafeModuleReporter {
  onEnd(result) {
    const directory = process.env.MODULE_REPORT_DIR;
    if (!directory) throw new Error('MODULE_REPORT_DIR is required.');
    fs.mkdirSync(directory, { recursive: true });

    const shard = String(process.env.MODULE_SHARD || 'all').replace(/[^0-9a-z-]/gi, '');
    const summary = {
      status: result.status,
      shard,
      counts: { passed: 0, failed: 0, skipped: 0, timedOut: 0, interrupted: 0 },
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
    fs.writeFileSync(
      markdownPath,
      `## Shard ${shard}\n\nStatus: **${summary.status.toUpperCase()}**\n\n` +
        `Passed: ${summary.counts.passed} · Failed: ${summary.counts.failed} · ` +
        `Skipped: ${summary.counts.skipped} · Timed out: ${summary.counts.timedOut}\n`,
      { mode: 0o600 },
    );
  }

  onBegin(config, suite) {
    this.suite = suite;
  }
}

module.exports = SafeModuleReporter;
