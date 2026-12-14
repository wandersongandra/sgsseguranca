WITH finalized_versions AS (
  SELECT DISTINCT company_id, document_id::text AS document_id, document_type
  FROM public.document_registry_versions
  WHERE document_type IN ('pdf', 'employee_pdf', 'site_pdf')
    AND (finalized_at IS NOT NULL OR signed_at IS NOT NULL)
),
forensic_finalizations AS (
  SELECT DISTINCT
    company_id,
    entity_id::text AS document_id,
    COALESCE(NULLIF(metadata->>'documentType', ''), 'pdf') AS document_type
  FROM public.forensic_trail_events
  WHERE event_type = 'FINAL_DOCUMENT_REGISTERED'
    AND company_id IS NOT NULL
    AND COALESCE(NULLIF(metadata->>'documentType', ''), 'pdf') IN ('pdf', 'employee_pdf', 'site_pdf')
),
finalized_candidates AS (
  SELECT company_id, document_id, document_type FROM finalized_versions
  UNION
  SELECT company_id, document_id, document_type FROM forensic_finalizations
),
source_pdf AS (
  SELECT 'apr'::text AS module, 'APR'::text AS document_kind, company_id, id::text AS document_id, 'pdf'::text AS document_type, NULLIF(BTRIM(pdf_file_key), '') AS artifact_key FROM public.aprs
  UNION ALL
  SELECT 'dds', 'DDS', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.dds
  UNION ALL
  SELECT 'pt', 'PT', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.pts
  UNION ALL
  SELECT 'did', 'DID', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.dids
  UNION ALL
  SELECT 'arr', 'ARR', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.arrs
  UNION ALL
  SELECT 'rdo', 'RDO', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.rdos
  UNION ALL
  SELECT 'checklist', 'CHECKLIST', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.checklists
  UNION ALL
  SELECT 'audit', 'AUDIT', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.audits
  UNION ALL
  SELECT 'cat', 'CAT', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.cats
  UNION ALL
  SELECT 'nonconformity', 'NC', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.nonconformities
  UNION ALL
  SELECT 'training', 'TRAINING', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.trainings
  UNION ALL
  SELECT 'photographic_report', 'PHOTOGRAPHIC_REPORT', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.photographic_reports
  UNION ALL
  SELECT 'dossier', 'DOSSIER_EMPLOYEE', company_id, id::text, 'employee_pdf', NULL::text FROM public.users
  UNION ALL
  SELECT 'dossier', 'DOSSIER_SITE', company_id, id::text, 'site_pdf', NULL::text FROM public.sites
  UNION ALL
  SELECT 'epi', 'EPI', company_id, id::text, 'pdf', NULLIF(BTRIM(pdf_file_key), '') FROM public.epi_assignments
),
registry_matches AS (
  SELECT
    f.company_id,
    f.document_id,
    f.document_type,
    CASE dr.module
      WHEN 'apr' THEN 'APR'
      WHEN 'dds' THEN 'DDS'
      WHEN 'pt' THEN 'PT'
      WHEN 'did' THEN 'DID'
      WHEN 'arr' THEN 'ARR'
      WHEN 'rdo' THEN 'RDO'
      WHEN 'checklist' THEN 'CHECKLIST'
      WHEN 'audit' THEN 'AUDIT'
      WHEN 'cat' THEN 'CAT'
      WHEN 'nonconformity' THEN 'NC'
      WHEN 'training' THEN 'TRAINING'
      WHEN 'photographic_report' THEN 'PHOTOGRAPHIC_REPORT'
      WHEN 'epi' THEN 'EPI'
      WHEN 'dossier' THEN CASE dr.document_type
        WHEN 'employee_pdf' THEN 'DOSSIER_EMPLOYEE'
        WHEN 'site_pdf' THEN 'DOSSIER_SITE'
        ELSE NULL
      END
      ELSE NULL
    END AS document_kind,
    NULLIF(BTRIM(dr.file_key), '') AS artifact_key
  FROM finalized_candidates f
  LEFT JOIN public.document_registry dr
    ON dr.company_id = f.company_id
    AND dr.entity_id::text = f.document_id
    AND dr.document_type = f.document_type
),
source_matches AS (
  SELECT
    f.company_id,
    f.document_id,
    f.document_type,
    s.document_kind,
    s.artifact_key
  FROM finalized_candidates f
  LEFT JOIN source_pdf s
    ON s.company_id = f.company_id
    AND s.document_id = f.document_id
    AND s.document_type = f.document_type
),
all_matches AS (
  SELECT * FROM registry_matches
  UNION ALL
  SELECT * FROM source_matches
),
resolved AS (
  SELECT
    company_id,
    document_id,
    document_type,
    COUNT(DISTINCT document_kind) AS mapping_count,
    MIN(document_kind) FILTER (WHERE document_kind IS NOT NULL) AS document_kind,
    COALESCE(BOOL_OR(artifact_key IS NOT NULL), FALSE) AS has_artifact_reference
  FROM all_matches
  GROUP BY company_id, document_id, document_type
),
counts AS (
  SELECT
    document_kind,
    COUNT(*) AS finalized_document_count,
    COUNT(*) FILTER (WHERE NOT has_artifact_reference) AS missing_artifact_reference_count
  FROM resolved
  WHERE mapping_count = 1
  GROUP BY document_kind
),
target_types AS (
  SELECT document_kind
  FROM (VALUES
    ('APR'), ('DDS'), ('PT'), ('DID'), ('ARR'), ('RDO'), ('CHECKLIST'),
    ('AUDIT'), ('CAT'), ('NC'), ('TRAINING'), ('PHOTOGRAPHIC_REPORT'),
    ('DOSSIER_EMPLOYEE'), ('DOSSIER_SITE'), ('EPI')
  ) AS types(document_kind)
),
results AS (
  SELECT
    t.document_kind AS document_type,
    COALESCE(c.finalized_document_count, 0) AS finalized_document_count,
    COALESCE(c.missing_artifact_reference_count, 0) AS missing_artifact_reference_count,
    CASE
      WHEN COALESCE(c.missing_artifact_reference_count, 0) > 0 THEN 'FAIL'
      ELSE 'PASS'
    END AS gate
  FROM target_types t
  LEFT JOIN counts c USING (document_kind)
  UNION ALL
  SELECT
    'UNMAPPED_OR_OUT_OF_F5'::text,
    COUNT(*)::bigint,
    NULL::bigint,
    CASE WHEN COUNT(*) > 0 THEN 'BLOCKED' ELSE 'PASS' END
  FROM resolved
  WHERE mapping_count = 0
  UNION ALL
  SELECT
    'AMBIGUOUS_MAPPING'::text,
    COUNT(*)::bigint,
    NULL::bigint,
    CASE WHEN COUNT(*) > 0 THEN 'BLOCKED' ELSE 'PASS' END
  FROM resolved
  WHERE mapping_count > 1
  UNION ALL
  SELECT
    'LEGACY_HISTORY_COVERAGE'::text,
    0::bigint,
    NULL::bigint,
    'BLOCKED'::text
  UNION ALL
  SELECT
    'RLS_VISIBILITY'::text,
    0::bigint,
    NULL::bigint,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles
        WHERE rolname = current_user AND rolbypassrls AND NOT rolsuper
      ) THEN 'PASS'
      ELSE 'BLOCKED'
    END
)
SELECT document_type, finalized_document_count, missing_artifact_reference_count, gate
FROM results
ORDER BY document_type;
