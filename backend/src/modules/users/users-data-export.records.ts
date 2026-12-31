/**
 * Record listing for the data-portability export (LGPD Art. 18 and 20).
 *
 * Scope rules of the export:
 * - every record the subject authored or is the subject of, per area;
 * - documents appear by metadata only (no file keys, hashes or content);
 * - health data is flagged as sensitive and carries no clinical content;
 * - other people appear only through the role the subject held (never by
 *   name, CPF or e-mail);
 * - security internals (audit and forensic logs, IP addresses, tokens,
 *   signature material, hashes, provider responses) are never listed.
 *
 * Every statement below is tenant-scoped and ignores soft-deleted rows.
 */

export const EXPORT_RECORDS_PER_AREA = 200;

export type ExportRecordItem = {
  recordId: string;
  relation: string;
  title: string | null;
  reference: string | null;
  status: string | null;
  occurredAt: string | null;
  expiresAt: string | null;
};

export type ExportRecordsArea = {
  area: string;
  sensitivity: string;
  truncated: boolean;
  items: ExportRecordItem[];
};

export type ExportRecordRow = {
  record_id: string;
  relation: string;
  title: string | null;
  reference: string | null;
  status: string | null;
  occurred_at: Date | string | null;
  expires_at: Date | string | null;
};

export type ExportRecordQuery = {
  area: string;
  sensitivity: string;
  sql: string;
};

/**
 * Parameters of every statement: $1 subject id, $2 company id, $3 row limit
 * (one more than the page size, to detect truncation).
 */
export const EXPORT_RECORD_QUERIES: readonly ExportRecordQuery[] = [
  {
    area: 'medical_exams',
    sensitivity: 'sensivel_saude_ocupacional',
    sql: `
      SELECT id::text AS record_id, 'titular' AS relation,
             tipo_exame AS title, NULL::text AS reference, NULL::text AS status,
             data_realizacao AS occurred_at, data_vencimento AS expires_at
      FROM medical_exams
      WHERE user_id = $1 AND company_id = $2 AND deleted_at IS NULL
      ORDER BY data_realizacao DESC NULLS LAST, id
      LIMIT $3
    `,
  },
  {
    area: 'trainings',
    sensitivity: 'ocupacional',
    sql: `
      SELECT id::text AS record_id, 'titular' AS relation,
             nome AS title, nr_codigo AS reference, NULL::text AS status,
             data_conclusao AS occurred_at, data_vencimento AS expires_at
      FROM trainings
      WHERE user_id = $1 AND company_id = $2 AND deleted_at IS NULL
      ORDER BY data_conclusao DESC NULLS LAST, id
      LIMIT $3
    `,
  },
  {
    area: 'epi_assignments',
    sensitivity: 'ocupacional',
    sql: `
      SELECT a.id::text AS record_id,
             CASE
               WHEN a.user_id = $1 THEN 'titular'
               WHEN a.emitted_by_user_id = $1 THEN 'emissor'
               ELSE 'autor'
             END AS relation,
             e.nome AS title, a.document_code AS reference, a.status::text AS status,
             a.entregue_em AS occurred_at, NULL::timestamptz AS expires_at
      FROM epi_assignments a
      LEFT JOIN epis e ON e.id = a.epi_id AND e.company_id = a.company_id
      WHERE a.company_id = $2
        AND a.deleted_at IS NULL
        AND (a.user_id = $1 OR a.created_by_id = $1 OR a.emitted_by_user_id = $1)
      ORDER BY a.entregue_em DESC NULLS LAST, a.id
      LIMIT $3
    `,
  },
  {
    area: 'cats',
    sensitivity: 'sensivel_saude_ocupacional',
    sql: `
      SELECT id::text AS record_id, 'titular' AS relation,
             tipo::text AS title, numero::text AS reference, status::text AS status,
             data_ocorrencia AS occurred_at, NULL::timestamptz AS expires_at
      FROM cats
      WHERE worker_id = $1 AND company_id = $2 AND deleted_at IS NULL
      ORDER BY data_ocorrencia DESC NULLS LAST, id
      LIMIT $3
    `,
  },
  {
    area: 'signatures',
    sensitivity: 'identificador_assinatura',
    sql: `
      SELECT id::text AS record_id, 'assinante' AS relation,
             document_type::text AS title, document_id::text AS reference,
             type::text AS status,
             signed_at AS occurred_at, NULL::timestamptz AS expires_at
      FROM signatures
      WHERE user_id = $1 AND company_id = $2 AND deleted_at IS NULL
      ORDER BY signed_at DESC NULLS LAST, id
      LIMIT $3
    `,
  },
  {
    area: 'ai_interactions',
    sensitivity: 'potencialmente_sensivel',
    sql: `
      SELECT id::text AS record_id, 'autor' AS relation,
             model AS title, NULL::text AS reference, status::text AS status,
             created_at AS occurred_at, NULL::timestamptz AS expires_at
      FROM ai_interactions
      WHERE user_id = $1 AND company_id = $2 AND deleted_at IS NULL
      ORDER BY created_at DESC, id
      LIMIT $3
    `,
  },
  {
    area: 'document_registry',
    sensitivity: 'documental_ocupacional',
    sql: `
      SELECT id::text AS record_id, 'autor' AS relation,
             title AS title, document_code AS reference, status::text AS status,
             COALESCE(document_date::timestamptz, created_at) AS occurred_at,
             expires_at AS expires_at
      FROM document_registry
      WHERE created_by = $1 AND company_id = $2 AND deleted_at IS NULL
      ORDER BY created_at DESC, id
      LIMIT $3
    `,
  },
  {
    area: 'apr_participation',
    sensitivity: 'ocupacional',
    sql: `
      SELECT apr.id::text AS record_id,
             CASE
               WHEN apr.elaborador_id = $1 THEN 'elaborador'
               WHEN apr.aprovado_por_id = $1 THEN 'aprovador'
               ELSE 'participante'
             END AS relation,
             apr.titulo AS title, apr.numero AS reference, apr.status::text AS status,
             apr.data_inicio::timestamptz AS occurred_at, NULL::timestamptz AS expires_at
      FROM aprs apr
      WHERE apr.company_id = $2
        AND apr.deleted_at IS NULL
        AND (
          apr.elaborador_id = $1
          OR apr.aprovado_por_id = $1
          OR EXISTS (
            SELECT 1 FROM apr_participants participant
            WHERE participant.apr_id = apr.id AND participant.user_id = $1
          )
        )
      ORDER BY apr.data_inicio DESC NULLS LAST, apr.id
      LIMIT $3
    `,
  },
  {
    area: 'pt_participation',
    sensitivity: 'ocupacional',
    sql: `
      SELECT pt.id::text AS record_id,
             CASE
               WHEN pt.responsavel_id = $1 THEN 'responsavel'
               WHEN pt.aprovado_por_id = $1 THEN 'aprovador'
               WHEN EXISTS (
                 SELECT 1 FROM pt_supervisores_entrada sup
                 WHERE sup.pt_id = pt.id AND sup.user_id = $1
               ) THEN 'supervisor_entrada'
               WHEN pt.vigia_user_id = $1 OR EXISTS (
                 SELECT 1 FROM pt_vigias vig
                 WHERE vig.pt_id = pt.id AND vig.user_id = $1
               ) THEN 'vigia'
               WHEN EXISTS (
                 SELECT 1 FROM pt_prorrogacoes pror
                 WHERE pror.pt_id = pt.id AND pror.prorrogado_por_id = $1
               ) THEN 'prorrogacao'
               WHEN EXISTS (
                 SELECT 1 FROM pt_acessos pa
                 WHERE pa.pt_id = pt.id
                   AND $1 IN (pa.registrado_por_id, pa.executante_id)
               ) THEN 'acesso_pet'
               ELSE 'executante'
             END AS relation,
             pt.titulo AS title, pt.numero AS reference, pt.status::text AS status,
             pt.data_hora_inicio::timestamptz AS occurred_at, NULL::timestamptz AS expires_at
      FROM pts pt
      WHERE pt.company_id = $2
        AND pt.deleted_at IS NULL
        AND (
          pt.responsavel_id = $1
          OR pt.aprovado_por_id = $1
          OR pt.vigia_user_id = $1
          OR EXISTS (
            SELECT 1 FROM pt_executantes executante
            WHERE executante.pt_id = pt.id AND executante.user_id = $1
          )
          OR EXISTS (
            SELECT 1 FROM pt_supervisores_entrada sup
            WHERE sup.pt_id = pt.id AND sup.user_id = $1
          )
          OR EXISTS (
            SELECT 1 FROM pt_vigias vig
            WHERE vig.pt_id = pt.id AND vig.user_id = $1
          )
          OR EXISTS (
            SELECT 1 FROM pt_prorrogacoes pror
            WHERE pror.pt_id = pt.id AND pror.prorrogado_por_id = $1
          )
          OR EXISTS (
            SELECT 1 FROM pt_acessos pa
            WHERE pa.pt_id = pt.id
              AND $1 IN (pa.registrado_por_id, pa.executante_id)
          )
        )
      ORDER BY pt.data_hora_inicio DESC NULLS LAST, pt.id
      LIMIT $3
    `,
  },
  {
    area: 'dds_participation',
    sensitivity: 'ocupacional',
    sql: `
      SELECT dds.id::text AS record_id,
             CASE
               WHEN dds.facilitador_id = $1 THEN 'facilitador'
               WHEN dds.emitted_by_user_id = $1 THEN 'emissor'
               ELSE 'participante'
             END AS relation,
             dds.tema AS title, dds.document_code AS reference, dds.status::text AS status,
             dds.data::timestamptz AS occurred_at, NULL::timestamptz AS expires_at
      FROM dds dds
      WHERE dds.company_id = $2
        AND dds.deleted_at IS NULL
        AND (
          dds.facilitador_id = $1
          OR dds.emitted_by_user_id = $1
          OR EXISTS (
            SELECT 1 FROM dds_participants participant
            WHERE participant.dds_id = dds.id AND participant.user_id = $1
          )
        )
      ORDER BY dds.data DESC NULLS LAST, dds.id
      LIMIT $3
    `,
  },
  {
    area: 'mail_logs',
    sensitivity: 'contato_comunicacao',
    sql: `
      SELECT id::text AS record_id, 'destinatario' AS relation,
             subject AS title, NULL::text AS reference, status::text AS status,
             created_at AS occurred_at, NULL::timestamptz AS expires_at
      FROM mail_logs
      WHERE user_id = $1 AND company_id = $2 AND deleted_at IS NULL
      ORDER BY created_at DESC, id
      LIMIT $3
    `,
  },
];

function toIso(value: Date | string | null): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function mapExportRecordRows(
  query: ExportRecordQuery,
  rows: ExportRecordRow[],
  limit: number = EXPORT_RECORDS_PER_AREA,
): ExportRecordsArea {
  const truncated = rows.length > limit;
  return {
    area: query.area,
    sensitivity: query.sensitivity,
    truncated,
    items: rows.slice(0, limit).map((row) => ({
      recordId: row.record_id,
      relation: row.relation,
      title: row.title ?? null,
      reference: row.reference ?? null,
      status: row.status ?? null,
      occurredAt: toIso(row.occurred_at),
      expiresAt: toIso(row.expires_at),
    })),
  };
}
