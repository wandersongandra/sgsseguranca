import {
  OCORRENCIA_TIPO_LABEL,
  RDO_TURNO_LABEL,
  type Rdo,
} from "@/services/rdosService";
import type { AutoTableFn, PdfContext } from "../core/types";
import {
  extractCompanyCnpj,
  formatDate,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
  sanitize,
} from "../core/format";
import {
  drawEvidenceGallery,
  drawGovernanceClosingBlock,
  drawMetadataGrid,
  drawNarrativeSection,
  drawSemanticTable,
} from "../components";

import type { AuthoritySignature } from "../components";

type RdoLaborLike = {
  quantidade?: number | null;
  funcao?: string;
  turno?: string;
  horas?: number | string | null;
};

type RdoEquipmentLike = {
  nome?: string;
  quantidade?: number | null;
  horas_trabalhadas?: number | null;
  horas_ociosas?: number | null;
  observacao?: string;
};

type RdoMaterialLike = {
  descricao?: string;
  unidade?: string;
  quantidade?: number | null;
  fornecedor?: string;
};

type RdoServiceLike = {
  descricao?: string;
  percentual_concluido?: number | string | null;
  observacao?: string;
  fotos?: unknown[] | null;
};

type RdoActivityPhotoGalleryResolver = (
  activityIndex: number,
  photoIndex: number,
  photoReference: string | null,
) => Promise<string | null>;

type RdoOccurrenceLike = {
  tipo?: string;
  descricao?: string;
  hora?: string;
};

const FALLBACK_TURNO_LABEL: Record<string, string> = {
  manha: "Manhã",
  tarde: "Tarde",
  noite: "Noite",
};

const FALLBACK_OCORRENCIA_LABEL: Record<string, string> = {
  acidente: "Acidente",
  incidente: "Incidente",
  visita: "Visita",
  paralisacao: "Paralisação",
  outro: "Outro",
};

function buildClimateLabel(value?: string | null) {
  const labels: Record<string, string> = {
    ensolarado: "Ensolarado",
    nublado: "Nublado",
    chuvoso: "Chuvoso",
    parcialmente_nublado: "Parcialmente nublado",
  };

  return sanitize(labels[value || ""] || value || "-");
}

function buildShiftLabel(value?: string | null) {
  const key = String(value || "").trim().toLowerCase();
  const map = RDO_TURNO_LABEL ?? FALLBACK_TURNO_LABEL;
  return sanitize(map[key] || value || "-");
}

function buildOccurrenceTypeLabel(value?: string | null) {
  const key = String(value || "").trim().toLowerCase();
  const map = OCORRENCIA_TIPO_LABEL ?? FALLBACK_OCORRENCIA_LABEL;
  return sanitize(map[key] || value || "-");
}

function buildLocationLabel(rdo: Rdo) {
  const city = rdo.site?.cidade?.trim();
  const state = rdo.site?.estado?.trim();

  if (city && state) return `${city}/${state}`;
  if (city) return city;
  if (state) return state;
  return "-";
}

export const RDO_STATUS_LABEL: Record<string, string> = {
  rascunho: "Rascunho",
  enviado: "Enviado",
  aprovado: "Aprovado",
  cancelado: "Cancelado",
};

function buildTemperatureRange(rdo: Rdo) {
  if (rdo.temperatura_min == null && rdo.temperatura_max == null) {
    return "-";
  }

  const min = rdo.temperatura_min != null ? `${rdo.temperatura_min}°C` : "-";
  const max = rdo.temperatura_max != null ? `${rdo.temperatura_max}°C` : "-";
  return `${min} a ${max}`;
}

export async function drawRdoBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  rdo: Rdo,
  signatures: AuthoritySignature[],
  code: string,
  validationUrl: string,
  resolveActivityPhotoImageDataUrl?: RdoActivityPhotoGalleryResolver,
  strictEvidence = false,
) {
  const totalWorkers = (rdo.mao_de_obra || []).reduce(
    (sum: number, item: RdoLaborLike) => sum + (item.quantidade || 0),
    0,
  );
  const totalEquipment = (rdo.equipamentos || []).length;
  const totalMaterials = (rdo.materiais_recebidos || []).length;
  const totalServices = (rdo.servicos_executados || []).length;
  const totalOccurrences = (rdo.ocorrencias || []).length;

  const companyWithCnpj = rdo.company as
    | (Rdo["company"] & { cnpj?: string })
    | undefined;
  const companyCnpj = extractCompanyCnpj(
    rdo.company?.razao_social,
    companyWithCnpj?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    rdo.company?.razao_social,
    companyCnpj,
  );

  drawMetadataGrid(ctx, {
    title: "Identificação do documento",
    columns: 2,
    fields: [
      { label: "Número do RDO", value: rdo.numero },
      { label: "Data do registro", value: formatDate(rdo.data) },
      { label: "Obra / Unidade", value: resolveSafeDisplayName(rdo.site?.nome) },
      { label: "Cidade / UF", value: buildLocationLabel(rdo) },
      { label: "Empresa", value: companyName || "-" },
      { label: "CNPJ", value: companyCnpj || "-" },
      {
        label: "Responsável",
        value: resolveSafeDisplayName(rdo.responsavel?.nome),
      },
      {
        label: "Status operacional",
        value: RDO_STATUS_LABEL[rdo.status] ?? sanitize(rdo.status),
      },
      { label: "Condição do terreno", value: rdo.condicao_terreno || "-" },
    ],
  });

  drawMetadataGrid(ctx, {
    title: "Condições operacionais do dia",
    columns: 3,
    fields: [
      { label: "Clima manhã", value: buildClimateLabel(rdo.clima_manha) },
      { label: "Clima tarde", value: buildClimateLabel(rdo.clima_tarde) },
      { label: "Temperatura", value: buildTemperatureRange(rdo) },
      {
        label: "Acidente registrado",
        value: rdo.houve_acidente ? "Sim" : "Não",
        tone: rdo.houve_acidente ? "danger" : "default",
      },
      {
        label: "Paralisação",
        value: rdo.houve_paralisacao ? "Sim" : "Não",
        tone: rdo.houve_paralisacao ? "warning" : "default",
      },
      { label: "Motivo da paralisação", value: rdo.motivo_paralisacao || "-" },
    ],
  });

  if ((rdo.mao_de_obra || []).length > 0) {
    const workerUnit = totalWorkers === 1 ? "trabalhador" : "trabalhadores";
    drawSemanticTable(ctx, {
      title: `Mão de obra mobilizada (${totalWorkers} ${workerUnit})`,
      autoTable,
      head: [["Função", "Quantidade", "Turno", "Horas"]],
      body: (rdo.mao_de_obra || []).map((item: RdoLaborLike) => [
        sanitize(item.funcao),
        String(item.quantidade ?? 0),
        buildShiftLabel(item.turno),
        `${sanitize(item.horas ?? 0)} h`,
      ]),
      overrides: {
        tableWidth: ctx.contentWidth,
        styles: { fontSize: 7.6, cellPadding: 2 },
        columnStyles: {
          0: { cellWidth: 56 },
          1: { cellWidth: 26 },
          2: { cellWidth: 28 },
          3: { cellWidth: ctx.contentWidth - 56 - 26 - 28 },
        },
      },
    });
  }

  if ((rdo.equipamentos || []).length > 0) {
    drawSemanticTable(ctx, {
      title: `Equipamentos e disponibilidade (${totalEquipment})`,
      autoTable,
      head: [["Equipamento", "Qtd.", "H. trab.", "H. ociosas", "Observação"]],
      body: (rdo.equipamentos || []).map((item: RdoEquipmentLike) => [
        sanitize(item.nome),
        String(item.quantidade ?? 0),
        String(item.horas_trabalhadas ?? 0),
        String(item.horas_ociosas ?? 0),
        sanitize(item.observacao || "-"),
      ]),
      overrides: {
        tableWidth: ctx.contentWidth,
        styles: { fontSize: 7.6, cellPadding: 2 },
        columnStyles: {
          0: { cellWidth: 46 },
          1: { cellWidth: 16 },
          2: { cellWidth: 20 },
          3: { cellWidth: 22 },
          4: { cellWidth: ctx.contentWidth - 46 - 16 - 20 - 22 },
        },
      },
    });
  }

  if ((rdo.materiais_recebidos || []).length > 0) {
    drawSemanticTable(ctx, {
      title: `Materiais recebidos (${totalMaterials})`,
      autoTable,
      head: [["Descrição", "Unidade", "Quantidade", "Fornecedor"]],
      body: (rdo.materiais_recebidos || []).map((item: RdoMaterialLike) => [
        sanitize(item.descricao),
        sanitize(item.unidade),
        String(item.quantidade ?? 0),
        sanitize(item.fornecedor || "-"),
      ]),
      overrides: {
        tableWidth: ctx.contentWidth,
        styles: { fontSize: 7.6, cellPadding: 2 },
        columnStyles: {
          0: { cellWidth: 60 },
          1: { cellWidth: 20 },
          2: { cellWidth: 26 },
          3: { cellWidth: ctx.contentWidth - 60 - 20 - 26 },
        },
      },
    });
  }

  if ((rdo.servicos_executados || []).length > 0) {
    drawSemanticTable(ctx, {
      title: `Frentes e serviços executados (${totalServices})`,
      autoTable,
      head: [["Serviço executado", "% concl.", "Observação", "Fotos"]],
      body: (rdo.servicos_executados || []).map((item: RdoServiceLike) => [
        sanitize(item.descricao),
        `${sanitize(item.percentual_concluido ?? 0)}%`,
        sanitize(item.observacao || "-"),
        String(item.fotos?.length ?? 0),
      ]),
      overrides: {
        tableWidth: ctx.contentWidth,
        styles: { fontSize: 7.6, cellPadding: 2 },
        columnStyles: {
          0: { cellWidth: 60 },
          1: { cellWidth: 20 },
          2: { cellWidth: 44 },
          3: { cellWidth: ctx.contentWidth - 60 - 20 - 44 },
        },
      },
    });
  }

  if ((rdo.ocorrencias || []).length > 0) {
    drawSemanticTable(ctx, {
      title: `Ocorrências e registros do dia (${totalOccurrences})`,
      autoTable,
      head: [["Tipo", "Descrição", "Hora"]],
      body: (rdo.ocorrencias || []).map((item: RdoOccurrenceLike) => [
        buildOccurrenceTypeLabel(item.tipo),
        sanitize(item.descricao),
        sanitize(item.hora || "-"),
      ]),
      semanticRules: { columns: [0] },
      overrides: {
        tableWidth: ctx.contentWidth,
        styles: { fontSize: 7.6, cellPadding: 2 },
        columnStyles: {
          0: { cellWidth: 30 },
          1: { cellWidth: 110 },
          2: { cellWidth: ctx.contentWidth - 30 - 110 },
        },
      },
    });
  }

  const evidenceReferences = (rdo.servicos_executados || []).flatMap(
    (service: RdoServiceLike, activityIndex: number) =>
      (service.fotos || []).map((photoReference, photoIndex) => ({
        activityIndex,
        photoIndex,
        reference: typeof photoReference === "string" ? photoReference : "",
        service,
      })),
  );
  const evidenceItems = evidenceReferences.map(
    ({ activityIndex, photoIndex, reference, service }) => ({
      title: `Atividade ${activityIndex + 1} - Foto ${photoIndex + 1}`,
      description: sanitize(
        service.descricao || "Registro fotográfico de atividade.",
      ),
      meta: `Atividade ${activityIndex + 1} • Foto ${photoIndex + 1} • ${service.percentual_concluido ?? 0}% concluído`,
      source: reference || undefined,
    }),
  );

  if (evidenceItems.length > 0) {
    await drawEvidenceGallery(ctx, {
      title: `Galeria fotográfica das atividades (${evidenceItems.length})`,
      items: evidenceItems,
      strict: strictEvidence,
      resolveImageDataUrl: resolveActivityPhotoImageDataUrl
        ? async (_item, index) => {
            const target = evidenceReferences[index];
            if (!target) {
              return null;
            }

            return resolveActivityPhotoImageDataUrl(
              target.activityIndex,
              target.photoIndex,
              target.reference,
            );
          }
        : undefined,
    });
  }

  drawNarrativeSection(ctx, {
    title: "Observações gerais",
    content: rdo.observacoes,
  });

  drawNarrativeSection(ctx, {
    title: "Programação prevista para o próximo dia",
    content: rdo.programa_servicos_amanha,
  });

  await drawGovernanceClosingBlock(ctx, {
    signatures,
    code,
    url: validationUrl,
    title: "Assinaturas e verificação",
    subtitle: "Confira este RDO pelo QR Code ou pelo link.",
  });
}
