import type { Arr } from '@/services/arrsService';
import type { AutoTableFn, PdfContext } from '../core/types';
import {
  extractCompanyCnpj,
  formatDate,
  formatDateTime,
  resolveCompanyNameWithoutCnpj,
  sanitize,
} from '../core/format';
import {
  drawGovernanceClosingBlock,
  drawMetadataGrid,
  drawNarrativeSection,
} from '../components';
import { drawParticipantTable } from '../tables';

type ArrParticipantLike = { nome?: string; funcao?: string | null };

export const ARR_STATUS_LABEL: Record<string, string> = {
  tratada: 'Tratada',
  analisada: 'Analisada',
  rascunho: 'Rascunho',
  arquivada: 'Arquivada',
};

const ARR_RISCO_LABEL: Record<string, string> = {
  critico: 'Crítico',
  alto: 'Alto',
  medio: 'Médio',
  baixo: 'Baixo',
};

const ARR_PROBABILITY_LABEL: Record<string, string> = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
};

const ARR_SEVERITY_LABEL: Record<string, string> = {
  leve: 'Leve',
  moderada: 'Moderada',
  grave: 'Grave',
  critica: 'Crítica',
};

function buildArrCriticality(arr: Arr): string {
  if (arr.status === 'arquivada') return 'Arquivado';
  return ARR_RISCO_LABEL[arr.nivel_risco] ?? 'Baixo';
}

function buildArrCriticalityTone(arr: Arr) {
  if (arr.status === 'arquivada') return 'default' as const;
  if (arr.nivel_risco === 'critico' || arr.nivel_risco === 'alto') return 'danger' as const;
  if (arr.nivel_risco === 'medio') return 'warning' as const;
  return 'success' as const;
}

export async function drawArrBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  arr: Arr,
  code: string,
  validationUrl: string,
) {
  const participantCount = arr.participants?.length ?? 0;
  const hasFinalPdfMetadata = Boolean(
    arr.document_code || arr.final_pdf_hash_sha256 || arr.pdf_generated_at || arr.emitted_by,
  );
  const companyWithCnpj = arr.company as
    | (Arr['company'] & { cnpj?: string })
    | undefined;
  const companyCnpj = extractCompanyCnpj(
    arr.company?.razao_social,
    companyWithCnpj?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    arr.company?.razao_social || arr.company_id,
    companyCnpj,
  );

  drawMetadataGrid(ctx, {
    title: 'Identificação e avaliação de risco',
    columns: 2,
    fields: [
      { label: 'Código', value: code },
      { label: 'Título', value: arr.titulo },
      { label: 'Empresa', value: companyName || arr.company_id },
      { label: 'CNPJ', value: companyCnpj || '-' },
      { label: 'Data', value: formatDate(arr.data) },
      { label: 'Status', value: ARR_STATUS_LABEL[arr.status] ?? sanitize(arr.status) },
      {
        label: 'Criticidade',
        value: buildArrCriticality(arr),
        tone: buildArrCriticalityTone(arr),
      },
      { label: 'Site / Obra', value: arr.site?.nome || arr.site_id },
      { label: 'Frente de trabalho', value: arr.frente_trabalho },
      { label: 'Atividade principal', value: sanitize(arr.atividade_principal) },
      { label: 'Responsável', value: arr.responsavel?.nome || arr.responsavel_id },
      {
        label: 'Nível de risco',
        value: ARR_RISCO_LABEL[arr.nivel_risco] ?? sanitize(arr.nivel_risco),
      },
      {
        label: 'Probabilidade',
        value: ARR_PROBABILITY_LABEL[arr.probabilidade] ?? sanitize(arr.probabilidade),
      },
      {
        label: 'Severidade',
        value: ARR_SEVERITY_LABEL[arr.severidade] ?? sanitize(arr.severidade),
      },
      { label: 'Participantes', value: participantCount },
      { label: 'Data do documento', value: formatDate(arr.data) },
      { label: 'Última atualização', value: formatDateTime(arr.updated_at) },
    ],
  });

  if (hasFinalPdfMetadata) {
    drawMetadataGrid(ctx, {
      title: 'Rastreabilidade do PDF final',
      columns: 2,
      fields: [
        { label: 'Código documental', value: code },
        {
          label: 'Hash SHA-256 do PDF',
          value:
            arr.final_pdf_hash_sha256 ||
            'Gerado no registro governado após emissão',
        },
        { label: 'PDF gerado em', value: formatDateTime(arr.pdf_generated_at) },
        { label: 'Emitido por', value: arr.emitted_by?.nome },
      ],
    });
  }

  drawNarrativeSection(ctx, {
    title: 'Descrição / contexto',
    content: arr.descricao,
  });

  drawNarrativeSection(ctx, {
    title: 'Condição observada',
    content: arr.condicao_observada,
  });

  drawNarrativeSection(ctx, {
    title: 'Risco identificado',
    content: arr.risco_identificado,
  });

  drawNarrativeSection(ctx, {
    title: 'Controles imediatos',
    content: arr.controles_imediatos,
  });

  drawNarrativeSection(ctx, {
    title: 'Ação recomendada',
    content: arr.acao_recomendada,
  });

  drawNarrativeSection(ctx, {
    title: 'EPIs e EPCs aplicáveis',
    content: arr.epi_epc_aplicaveis,
  });

  drawNarrativeSection(ctx, {
    title: 'Observações',
    content: arr.observacoes,
  });

  drawParticipantTable(
    ctx,
    autoTable,
    `Participantes (${participantCount})`,
    (arr.participants || []).map((participant: ArrParticipantLike) => ({
      name: participant.nome,
      role: participant.funcao,
    })),
    undefined,
    { fullWidth: true },
  );

  await drawGovernanceClosingBlock(ctx, {
    signatures: [],
    code,
    url: validationUrl,
    hash: arr.final_pdf_hash_sha256 || undefined,
    title: 'Autenticidade e verificação',
    subtitle: 'Valide o documento pelo QR Code, pelo código público ou pela URL abaixo.',
  });
}
