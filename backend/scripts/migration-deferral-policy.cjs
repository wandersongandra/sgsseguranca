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

function resolveDeferredMigrationIds(env = process.env) {
  const configured = String(env.MIGRATION_DEFERRED_IDS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  const mandatory =
    env.NODE_ENV === 'production' ? PRODUCTION_DEFERRED_MIGRATION_IDS : [];

  return [...new Set([...mandatory, ...configured])];
}

module.exports = {
  PRODUCTION_DEFERRED_MIGRATION_IDS,
  resolveDeferredMigrationIds,
};
