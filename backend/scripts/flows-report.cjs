/**
 * Builds the pt-BR summary of a business-flows round from the ledger written
 * by test/flows/flow-kit.ts (route templates and status codes only).
 *
 * Usage: node scripts/flows-report.cjs <report-dir>
 * Writes <report-dir>/flows-summary.md and prints it.
 */
const fs = require('node:fs');
const path = require('node:path');

const dir = path.resolve(
  process.argv[2] || process.env.FLOWS_REPORT_DIR || '.',
);
const ledgerPath = path.join(dir, 'flows-ledger.jsonl');
if (!fs.existsSync(ledgerPath)) {
  console.error(`[flows-report] livro-razão não encontrado: ${ledgerPath}`);
  process.exit(1);
}

const entries = fs
  .readFileSync(ledgerPath, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const runPath = path.join(dir, 'flows-run.json');
const run = fs.existsSync(runPath)
  ? JSON.parse(fs.readFileSync(runPath, 'utf8'))
  : {
      renderer:
        process.env.FLOWS_PDF_RENDERER === 'chromium' ? 'chromium' : 'mock',
      storage: process.env.AWS_BUCKET_NAME ? 's3' : 'local',
    };

const count = (list, predicate) => list.filter(predicate).length;
const byKey = (list, key) => {
  const groups = new Map();
  for (const entry of list) {
    const value = key(entry);
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(entry);
  }
  return groups;
};
const percentile = (values, p) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[Math.max(0, index)];
};
const documentType = (entry) =>
  (entry.document || '').replace(/\s*\((download|PDF final)\)$/, '');

const issued = entries.filter(
  (entry) => entry.kind === 'issue' && entry.ok && entry.status < 300,
);
const validated = entries.filter(
  (entry) => entry.kind === 'validate' && entry.ok && entry.status < 300,
);
const denied = entries.filter((entry) => entry.kind === 'deny' && entry.ok);
const unexpected = entries.filter((entry) => !entry.ok);
const serverErrors = entries.filter((entry) => entry.status >= 500);
const unexpectedServerErrors = unexpected.filter(
  (entry) => entry.status >= 500,
);

const lines = [];
lines.push('## Rodada de fluxos de negócio');
lines.push('');
lines.push(
  `- Renderização de PDF: **${run.renderer === 'chromium' ? 'Chromium real' : 'simulada'}**` +
    ` · Armazenamento: **${run.storage === 's3' ? 'S3 (URLs assinadas)' : 'disco local'}**`,
);
lines.push(
  `- Passos: **${entries.length}** · no resultado esperado: **${entries.length - unexpected.length}**` +
    ` · fora do esperado: **${unexpected.length}**` +
    ` · respostas 5xx inesperadas: **${unexpectedServerErrors.length}**` +
    ` (esperadas: ${serverErrors.length - unexpectedServerErrors.length})`,
);
lines.push(
  `- Emissões: **${issued.length}** · validações e downloads conferidos: **${validated.length}**` +
    ` · acessos negados como esperado: **${denied.length}**`,
);
lines.push('');

lines.push('### Por suíte');
lines.push('');
lines.push(
  '| Suíte | Passos | Emissões | Validações | Negações | Fora do esperado |',
);
lines.push('|---|---:|---:|---:|---:|---:|');
for (const [suite, list] of byKey(entries, (entry) => entry.suite)) {
  lines.push(
    `| ${suite} | ${list.length} | ${count(list, (e) => e.kind === 'issue' && e.ok && e.status < 300)} | ` +
      `${count(list, (e) => e.kind === 'validate' && e.ok && e.status < 300)} | ` +
      `${count(list, (e) => e.kind === 'deny' && e.ok)} | ${count(list, (e) => !e.ok)} |`,
  );
}
lines.push('');

lines.push('### Documentos');
lines.push('');
lines.push('| Documento | Emitidos | Validados/baixados |');
lines.push('|---|---:|---:|');
const documents = new Set(
  [...issued, ...validated].map(documentType).filter(Boolean),
);
for (const name of [...documents].sort()) {
  lines.push(
    `| ${name} | ${count(issued, (e) => documentType(e) === name)} | ` +
      `${count(validated, (e) => documentType(e) === name)} |`,
  );
}
lines.push('');

lines.push('### Tempo de resposta (rotas mais lentas, p95)');
lines.push('');
lines.push('| Rota | Chamadas | p50 (ms) | p95 (ms) | máx (ms) |');
lines.push('|---|---:|---:|---:|---:|');
const routes = [...byKey(entries, (entry) => `${entry.method} ${entry.path}`)]
  .map(([route, list]) => {
    const times = list.map((entry) => entry.ms);
    return {
      route,
      calls: list.length,
      p50: percentile(times, 50),
      p95: percentile(times, 95),
      max: Math.max(...times),
    };
  })
  .sort((a, b) => b.p95 - a.p95)
  .slice(0, 15);
for (const route of routes) {
  lines.push(
    `| \`${route.route}\` | ${route.calls} | ${route.p50} | ${route.p95} | ${route.max} |`,
  );
}
lines.push('');

const findings = [
  ...new Set(
    entries.map((entry) => entry.flow).filter((flow) => /ACHADO/.test(flow)),
  ),
];
if (findings.length > 0) {
  lines.push('### Achados documentados');
  lines.push('');
  for (const flow of findings) {
    lines.push(`- ${flow.slice(flow.indexOf('ACHADO'))}`);
  }
  lines.push('');
}

if (unexpected.length > 0) {
  lines.push('### Passos fora do esperado');
  lines.push('');
  lines.push('| Suíte | Passo | Rota | Status | Esperado |');
  lines.push('|---|---|---|---:|---|');
  for (const entry of unexpected.slice(0, 50)) {
    lines.push(
      `| ${entry.suite} | ${String(entry.flow).replace(/\|/g, '/').slice(0, 90)} | ` +
        `\`${entry.method} ${entry.path}\` | ${entry.status} | ${entry.expected.join('/')} |`,
    );
  }
  lines.push('');
}

const summary = `${lines.join('\n')}\n`;
fs.writeFileSync(path.join(dir, 'flows-summary.md'), summary);
process.stdout.write(summary);
