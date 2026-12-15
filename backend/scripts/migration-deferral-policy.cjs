const PRODUCTION_DEFERRED_MIGRATION_IDS = Object.freeze([
  '1709000000086',
  '1709000000087',
  '1709000000088',
  '1709000000089',
  '1709000000090',
  '1709000000091',
  '1709000000092',
  '1709000000093',
  '1709000000094',
  '1709000000406',
  '1709000000407',
  '1709000000408',
  '1709000000409',
  '1709000000410',
  '1709000000411',
  '1709000000412',
  '1709000000413',
  '1709000000414',
  '1709000000415',
  '1709000000416',
  '1709000000417',
  '1709000000418',
  '1709000000419',
  '1709000000420',
  '1709000000421',
  '1709000000422',
  '1709000000423',
]);

const DEFERRED_LINEAGE_MARKER = 1709000000086;
const DEFERRED_LINEAGE_LAST = 1709000000094;

// O lote obrigatório existe para o banco de produção legado, que nasceu sem as
// migrations 0086–0094 e recebe 0406–0423 pelo runbook de remediação. Um banco
// novo (sem histórico) ou de linhagem completa (já tem a 0086) precisa da cadeia
// inteira, como no CI: sem 0086–0094, migrations posteriores falham.
function hasDeferredProductionLineage(appliedTimestamps) {
  const applied = new Set(
    (appliedTimestamps || [])
      .map((value) => Number(value))
      .filter((value) => Number.isSafeInteger(value)),
  );
  if (applied.has(DEFERRED_LINEAGE_MARKER)) return false;
  for (const timestamp of applied) {
    if (timestamp > DEFERRED_LINEAGE_LAST) return true;
  }
  return false;
}

function resolveDeferredMigrationIds(env = process.env, options = {}) {
  const configured = String(env.MIGRATION_DEFERRED_IDS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  const mandatory =
    env.NODE_ENV === 'production' && options.mandatoryDeferral !== false
      ? PRODUCTION_DEFERRED_MIGRATION_IDS
      : [];

  return [...new Set([...mandatory, ...configured])];
}

module.exports = {
  PRODUCTION_DEFERRED_MIGRATION_IDS,
  hasDeferredProductionLineage,
  resolveDeferredMigrationIds,
};
