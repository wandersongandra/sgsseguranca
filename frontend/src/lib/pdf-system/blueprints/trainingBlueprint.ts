import type { Training } from "@/services/trainingsService";
import type { Signature } from "@/services/signaturesService";
import type { AutoTableFn, PdfContext } from "../core/types";
import {
  extractCompanyCnpj,
  formatDate,
  resolveCompanyNameWithoutCnpj,
} from "../core/format";
import {
  type MetadataFieldTone,
  drawGovernanceClosingBlock,
  drawMetadataGrid,
  drawNarrativeSection,
  drawSemanticTable,
} from "../components";
import {
  resolveSignatureSignerName,
  resolveSignatureSignerRole,
  resolveSignatureTypeLabel,
} from "../signaturePresentation";

function resolveTrainingValidityMetrics(training: Training): {
  remainingDays: number | null;
  statusLabel: string;
  statusTone: MetadataFieldTone;
  criticalityLabel: string;
  criticalityTone: MetadataFieldTone;
} {
  const expiryDate = training.data_vencimento
    ? new Date(training.data_vencimento)
    : null;
  const remainingDays =
    expiryDate && !Number.isNaN(expiryDate.getTime())
      ? Math.ceil((expiryDate.getTime() - Date.now()) / 86400000)
      : null;

  if (remainingDays !== null && remainingDays < 0) {
    return {
      remainingDays,
      statusLabel: "Vencido",
      statusTone: "danger",
      criticalityLabel: "Alta",
      criticalityTone: "danger",
    };
  }
  if (remainingDays !== null && remainingDays <= 30) {
    return {
      remainingDays,
      statusLabel: `Vence em ${remainingDays} dias`,
      statusTone: "warning",
      criticalityLabel: "Moderada",
      criticalityTone: "warning",
    };
  }
  return {
    remainingDays,
    statusLabel: "Válido",
    statusTone: "success",
    criticalityLabel: "Baixa",
    criticalityTone: "success",
  };
}

function buildTrainingIdentificationFields(
  training: Training,
  metrics: ReturnType<typeof resolveTrainingValidityMetrics>,
) {
  const companyName = resolveCompanyNameWithoutCnpj(
    training.company?.razao_social || training.company_id,
    training.company?.cnpj,
  );
  const companyCnpj =
    extractCompanyCnpj(training.company?.razao_social, training.company?.cnpj) ||
    "-";

  return [
    { label: "Treinamento", value: training.nome },
    { label: "Colaborador", value: training.user?.nome },
    { label: "NR/Código", value: training.nr_codigo },
    { label: "Empresa", value: companyName || training.company_id },
    { label: "CNPJ", value: companyCnpj },
    { label: "Status", value: metrics.statusLabel, tone: metrics.statusTone },
    {
      label: "Criticidade",
      value: metrics.criticalityLabel,
      tone: metrics.criticalityTone,
    },
    { label: "Validade", value: formatDate(training.data_vencimento) },
    { label: "Conclusão", value: formatDate(training.data_conclusao) },
    { label: "Vencimento", value: formatDate(training.data_vencimento) },
    {
      label: "Carga horária",
      value: training.carga_horaria ? `${training.carga_horaria}h` : "-",
    },
    {
      label: "Obrigatório para função",
      value: training.obrigatorio_para_funcao ? "Sim" : "Não",
    },
    {
      label: "Bloqueia operação",
      value: training.bloqueia_operacao_quando_vencido ? "Sim" : "Não",
      tone: (training.bloqueia_operacao_quando_vencido ? "danger" : "default") as MetadataFieldTone,
    },
    { label: "Auditor", value: training.auditado_por?.nome || "-" },
    { label: "Data auditoria", value: formatDate(training.data_auditoria) },
  ];
}

export async function drawTrainingBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  training: Training,
  signatures: Signature[],
  code: string,
  validationUrl: string,
) {
  const metrics = resolveTrainingValidityMetrics(training);
  const { remainingDays, statusLabel } = metrics;

  drawMetadataGrid(ctx, {
    title: "Identificação do treinamento",
    columns: 2,
    fields: buildTrainingIdentificationFields(training, metrics),
  });

  drawSemanticTable(ctx, {
    title: "Controle de validade e bloqueio",
    tone: "attendance",
    autoTable,
    head: [
      ["Status", "Conclusão", "Vencimento", "Bloqueio operacional", "Restante"],
    ],
    body: [
      [
        statusLabel,
        formatDate(training.data_conclusao),
        formatDate(training.data_vencimento),
        training.bloqueia_operacao_quando_vencido ? "Sim" : "Não",
        remainingDays === null ? "-" : `${remainingDays} dias`,
      ],
    ],
    semanticRules: { profile: "audit", columns: [0, 2, 3, 4] },
  });

  drawNarrativeSection(ctx, {
    title: "Certificado / referência",
    content: training.certificado_url || "Não informado.",
  });

  if (training.notas_auditoria) {
    drawNarrativeSection(ctx, {
      title: "Notas de auditoria",
      content: training.notas_auditoria,
    });
  }

  await drawGovernanceClosingBlock(ctx, {
    signatures: signatures.map((signature) => ({
      label: resolveSignatureTypeLabel(signature.type),
      name: resolveSignatureSignerName(signature),
      role: resolveSignatureSignerRole(signature),
      date: formatDate(signature.signed_at || signature.created_at),
      image: signature.signature_data ?? null,
    })),
    code,
    url: validationUrl,
    title: "Validação e autenticidade",
    subtitle: "Valide a autenticidade por QR Code ou código no portal público.",
  });
}
