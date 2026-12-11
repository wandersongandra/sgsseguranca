const fs = require('node:fs');
const path = require('node:path');

const directory = process.env.MODULE_REPORT_DIR;
if (!directory) throw new Error('MODULE_REPORT_DIR is required.');
fs.mkdirSync(directory, { recursive: true });

const reports = fs
  .readdirSync(directory)
  .filter((name) => /^modules-report-shard-[1-4]\.json$/.test(name))
  .map((name) => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')));
const counts = { passed: 0, failed: 0, skipped: 0, timedOut: 0, interrupted: 0 };
for (const report of reports) {
  for (const key of Object.keys(counts)) counts[key] += report.counts[key] || 0;
}
const caseFiles = fs
  .readdirSync(directory)
  .filter((name) => /^module-cases-shard-[1-4]\.json$/.test(name));
const cases = Object.assign(
  {},
  ...caseFiles.map((name) => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))),
);
const caseRows = Object.entries(cases).sort(([left], [right]) => left.localeCompare(right));
const expectedCaseCount = 80;
const routeSummary = {
  status:
    caseRows.length === expectedCaseCount && caseRows.every(([, result]) => result === 'PASS')
      ? 'PASS'
      : 'FAIL',
  total: caseRows.length,
  passed: caseRows.filter(([, result]) => result === 'PASS').length,
  failed: caseRows.filter(([, result]) => result !== 'PASS').length,
  cases: Object.fromEntries(caseRows),
};
const status =
  reports.length === 4 &&
  reports.every((report) => report.status === 'passed') &&
  counts.failed === 0 &&
  counts.skipped === 0 &&
  counts.timedOut === 0 &&
  counts.interrupted === 0 &&
  routeSummary.status === 'PASS'
    ? 'passed'
    : 'failed';
const summary = { status, shards: reports.length, counts };
fs.writeFileSync(
  path.join(directory, 'modules-report.json'),
  `${JSON.stringify({ ...summary, routes: routeSummary }, null, 2)}\n`,
  { mode: 0o600 },
);
fs.writeFileSync(
  path.join(directory, 'module-matrix.json'),
  `${JSON.stringify(routeSummary, null, 2)}\n`,
  { mode: 0o600 },
);
fs.writeFileSync(
  path.join(directory, 'modules-report.md'),
  `# Module operability\n\nStatus: **${status.toUpperCase()}** · Shards: ${reports.length}/4\n\n` +
    `Passed: ${counts.passed} · Failed: ${counts.failed} · Skipped: ${counts.skipped} · ` +
    `Timed out: ${counts.timedOut}\n`,
  { mode: 0o600 },
);
fs.writeFileSync(
  path.join(directory, 'module-matrix.md'),
  `# Synthetic module results\n\nStatus: **${routeSummary.status}** · ` +
    `Cases: ${routeSummary.passed}/${routeSummary.total}\n\n` +
    `| Case | Result |\n|---|---|\n` +
    caseRows.map(([name, result]) => `| ${name} | ${result} |`).join('\n') +
    '\n',
  { mode: 0o600 },
);

if (status !== 'passed') process.exitCode = 1;
