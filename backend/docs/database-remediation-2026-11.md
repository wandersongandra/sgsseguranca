# SGS database remediation rollout

This change set adds migrations `0406`–`0409`. They have not been run against
any database. Production and the `PRE_PRODUCTION_QA` database require separate
preflight and approval; this file describes the ordering only.

## Release order

1. Build the application artifact containing migrations `0406`–`0409`, but
   keep the current application version serving traffic. Do not enable the CAT
   and AI encrypted-column write flag yet.
2. Pause medical-exam creates and updates. Apply `1709000000406` from the new
   artifact with the targeted migration runner, with the valid
   `FIELD_ENCRYPTION_KEY` currently used to encrypt `medical_exams.resultado`.
   The migration fails before schema changes if this key is invalid. The old
   application can keep reading `resultado` during this step. The migration
   decrypts existing results in batches, backfills `resultado_hash`, then builds the
   tenant-prefixed index concurrently. Confirm its terminal success before
   deploying code that queries `resultado_hash`.
3. Deploy the application artifact to every API and worker. Wait until all
   instances run the version that writes `resultado_hash`; then resume medical
   exam writes. Keep CAT and AI writes in the legacy format for now.
4. Apply `1709000000407`. It revokes `PUBLIC` and `sgs_app` access to the two
   global materialized views even when `sgs_admin` is absent. If `sgs_app` owns
   either view, the migration transfers ownership to the migration role; it
   fails closed if run as `sgs_app` itself.
5. Set `FIELD_ENCRYPTION_AT_REST_WRITE_ENABLED=true` on every API and worker,
   restart them, and confirm all instances report the new version. This flag
   is intentionally absent from automatic production migrations.
6. Apply `1709000000408`. It encrypts existing CAT narratives, AI questions,
   responses and error text in batches. It aborts if encryption is not active
   or if a post-backfill scan finds plaintext. The AI response GIN index is
   removed because encrypted JSON is no longer searchable by JSON operators.
7. Apply `1709000000409` after reviewing the same-tenant relationship counts.
   It adds composite foreign keys for CAT site and worker ownership using
   `NOT VALID` followed by validation. Existing orphaned or cross-tenant
   references stop the migration; it does not rewrite or null business data.

Use the existing migration tooling from `backend` after building the backend,
with an explicitly verified QA target first. Do not override the deferred
migration list for a normal production startup; select each migration with the
targeted runner and verify its terminal result.

## Read-only preflight SQL

```sql
SELECT COUNT(*) AS medical_results_missing_hash
FROM public.medical_exams
WHERE resultado IS NOT NULL AND resultado_hash IS NULL;

SELECT c.relname AS view_name, owner_role.rolname AS owner,
       CASE WHEN EXISTS (
         SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app'
       ) THEN has_table_privilege('sgs_app', c.oid, 'SELECT') END AS sgs_app_select,
       EXISTS (
         SELECT 1
         FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
         WHERE acl.grantee = 0 AND acl.privilege_type = 'SELECT'
       ) AS public_select
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_roles owner_role ON owner_role.oid = c.relowner
WHERE n.nspname = 'public'
  AND c.relname IN ('company_dashboard_metrics', 'apr_risk_rankings');

SELECT 'site_id' AS relation, COUNT(*) AS invalid_rows
FROM public.cats cat
WHERE cat.site_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.sites s
    WHERE s.id = cat.site_id AND s.company_id = cat.company_id
  )
UNION ALL
SELECT 'worker_id', COUNT(*)
FROM public.cats cat
WHERE cat.worker_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = cat.worker_id AND u.company_id = cat.company_id
  );
```

The `0408` migration itself checks for plaintext remaining in each targeted
column. It does not print any narrative, prompt, response, or personal data.

## Rollback

- `0406 down` drops the HMAC index and column. Pause medical-exam writes and
  switch all API/worker instances to code that no longer queries
  `resultado_hash` before dropping the column.
- `0407 down` intentionally preserves the revocation. Regranting global view
  access is not a safe automatic rollback.
- `0408 down` decrypts the affected values and restores the JSONB GIN index.
  Pause CAT and AI writes for the entire rollback; only disable encrypted
  writes after all writers are stopped. This returns sensitive data to
  plaintext at rest; use only as a controlled rollback decision with the
  database owner.
- `0409 down` removes the two composite constraints and their supporting
  indexes. It leaves all rows untouched.

## Verification boundary

Local migration-manifest checks prove only naming/registration. Unit and
contract tests prove only application behavior. Runtime grants, row counts,
encryption-key availability, migration completion, restore readiness, and
cross-tenant behavior remain unverified until read-only checks and isolated QA
validation are run against the intended database.
