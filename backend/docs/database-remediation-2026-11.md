# SGS database remediation rollout

This change set adds migrations `0406`–`0423`. They have not been run against
any database. Production and the `PRE_PRODUCTION_QA` database require separate
preflight and approval; this file describes the ordering only.

## Release order

1. Build the application artifact containing migrations `0406`–`0423`, but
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

8. Apply `1709000000410` only after confirming `sgs_app` is no longer a member
   of `sgs_rls_bypass`. It replaces the remaining direct GUC-based global
   bypass in `user_sites` with the role-gated `is_super_admin()`
   function. It aborts before policy changes if that role gate is missing or
   the runtime still has bypass membership.
9. Apply `1709000000411` to verify the ARR document-code unique index left by
   `0380`. It creates a missing index or rebuilds a matching invalid index
   concurrently, then confirms its columns, predicate, uniqueness and ready
   state. It fails closed if the index name belongs to a different definition.
10. Apply `1709000000412` to validate or repair critical unique indexes from
    `0057`, `0107`, `0132`, `0133`, `0136`, `0137`, `0212`, `0304`, `0313`,
    `0318`, `0348`, `0371` and `0409`, including active APR/NC numbers and
    codes, user email/CPF, PT numbers, APR/DDS codes, document-version chains,
    photo verification codes and the composite unique keys required by CAT
    same-tenant foreign keys. Invalid indexes are rebuilt concurrently; missing
    ones are recreated. The migration refuses conflicting index definitions,
    duplicate values and missing base tables. This also detects when `0304`
    previously swallowed an ownership error and completed without creating its
    index.
11. Apply `1709000000413` after `0412`. It adds composite `user_sites` foreign
    keys pairing each `user_id` and `site_id` with `company_id`, then validates
    them. It does not rewrite existing rows; invalid rows make validation fail.
12. Apply `1709000000414` after `0409` and `0412`. It requires the unique
    `sites(id, company_id)` key, rejects existing orphaned/cross-tenant APR
    site references without rewriting data, and adds/validates the composite
    APR-to-site foreign key.
13. Apply `1709000000415` after `0414`. It checks APR creator, auditor,
    approver, rejector and parent references, then enforces same-company
    composite foreign keys. It preserves the existing delete behavior and
    rejects inconsistent historical rows without rewriting them.
14. Apply `1709000000416` after `0415`. It preflights all six APR many-to-many
    tables and adds restrictive RLS checks for both the APR parent and related
    entity tenant. Existing permissive tenant policies and data remain intact.
15. Apply `1709000000417` after `0416`. It preflights PT site, same-site APR,
    responsible, auditor, approver, rejector, vigia and closing-user references,
    then adds same-tenant composite FKs without rewriting rows.
16. Apply `1709000000418` after `0417`. It validates PT executante links and
    adds a restrictive RLS policy checking both the PT and linked user tenant.
17. Apply `1709000000419` after `0418`. It preflights DDS site/facilitator,
    auditor/emitter, approval actor/signature, and invite participant/creator/
    signature references, then adds same-company composite FKs while preserving
    existing delete actions. It does not rewrite rows.
18. Apply `1709000000420` after `0419`. It validates `dds_participants` and adds
    a restrictive RLS policy checking both the DDS parent and linked user
    against the active tenant.
19. Apply `1709000000421` after `0420`. It preflights RDO site and responsible
    references, then adds same-company composite FKs without rewriting rows.
20. Apply `1709000000422` after `0421`. It validates RDO audit references and
    adds a restrictive RLS check requiring same-tenant actors on writes, with
    the trusted superadmin context preserved for cross-tenant support actions.
21. Apply `1709000000423` only after confirming `sgs_app` is no longer a member
    of `sgs_rls_bypass` (same prerequisite as `0410`). It replaces the direct
    `app.is_super_admin` GUC bypass left in the `epis` `tenant_isolation_policy`
    by `0315` with `current_company()` and the role-gated `is_super_admin()`,
    using `ALTER POLICY` so the target roles and command are preserved. It
    aborts before any change if the role gate is missing, `sgs_app` still has
    bypass membership, or `epis` / its policy is absent. Afterwards the runtime
    connection no longer reads `epis` across tenants; cross-tenant access must go
    through `PrivilegedDbService`. Verify first, on the target database, that no
    application path relies on the old behaviour (audit finding F4 found none in
    the code). `0423 down` is intentionally a no-op.

## `0424`–`0427` (outside the deferred list)

These run with the normal `release:migrate` flow and must be applied before the
application version that contains them is deployed (the production startup guard
refuses to start while they are pending). `0425` and `0426` add `row_version`
columns the new code requires. `0427` rebuilds the document-code unique index per
company without leaving the table unprotected; `0412` accepts either definition,
so it may run before or after it.

Migrations `0414`–`0416` require a migration connection whose current role has
`BYPASSRLS` or superuser privileges. They abort before row preflight if RLS
could hide inconsistent records; an RLS-filtered zero count is not an acceptable
preflight result. Migrations `0417` and `0418` enforce the same requirement for
PT checks; `0419` and `0420` require it for DDS checks, and `0421` and `0422`
require it for RDO checks.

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

## Tenant relationship audit — 2026-11-06

Migrations through `0412` add same-tenant composite foreign keys for CAT site
and worker references in `0409`. Before `0413`, `user_sites` had single-column
foreign keys for `user_id` and `site_id`; its `company_id` is independently
constrained to `companies`. This is a **confirmed static integrity gap**: the
database does not itself guarantee that a user-site link's user and site belong
to the link's company. The user service validates submitted site IDs, but that
application check is not a database invariant.

The same pattern was confirmed in `dds_approval_records` and
`dds_signature_invites`: their versioned schema stores `company_id` but linked
DDS/user/signature rows through single-column foreign keys. The service
validates tenant ownership, but that check was not a database invariant.
Migrations `0419` and `0420` now prepare composite constraints and participant
RLS checks after static relation/delete-action inventory. Their preflight has
not run, so this does not establish whether cross-company rows exist or whether
the database is consistent.

The DDS review also found a TypeORM metadata drift in `signatures.user_id`:
the initial schema migration defines it as `uuid`, while the entity's bare
`@Column()` inferred a string column type. The entity now declares `uuid`
explicitly and a metadata contract covers the mapping. This corrects local ORM
metadata only; no database migration or live schema change was made.

The read-only `database-remediation-audit.js` previously set
`app.is_super_admin=true` even when its own scope probe found no verified global
RLS access. It now sets that session context only when the connection is a
member of `sgs_rls_bypass`; the contract test asserts that an unprivileged scope
does not issue the `set_config` query. The remediation audit itself was not run
against a database in this review.

The `0412` unique-index inventory also exposed three database/entity metadata
drifts: the active verification-code indexes for APR, DDS, and photographic
reports existed in migration definitions but were missing from their TypeORM
entities. The entity decorators now declare the same keys and partial
predicates, and the partial-index contract checks all three. No database index
was applied or rebuilt. The SQL audit header now directs future execution to an
authorized isolated QA environment and explicitly rules out production.

`db-audit-checks.sql` now includes section `7.8` to list tenant-to-tenant
foreign keys that do not pair `company_id`, and section `7.9` to generate
read-only existence checks for cross-company references. The latter returns
only the relation name and a boolean, not row identifiers or personal data.
An entity-level inventory found 76 `ManyToOne` relationships where both the
source and target entity have a tenant column. This is a candidate set, not a
count of confirmed database constraints: each relation still needs to be
matched against migration history and the QA catalog. The next review groups
these by business module, starting with APR, PT, DDS, RDO, NC, checklists,
signatures, expenses, medical exams, and photographic reports.

Core-module candidate counts from the entity scan:

| Module/table | Tenant-to-tenant `ManyToOne` candidates | Local status |
| --- | ---: | --- |
| APR | 6 | Service validates tenant scope on create/update. `0414` covers the site relation; `0415` covers creator/auditor/approver/rejector and parent APR. Runtime application remains unverified. |
| PT | 8 | Service validates site, same-site APR, and user scope. `0417` adds composite FKs; `0418` adds target-user scope to executantes RLS. Runtime application remains unverified. |
| DDS | 4 | `0419` pairs site, facilitator, auditor, and emitter references with company; `0420` scopes both sides of participant links. |
| DDS approvals | 3 | `0419` pairs DDS, actor user, and actor signature references with company. |
| DDS signature invites | 4 | `0419` pairs DDS, participant, creator, and signed signature references with company. |
| RDO | 2 | Service checks scope; `0421` pairs site and responsible user with company. `0422` scopes the optional audit actor to its RDO tenant. |
| NC | 3 | Site/checklist links are service-validated; composite DB constraints still need classification. |
| CAT | 5 | Site and worker pairs are covered by `0409`; user-reference pairs remain candidates. |
| User-site links | 2 | `0413` adds composite user/site constraints; runtime application remains unverified. |

Counts are source relationships, not missing-FK counts. Join tables and relations
without a `ManyToOne` decorator are outside this count and remain in the full
database inventory. Existing catalog checks report current FKs and unmatched
`*_id` columns, but they cannot prove that every entity relation has a matching
FK; that expected-versus-actual comparison remains **NÃO VERIFICADO**.

APR detail: the initial schema has single-column FKs for its site, creator,
auditor, parent APR, approver, and rejector references. The create/update
service checks tenant ownership for the site and selected users, but those
checks do not enforce the invariant against other writers. Migration `0414`
adds the database invariant for the site relation. It fails before schema
changes if an orphaned/cross-company site reference exists, requires the
`0409` unique key on `sites(id, company_id)`, and adds/validates a composite FK
without changing rows. Migration `0415` completes the static classification
of user and parent-APR relations and adds corresponding same-company
constraints. It preserves
`NO ACTION` for the creator and uses column-specific `SET NULL` for nullable
references, leaving `company_id` intact. Migrations `0414` and `0415` have not
been applied; their preflights and resulting constraints are not runtime-
verified. Migration `0416` also has not been applied; its preflight and RLS
policy behavior require PostgreSQL QA validation.

The six APR many-to-many tables (`apr_activities`, `apr_participants`,
`apr_risks`, `apr_epis`, `apr_tools`, `apr_machines`) previously had RLS
policies that checked only the APR parent. The service validates related IDs
against the tenant, but the policy did not independently check the related
activity/risk/EPI/tool/machine/user tenant. Migration `0416` adds a restrictive
policy for both sides after checking for orphaned/cross-tenant links and
confirming the existing forced RLS and permissive policy are present. It does
not change table shape or data. Its SQL policy behavior still requires
PostgreSQL QA validation.

PT detail: the service validates site, APR, responsible user, auditor, approver,
rejector, vigia, closing actor, and executantes. Its APR check also requires the
same site. Historical foreign keys checked only IDs, and `pt_executantes` RLS
checked only the parent PT. Migration `0417` preflights the scalar references
and adds composite FKs for tenant and site ownership, preserving `NO ACTION` or
column-specific `SET NULL` from the existing schema. Migration `0418` adds a
restrictive policy requiring both the PT and each executante to belong to the
active tenant. Neither migration rewrites data; both remain unapplied pending
isolated PostgreSQL QA.

DDS detail: the initial schema requires `dds.site_id` and uses `NO ACTION` for
the site/facilitator FKs; the DTO and service also require a site. The entity
had drifted to nullable with `SET NULL`, and its metadata now matches the schema.
Migration `0419` preflights and adds eleven composite same-company FKs across
DDS, approvals, and signature invites. For nullable optional references, it
uses column-specific `SET NULL` so `company_id` remains intact. Migration
`0420` adds a restrictive RLS check for both `dds_participants.dds_id` and
`user_id`; the prior permissive policy checked only the DDS parent. These are
local changes only: migrations remain unapplied and no cross-tenant row counts
were obtained.

RDO detail: migration `0025` defines nullable `site_id` and `responsavel_id`
with single-column FKs; the service validates both against the active company.
Migration `0421` adds the corresponding composite FKs while preserving
`NO ACTION` and nullable behavior. `rdo_audit_events` has no company column;
its existing RLS policy checks the RDO parent, while its optional `user_id` FK
only checks that a user exists. Migration `0422` keeps parent-scoped reads and
requires same-tenant actors on writes, while preserving trusted superadmin
support actions. It preserves the append-only policy and `SET NULL` actor
deletion behavior from the existing schema. Both migrations remain unapplied
pending isolated PostgreSQL QA.

The repository's current infrastructure record says the dedicated
`sgs-loadtest` VPS was shut down. No active isolated QA database was available
for this review, so do not use production as a substitute. Runtime row counts,
constraint state, and whether any of these gaps contain cross-company rows
remain **BLOCKED / NÃO VERIFICADO** until an approved isolated QA target exists.
The `0413` migration rejects a same-name constraint with a different
definition and leaves matching `NOT VALID` constraints enforcing new writes if
validation detects legacy inconsistencies. Review any such rows separately
before retrying validation.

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
- `0410 down` intentionally keeps the role-gated `user_sites` policy; it never
  restores the direct administrative GUC bypass.
- `0413 down` removes only its two composite `user_sites` foreign keys; it
  leaves rows and the original single-column foreign keys untouched.
- `0414 down` removes only the composite APR-to-site foreign key and its
  dedicated supporting index; it leaves rows and the original single-column
  site foreign key untouched.
- `0415 down` removes only its five composite APR foreign keys and the unique
  `(id, company_id)` index added for the self-reference; it leaves rows and
  all original single-column foreign keys untouched.
- `0416 down` removes only the restrictive APR relation-scope policies; the
  existing permissive tenant policies and junction rows remain.
- `0417 down` removes its eight composite PT foreign keys and the APR
  `(id, company_id, site_id)` target index; it leaves rows and original
  single-column foreign keys untouched.
- `0418 down` removes only the restrictive `pt_executantes` relation-scope
  policy; its permissive tenant policy and links remain.
- `0419 down` removes only its eleven composite DDS foreign keys. It keeps the
  valid `(id, company_id)` target indexes because they may predate the
  migration and remain safe/useful without these constraints.
- `0420 down` removes only the restrictive `dds_participants` relation-scope
  policy; its permissive tenant policy and links remain.
- `0421 down` removes only its two composite RDO foreign keys; original scalar
  FKs and rows remain.
- `0422 down` removes only the restrictive RDO audit actor-scope policy; the
  existing append-only and parent-tenant controls remain.

## Verification boundary

Local migration-manifest checks prove only naming/registration. Unit and
contract tests prove only application behavior. Runtime grants, row counts,
encryption-key availability, migration completion, restore readiness, and
cross-tenant behavior remain unverified until read-only checks and isolated QA
validation are run against the intended database.
