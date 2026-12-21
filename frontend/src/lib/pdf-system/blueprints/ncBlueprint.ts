import type { NonConformity } from "@/services/nonConformitiesService";
import { NC_STATUS_LABEL, NcStatus } from "@/services/nonConformitiesService";
import type { AutoTableFn, PdfContext } from "../core/types";
import {
  extractCompanyCnpj,
  formatDate,
  resolveCompanyNameWithoutCnpj,
  sanitize,
} from "../core/format";
import {
  drawGovernanceClosingBlock,
  drawMetadataGrid,
  drawNarrativeSection,
} from "../components";
import type { MetadataFieldTone } from "../components";

const NC_RISCO_NIVEL_LABEL: Record<string, string> = {
  critico: "Crítico",
  alto: "Alto",
  medio: "Médio",
  baixo: "Baixo",
};

function ncStatusTone(status: string): MetadataFieldTone {
  if (status === NcStatus.ENCERRADA) return "success";
  if (status === NcStatus.AGUARDANDO_VALIDACAO) return "default";
  if (status === NcStatus.EM_ANDAMENTO) return "warning";
  if (status === NcStatus.ABERTA) return "danger";
  return "default";
}

function ncRiskTone(riscoNivel?: string | null): MetadataFieldTone {
  const key = (riscoNivel || "").toLowerCase();
  if (key === "critico" || key === "alto") return "danger";
  if (key === "medio") return "warning";
  if (key === "baixo") return "success";
  return "default";
}

function formatListOrDash(values?: string[] | null): string {
  return values && values.length > 0 ? values.map((v) => sanitize(v)).join(", ") : "-";
}

function hasImmediateAction(nc: NonConformity): boolean {
  return Boolean(
    nc.acao_imediata_descricao ||
      nc.acao_imediata_responsavel ||
      nc.acao_imediata_data ||
      nc.acao_imediata_status,
  );
}

function hasDefinitiveAction(nc: NonConformity): boolean {
  return Boolean(
    nc.acao_definitiva_descricao ||
      nc.acao_definitiva_responsavel ||
      nc.acao_definitiva_recursos ||
      nc.acao_definitiva_prazo ||
      nc.acao_definitiva_data_prevista,
  );
}

function hasPreventiveAction(nc: NonConformity): boolean {
  return Boolean(
    nc.acao_preventiva_medidas ||
      nc.acao_preventiva_treinamento ||
      nc.acao_preventiva_revisao_procedimento ||
      nc.acao_preventiva_melhoria_processo ||
      nc.acao_preventiva_epc_epi,
  );
}

export async function drawNcBlueprint(
  ctx: PdfContext,
  _autoTable: AutoTableFn,
  nc: NonConformity,
  code: string,
  validationUrl: string,
) {
  const statusLabel = NC_STATUS_LABEL[nc.status as NcStatus] ?? sanitize(nc.status);
  const riscoLabel =
    NC_RISCO_NIVEL_LABEL[nc.risco_nivel?.toLowerCase()] ?? sanitize(nc.risco_nivel);
  const companyData = (
    nc as NonConformity & {
      company?: { razao_social?: string | null; cnpj?: string | null } | null;
    }
  ).company;
  const companyCnpj = extractCompanyCnpj(
    companyData?.razao_social,
    companyData?.cnpj,
  );
  const companyName =
    resolveCompanyNameWithoutCnpj(companyData?.razao_social, companyCnpj) ||
    sanitize(nc.company_id);

  drawMetadataGrid(ctx, {
    title: "Identificação",
    columns: 2,
    fields: [
      { label: "Empresa", value: companyName },
      { label: "CNPJ", value: companyCnpj || "-" },
      { label: "Unidade/Site", value: nc.site?.nome },
      { label: "Local/Setor", value: nc.local_setor_area },
      { label: "Código", value: nc.codigo_nc },
      { label: "Tipo", value: nc.tipo },
      { label: "Data de identificação", value: formatDate(nc.data_identificacao) },
      { label: "Status", value: statusLabel, tone: ncStatusTone(nc.status) },
      { label: "Atividade envolvida", value: nc.atividade_envolvida },
      { label: "Responsável pela área", value: nc.responsavel_area },
      { label: "Auditor/Técnico responsável", value: nc.auditor_responsavel },
      { label: "Classificação", value: formatListOrDash(nc.classificacao) },
    ],
  });

  drawNarrativeSection(ctx, { title: "Descrição do desvio", content: nc.descricao });
  drawNarrativeSection(ctx, { title: "Evidência observada", content: nc.evidencia_observada });
  if (nc.condicao_insegura) {
    drawNarrativeSection(ctx, { title: "Condição insegura", content: nc.condicao_insegura });
  }
  if (nc.ato_inseguro) {
    drawNarrativeSection(ctx, { title: "Ato inseguro", content: nc.ato_inseguro });
  }

  drawMetadataGrid(ctx, {
    title: "Requisito e risco",
    columns: 2,
    fields: [
      { label: "Norma regulamentadora (NR)", value: nc.requisito_nr },
      { label: "Item do requisito", value: nc.requisito_item },
      { label: "Procedimento", value: nc.requisito_procedimento },
      { label: "Política", value: nc.requisito_politica },
      { label: "Perigo", value: nc.risco_perigo },
      { label: "Risco associado", value: nc.risco_associado },
      { label: "Consequências", value: formatListOrDash(nc.risco_consequencias) },
      { label: "Nível de risco", value: riscoLabel, tone: ncRiskTone(nc.risco_nivel) },
      { label: "Causa", value: formatListOrDash(nc.causa) },
      { label: "Causa (outro)", value: nc.causa_outro },
    ],
  });

  if (hasImmediateAction(nc)) {
    drawMetadataGrid(ctx, {
      title: "Ação corretiva imediata",
      columns: 2,
      fields: [
        { label: "Medida adotada", value: nc.acao_imediata_descricao },
        { label: "Responsável", value: nc.acao_imediata_responsavel },
        { label: "Data da ação", value: formatDate(nc.acao_imediata_data) },
        { label: "Status", value: sanitize(nc.acao_imediata_status || "Pendente") },
      ],
    });
  }

  if (hasDefinitiveAction(nc)) {
    drawMetadataGrid(ctx, {
      title: "Ação corretiva definitiva",
      columns: 2,
      fields: [
        { label: "Descrição detalhada", value: nc.acao_definitiva_descricao },
        { label: "Responsável pela execução", value: nc.acao_definitiva_responsavel },
        { label: "Prazo para implementação", value: formatDate(nc.acao_definitiva_prazo) },
        {
          label: "Data prevista de conclusão",
          value: formatDate(nc.acao_definitiva_data_prevista),
        },
        { label: "Recursos necessários", value: nc.acao_definitiva_recursos },
      ],
    });
  }

  if (hasPreventiveAction(nc)) {
    drawMetadataGrid(ctx, {
      title: "Ação preventiva",
      columns: 2,
      fields: [
        { label: "Medidas para evitar reincidência", value: nc.acao_preventiva_medidas },
        { label: "Treinamento necessário", value: nc.acao_preventiva_treinamento },
        {
          label: "Revisão de procedimento",
          value: nc.acao_preventiva_revisao_procedimento,
        },
        { label: "Melhoria de processo", value: nc.acao_preventiva_melhoria_processo },
        { label: "Implementação de EPC/EPI", value: nc.acao_preventiva_epc_epi },
      ],
    });
  }

  if (nc.verificacao_data || nc.verificacao_responsavel) {
    drawMetadataGrid(ctx, {
      title: "Verificação e encerramento",
      columns: 2,
      fields: [
        { label: "Responsável pela verificação", value: nc.verificacao_responsavel },
        { label: "Data da verificação", value: formatDate(nc.verificacao_data) },
        { label: "Resultado", value: nc.verificacao_resultado },
      ],
    });
  } else {
    drawNarrativeSection(ctx, {
      title: "Verificação e encerramento",
      content: nc.verificacao_resultado,
    });
  }

  if (nc.verificacao_evidencias) {
    drawNarrativeSection(ctx, {
      title: "Evidências da verificação",
      content: nc.verificacao_evidencias,
    });
  }

  if (nc.observacoes_gerais) {
    drawNarrativeSection(ctx, {
      title: "Observações gerais",
      content: nc.observacoes_gerais,
    });
  }

  await drawGovernanceClosingBlock(ctx, {
    signatures: [
      {
        label: "Responsável da área",
        name: sanitize(nc.responsavel_area),
        role: "Responsável",
        image: nc.assinatura_responsavel_area || null,
      },
      {
        label: "Técnico/Auditor",
        name: sanitize(nc.auditor_responsavel),
        role: "TST/Auditor",
        image: nc.assinatura_tecnico_auditor || null,
      },
      {
        label: "Gestão",
        name: "Gestão",
        role: "Gestão",
        image: nc.assinatura_gestao || null,
      },
    ],
    code,
    url: validationUrl,
    title: "Validação e autenticidade",
    subtitle: "Valide por QR Code ou código no portal público.",
  });
}
