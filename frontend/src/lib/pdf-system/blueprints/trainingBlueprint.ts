import type { Training } from "@/services/trainingsService";
import type { Signature } from "@/services/signaturesService";
import type { AutoTableFn, PdfContext } from "../core/types";
import {
  extractCompanyCnpj,
  formatDate,
  resolveCompanyNameWithoutCnpj,
  sanitize,
} from "../core/format";
import { ensureSpace } from "../core/grid";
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

const DEFAULT_INTERNAL_RECEIPT_NOTICE =
  "Comprovante interno. Não substitui o certificado da NR-1 (1.7.1.1).";

function resolveTrainingValidityMetrics(training: Training): {
  statusLabel: string;
  statusTone: MetadataFieldTone;
  criticalityLabel: string;
  criticalityTone: MetadataFieldTone;
} {
  const formattedExpiry = formatDate(training.data_vencimento);
  const statusLabel =
    formattedExpiry && formattedExpiry !== "-"
      ? `Válido até ${formattedExpiry}`
      : "Sem validade";

  const criticalityLabel = training.bloqueia_operacao_quando_vencido
    ? "Alta"
    : "Baixa";
  const criticalityTone: MetadataFieldTone =
    training.bloqueia_operacao_quando_vencido ? "warning" : "success";

  return {
    statusLabel,
    statusTone: formattedExpiry && formattedExpiry !== "-" ? "success" : "default",
    criticalityLabel,
    criticalityTone,
  };
}

function drawInternalReceiptNotice(ctx: PdfContext, notice: string): void {
  const { doc, margin, contentWidth } = ctx;
  const textLines = doc.splitTextToSize(
    sanitize(notice),
    contentWidth - 8,
  ) as string[];
  const boxHeight = Math.max(8, textLines.length * 4 + 4);
  ensureSpace(ctx, boxHeight + 4);

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(margin, ctx.y, contentWidth, boxHeight, "FD");

  doc.setFillColor(180, 83, 9);
  doc.rect(margin, ctx.y, 1.5, boxHeight, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(120, 53, 15);
  doc.text(textLines, margin + 4, ctx.y + 5.2);

  ctx.y += boxHeight + 4;
}

function buildTrainingIdentificationFields(
  training: Training,
  metrics: ReturnType<typeof resolveTrainingValidityMetrics>,
) {
  const companyName = resolveCompanyNameWithoutCnpj(
    training.company?.razao_social,
    training.company?.cnpj,
  );
  const companyCnpj =
    extractCompanyCnpj(training.company?.razao_social, training.company?.cnpj) ||
    "-";

  return [
    { label: "Treinamento", value: training.nome },
    { label: "Colaborador", value: training.user?.nome },
    { label: "NR/Código", value: training.nr_codigo },
    { label: "Empresa", value: companyName || "-" },
    { label: "CNPJ", value: companyCnpj },
    { label: "Status", value: metrics.statusLabel, tone: metrics.statusTone },
    {
      label: "Criticidade",
      value: metrics.criticalityLabel,
      tone: metrics.criticalityTone,
    },
    { label: "Conclusão", value: formatDate(training.data_conclusao) },
    { label: "Vencimento", value: formatDate(training.data_vencimento) },
    {
      label: "Carga horária",
      value: training.carga_horaria ? `${training.carga_horaria}h` : "-",
    },
    {
      label: "Local de realização",
      value: training.local_realizacao || "-",
    },
    {
      label: "Responsável técnico",
      value: training.responsavel_tecnico?.nome || "-",
    },
    {
      label: "Obrigatório para função",
      value: training.obrigatorio_para_funcao ? "Sim" : "Não",
    },
    {
      label: "Bloqueia operação",
      value: training.bloqueia_operacao_quando_vencido ? "Sim" : "Não",
      tone: (training.bloqueia_operacao_quando_vencido
        ? "danger"
        : "default") as MetadataFieldTone,
    },
    { label: "Auditor", value: training.auditado_por?.nome || "-" },
    { label: "Data auditoria", value: formatDate(training.data_auditoria) },
  ];
}

function resolveTrainingSignatureLabel(
  training: Training,
  signature: Signature,
): string {
  if (signature.user_id && signature.user_id === training.user_id) {
    return "Trabalhador";
  }
  if (
    signature.user_id &&
    training.responsavel_tecnico_id &&
    signature.user_id === training.responsavel_tecnico_id
  ) {
    return "Responsável técnico";
  }
  return resolveSignatureTypeLabel(signature.type);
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
  const { statusLabel } = metrics;

  if (!training.certificate_readiness?.eligibleForCertificate) {
    drawInternalReceiptNotice(
      ctx,
      training.certificate_readiness?.notice || DEFAULT_INTERNAL_RECEIPT_NOTICE,
    );
  }

  drawMetadataGrid(ctx, {
    title: "Identificação do treinamento",
    columns: 2,
    fields: buildTrainingIdentificationFields(training, metrics),
  });

  drawSemanticTable(ctx, {
    title: "Controle de validade e bloqueio",
    tone: "attendance",
    autoTable,
    head: [["Status", "Conclusão", "Vencimento", "Bloqueio operacional"]],
    body: [
      [
        statusLabel,
        formatDate(training.data_conclusao),
        formatDate(training.data_vencimento),
        training.bloqueia_operacao_quando_vencido ? "Sim" : "Não",
      ],
    ],
    semanticRules: { profile: "audit", columns: [0, 2, 3] },
  });

  if (training.conteudo_programatico?.trim()) {
    drawNarrativeSection(ctx, {
      title: "Conteúdo programático",
      content: training.conteudo_programatico,
    });
  }

  if (Array.isArray(training.instrutores) && training.instrutores.length > 0) {
    drawSemanticTable(ctx, {
      title: "Instrutores",
      tone: "attendance",
      autoTable,
      head: [["Instrutor", "Qualificação"]],
      body: training.instrutores.map((instructor) => [
        sanitize(instructor.nome),
        sanitize(instructor.qualificacao),
      ]),
    });
  }

  if (training.certificado_url?.trim()) {
    drawNarrativeSection(ctx, {
      title: "Certificado / referência",
      content: training.certificado_url,
    });
  }

  if (training.notas_auditoria) {
    drawNarrativeSection(ctx, {
      title: "Notas de auditoria",
      content: training.notas_auditoria,
    });
  }

  await drawGovernanceClosingBlock(ctx, {
    signatures: signatures.map((signature) => ({
      label: resolveTrainingSignatureLabel(training, signature),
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
