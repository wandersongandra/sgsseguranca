import type { CatRecord } from "@/services/catsService";
import type { AutoTableFn, PdfContext } from "../core/types";
import {
  extractCompanyCnpj,
  formatCatAttachmentCategoryLabel,
  formatCatTipoLabel,
  formatDateTime,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
  sanitize,
} from "../core/format";
import {
  type AuthoritySignature,
  type MetadataFieldTone,
  drawGovernanceClosingBlock,
  drawMetadataGrid,
  drawNarrativeSection,
  drawSemanticTable,
} from "../components";

type CatAttachmentLike = {
  file_name?: string;
  category?: string;
  file_type?: string;
  uploaded_at?: string;
};

const CAT_STATUS_LABEL: Record<string, string> = {
  aberta: "Aberta",
  investigacao: "Em Investigação",
  fechada: "Fechada",
};

const CAT_GRAVIDADE_LABEL: Record<string, string> = {
  leve: "Leve",
  moderada: "Moderada",
  grave: "Grave",
  fatal: "Fatal",
};

function catStatusTone(status?: string): MetadataFieldTone {
  if (status === "aberta") return "danger";
  if (status === "investigacao") return "warning";
  if (status === "fechada") return "success";
  return "default";
}

function resolveCatCriticality(gravidade?: string): {
  label: string;
  tone: MetadataFieldTone;
} {
  const value = sanitize(gravidade).toLowerCase();
  if (value.includes("fatal")) return { label: "Crítica", tone: "danger" };
  if (value.includes("grave")) return { label: "Alta", tone: "danger" };
  if (value.includes("moderada")) return { label: "Moderada", tone: "warning" };
  return { label: "Baixa", tone: "success" };
}

function buildResponsibilitySignatures(cat: CatRecord): AuthoritySignature[] {
  const signatures: Array<AuthoritySignature | null> = [
    cat.opened_by?.nome
      ? {
          label: "Abertura",
          name: sanitize(cat.opened_by.nome),
          role: "Registro inicial da CAT",
          date: cat.opened_at || undefined,
          image: null,
          proofMode: "recorded",
        }
      : null,
    cat.investigated_by?.nome
      ? {
          label: "Investigação",
          name: sanitize(cat.investigated_by.nome),
          role: "Responsável pela investigação",
          date: cat.investigated_at || undefined,
          image: null,
          proofMode: "recorded",
        }
      : null,
    cat.closed_by?.nome
      ? {
          label: "Fechamento",
          name: sanitize(cat.closed_by.nome),
          role: "Responsável pelo encerramento",
          date: cat.closed_at || undefined,
          image: null,
          proofMode: "recorded",
        }
      : null,
  ];

  return signatures.filter((signature): signature is AuthoritySignature =>
    Boolean(signature),
  );
}

function formatCatAttachmentType(fileType?: string | null): string {
  const normalized = String(fileType || "").trim().toLowerCase();
  if (!normalized) return "Arquivo";
  if (normalized === "imagem" || normalized.startsWith("image/")) {
    return "Imagem";
  }
  if (normalized === "pdf" || normalized === "application/pdf" || normalized.includes("pdf")) {
    return "PDF";
  }
  if (normalized === "vídeo" || normalized === "video" || normalized.startsWith("video/")) {
    return "Vídeo";
  }
  return "Arquivo";
}

function buildCatIdentificationFields(cat: CatRecord) {
  const criticality = resolveCatCriticality(cat.gravidade);
  const statusLabel = CAT_STATUS_LABEL[cat.status] ?? sanitize(cat.status);
  const gravidadeLabel =
    CAT_GRAVIDADE_LABEL[cat.gravidade] ?? sanitize(cat.gravidade);
  const companyName = resolveCompanyNameWithoutCnpj(
    cat.company?.razao_social,
    cat.company?.cnpj,
  );
  const companyCnpj =
    extractCompanyCnpj(cat.company?.razao_social, cat.company?.cnpj) || "-";

  return [
    { label: "Número", value: cat.numero },
    { label: "Data da ocorrência", value: formatDateTime(cat.data_ocorrencia) },
    { label: "Empresa", value: companyName || "-" },
    { label: "CNPJ", value: companyCnpj },
    { label: "Obra/Setor", value: resolveSafeDisplayName(cat.site?.nome) },
    { label: "Colaborador", value: cat.worker?.nome || "-" },
    { label: "Local", value: cat.local_ocorrencia || "-" },
    { label: "Tipo", value: formatCatTipoLabel(cat.tipo) },
    { label: "Gravidade", value: gravidadeLabel, tone: criticality.tone },
    { label: "Aberta em", value: cat.opened_at ? formatDateTime(cat.opened_at) : "-" },
    {
      label: "Investigação iniciada em",
      value: cat.investigated_at ? formatDateTime(cat.investigated_at) : "-",
    },
    { label: "Fechada em", value: cat.closed_at ? formatDateTime(cat.closed_at) : "-" },
    { label: "Status atual", value: statusLabel, tone: catStatusTone(cat.status) },
    { label: "Anexos", value: String(cat.attachments?.length || 0) },
  ];
}

function drawCatNarratives(ctx: PdfContext, cat: CatRecord) {
  drawNarrativeSection(ctx, {
    title: "Descrição da ocorrência",
    content: cat.descricao,
  });

  if ((cat.pessoas_envolvidas || []).length) {
    drawNarrativeSection(ctx, {
      title: "Pessoas envolvidas",
      content: (cat.pessoas_envolvidas || []).join(", "),
    });
  }

  drawNarrativeSection(ctx, {
    title: "Ação imediata",
    content: cat.acao_imediata || "Não informada.",
  });

  if (cat.investigacao_detalhes || cat.causa_raiz) {
    drawNarrativeSection(ctx, {
      title: "Investigação e causa raiz",
      content: [cat.investigacao_detalhes, cat.causa_raiz]
        .filter(Boolean)
        .join("\n\n"),
    });
  }

  if (cat.plano_acao_fechamento || cat.licoes_aprendidas) {
    drawNarrativeSection(ctx, {
      title: "Fechamento e lições aprendidas",
      content: [cat.plano_acao_fechamento, cat.licoes_aprendidas]
        .filter(Boolean)
        .join("\n\n"),
    });
  }
}

export async function drawCatBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  cat: CatRecord,
  code: string,
  validationUrl: string,
) {
  drawMetadataGrid(ctx, {
    title: "Identificação da CAT",
    columns: 2,
    fields: buildCatIdentificationFields(cat),
  });

  drawCatNarratives(ctx, cat);

  if ((cat.attachments || []).length) {
    drawSemanticTable(ctx, {
      title: "Anexos e evidências",
      autoTable,
      head: [["Arquivo", "Categoria", "Tipo", "Data de upload"]],
      body: (cat.attachments || []).map((item: CatAttachmentLike) => [
        sanitize(item.file_name),
        formatCatAttachmentCategoryLabel(item.category),
        formatCatAttachmentType(item.file_type),
        formatDateTime(item.uploaded_at),
      ]),
      semanticRules: { profile: "audit", columns: [1, 2] },
      overrides: {
        styles: { fontSize: 8, cellPadding: 2.2 },
      },
    });
  }

  await drawGovernanceClosingBlock(ctx, {
    code,
    url: validationUrl,
    signatures: buildResponsibilitySignatures(cat),
    title: "Validação e autenticidade",
    subtitle: "Confira esta CAT pelo QR Code ou pelo link.",
  });
}
