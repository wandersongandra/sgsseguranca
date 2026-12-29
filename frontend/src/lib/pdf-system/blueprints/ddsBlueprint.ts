import type { Dds } from "@/services/ddsService";
import { DDS_STATUS_LABEL } from "@/services/ddsService";
import { formatVideoBytes } from "@/lib/videos/documentVideos";
import type {
  DdsApprovalAction,
  DdsApprovalRecord,
} from "@/services/ddsService";
import type { Signature } from "@/services/signaturesService";
import type { GovernedDocumentVideoAttachment } from "@/lib/videos/documentVideos";
import type { CellHookData } from "jspdf-autotable";
import type { AutoTableFn, PdfContext } from "../core/types";
import {
  extractCompanyCnpj,
  formatDate,
  formatDateTime,
  formatRoleLabel,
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
import {
  resolveSignatureSignerName,
  resolveSignatureSignerRole,
  resolveSignatureTypeLabel,
} from "../signaturePresentation";

const TEAM_PHOTO_REUSE_JUSTIFICATION_TYPE = "team_photo_reuse_justification";
const TEAM_PHOTO_SIGNATURE_PATTERN = /^team_photo_\d+$/i;

const APPROVAL_BASE_WIDTHS = [36, 42, 20, 28, 28, 26];
const ATTENDANCE_SIGNED_BASE_WIDTHS = [10, 64, 44, 34, 28];
const ATTENDANCE_UNSIGNED_BASE_WIDTHS = [10, 102, 68];

type TeamPhotoEvidence = {
  imageData?: string;
  capturedAt?: string;
  hash?: string;
  metadata?: {
    latitude?: number;
    longitude?: number;
    accuracy?: number;
  };
};

type DdsParticipantLike = { id?: string; nome?: string; funcao?: string | null };

const AUDIT_RESULT_LABEL: Record<string, string> = {
  Conforme: "Conforme",
  "Não Conforme": "Não Conforme",
  Observação: "Observação",
  CONFORME: "Conforme",
  NAO_CONFORME: "Não Conforme",
  OBSERVACAO: "Observação",
};

const APPROVAL_STATUS_LABEL: Record<DdsApprovalAction, string> = {
  pending: "Pendente",
  approved: "Aprovado",
  rejected: "Reprovado",
  canceled: "Cancelado",
  reopened: "Reaberto",
};

function scaleColumnWidths(base: number[], contentWidth: number): number[] {
  const baseSum = base.reduce((sum, w) => sum + w, 0);
  if (Math.abs(contentWidth - baseSum) < 0.01) {
    return [...base];
  }
  const factor = contentWidth / baseSum;
  const scaled = base.map((w) => Number((w * factor).toFixed(2)));
  const currentSum = scaled.reduce((sum, w) => sum + w, 0);
  scaled[scaled.length - 1] = Number(
    (scaled[scaled.length - 1]! + (contentWidth - currentSum)).toFixed(2),
  );
  return scaled;
}

function toColumnStyles(widths: number[]): Record<number, { cellWidth: number }> {
  const styles: Record<number, { cellWidth: number }> = {};
  widths.forEach((cellWidth, idx) => {
    styles[idx] = { cellWidth };
  });
  return styles;
}

function approvalStatusLabel(action?: string | null): string {
  if (!action) return "Não registrado";
  return APPROVAL_STATUS_LABEL[action as DdsApprovalAction] ?? sanitize(action);
}

function approvalActorLabel(event?: DdsApprovalRecord): string {
  return sanitize(event?.actor?.nome || event?.actor_user_id || "-");
}

function compactPdfFileName(value?: string | null): string {
  return sanitize(value || "video");
}

function findDecisionEvent(
  events: DdsApprovalRecord[],
  cycle: number | null | undefined,
  levelOrder: number,
): DdsApprovalRecord | undefined {
  return [...events]
    .reverse()
    .find(
      (event) =>
        event.cycle === cycle &&
        event.level_order === levelOrder &&
        ["approved", "rejected", "canceled"].includes(event.action),
    );
}

function isTeamPhotoSignature(type?: string): boolean {
  return Boolean(type && TEAM_PHOTO_SIGNATURE_PATTERN.test(type));
}

function parseTeamPhoto(signature: Signature): TeamPhotoEvidence | null {
  const payload = String(signature.signature_data || "").trim();
  if (!payload) {
    return null;
  }

  try {
    const parsed = JSON.parse(payload) as
      | (TeamPhotoEvidence & { image_data?: string; captured_at?: string })
      | null;
    if (!parsed) {
      return null;
    }

    const imageData = String(
      parsed.imageData || parsed.image_data || "",
    ).trim();
    if (!imageData) {
      return null;
    }

    return {
      imageData,
      capturedAt:
        typeof parsed.capturedAt === "string"
          ? parsed.capturedAt
          : typeof parsed.captured_at === "string"
            ? parsed.captured_at
            : signature.created_at,
      hash: typeof parsed.hash === "string" ? parsed.hash : undefined,
      metadata: parsed.metadata
        ? {
            latitude:
              typeof parsed.metadata.latitude === "number"
                ? parsed.metadata.latitude
                : undefined,
            longitude:
              typeof parsed.metadata.longitude === "number"
                ? parsed.metadata.longitude
                : undefined,
            accuracy:
              typeof parsed.metadata.accuracy === "number"
                ? parsed.metadata.accuracy
                : undefined,
          }
        : undefined,
    };
  } catch {
    if (payload.startsWith("data:image/")) {
      return {
        imageData: payload,
        capturedAt: signature.created_at,
      };
    }
    return null;
  }
}

function isHmacSignatureRecord(signature: Signature): boolean {
  if (signature.type === "hmac") return true;
  const raw = String(signature.signature_data || "").trim();
  return !raw.startsWith("data:image") && /^[a-f0-9]{64}$/i.test(raw);
}

function inferImageFormat(dataUrl: string): "PNG" | "JPEG" | "WEBP" {
  const lower = dataUrl.slice(0, 40).toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return "JPEG";
  if (lower.includes("webp")) return "WEBP";
  return "PNG";
}

function resolveClosingSignerLabel(dds: Dds, signature: Signature): string {
  if (dds.facilitador_id && signature.user_id === dds.facilitador_id) {
    return "Facilitador";
  }
  return resolveSignatureTypeLabel(signature.type);
}

function classifyAttendanceSignature(signature?: Signature): {
  text: string;
  inlineImage: string | null;
  dateText: string;
} {
  if (!signature) {
    return { text: "Não assinou", inlineImage: null, dateText: "-" };
  }

  const dateText = formatDateTime(signature.signed_at || signature.created_at);

  if (isHmacSignatureRecord(signature)) {
    return { text: "PIN confirmado", inlineImage: null, dateText };
  }

  const rawData = String(signature.signature_data || "").trim();
  if (rawData.startsWith("data:image/")) {
    return { text: "", inlineImage: rawData, dateText };
  }

  const normalizedType = String(signature.type || "").trim().toLowerCase();
  if (normalizedType === "acknowledgement" || normalizedType === "simple") {
    return { text: "Aceite eletrônico", inlineImage: null, dateText };
  }

  return { text: "Assinatura registrada", inlineImage: null, dateText };
}

function drawAttendanceInlineSignature(
  ctx: PdfContext,
  imageData: string,
  cell: { x: number; y: number; width: number; height: number },
) {
  const { doc, theme } = ctx;
  const maxW = Math.min(28, Math.max(4, cell.width - 3));
  const maxH = Math.min(7, Math.max(3, cell.height - 1.6));

  try {
    let drawW = maxW;
    let drawH = maxH;
    try {
      const props = doc.getImageProperties(imageData as unknown as string);
      const ratio = Math.min(
        maxW / Math.max(1, props.width),
        maxH / Math.max(1, props.height),
      );
      drawW = props.width * ratio;
      drawH = props.height * ratio;
    } catch {
      // Mantém caixa máxima segura caso o parser não extraia dimensões.
    }
    const imgX = cell.x + (cell.width - drawW) / 2;
    const imgY = cell.y + (cell.height - drawH) / 2;
    doc.addImage(
      imageData,
      inferImageFormat(imageData),
      imgX,
      imgY,
      drawW,
      drawH,
    );
  } catch {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...theme.tone.textMuted);
    doc.text(
      "Assinatura registrada",
      cell.x + cell.width / 2,
      cell.y + cell.height / 2 + 1,
      { align: "center" },
    );
  }
}

function drawApprovalsTable(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  approvalFlow: NonNullable<Dds["approval_flow"]>,
) {
  if (approvalFlow.activeCycle == null || approvalFlow.steps.length === 0) {
    return;
  }

  const widths = scaleColumnWidths(APPROVAL_BASE_WIDTHS, ctx.contentWidth);

  drawSemanticTable(ctx, {
    title: "Aprovações",
    autoTable,
    head: [
      [
        "Etapa",
        "Perfil",
        "Status",
        "Responsável",
        "Data e hora",
        "Assinatura",
      ],
    ],
    semanticRules: {
      columns: [2],
      keywordOverrides: { danger: ["cancelado", "cancelad"] },
    },
    body: approvalFlow.steps.map((step) => {
      const decisionEvent = findDecisionEvent(
        approvalFlow.events,
        approvalFlow.activeCycle,
        step.level_order,
      );
      const decidedAt = decisionEvent?.event_at || step.decided_at;
      return [
        sanitize(step.title),
        formatRoleLabel(step.approver_role),
        approvalStatusLabel(step.status),
        decisionEvent ? approvalActorLabel(decisionEvent) : "-",
        decidedAt ? formatDateTime(decidedAt) : "-",
        step.actor_signature_hash ? "PIN confirmado" : "-",
      ];
    }),
    overrides: {
      tableWidth: ctx.contentWidth,
      styles: {
        font: "helvetica",
        fontSize: 7.5,
        textColor: ctx.theme.tone.textPrimary,
        lineColor: [203, 213, 225],
        lineWidth: 0.18,
        cellPadding: 1.5,
        overflow: "linebreak",
        valign: "middle",
      },
      columnStyles: toColumnStyles(widths),
    },
  });
}

function drawAttendanceTable(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  participants: DdsParticipantLike[],
  participantCount: number,
  signatureByUserId: Map<string, Signature>,
) {
  if (participants.length === 0) return;

  const anySigned = participants.some((p) =>
    Boolean(p.id && signatureByUserId.has(p.id)),
  );
  const title = `Lista de presença (${participantCount})`;

  if (!anySigned) {
    const widths = scaleColumnWidths(
      ATTENDANCE_UNSIGNED_BASE_WIDTHS,
      ctx.contentWidth,
    );
    drawSemanticTable(ctx, {
      title,
      autoTable,
      head: [["#", "Nome", "Função"]],
      body: participants.map((participant, index) => [
        index + 1,
        sanitize(participant.nome),
        sanitize(participant.funcao),
      ]),
      semanticRules: false,
      overrides: {
        tableWidth: ctx.contentWidth,
        styles: {
          font: "helvetica",
          fontSize: 7.6,
          textColor: ctx.theme.tone.textPrimary,
          lineColor: [203, 213, 225],
          lineWidth: 0.18,
          cellPadding: 1.8,
          minCellHeight: 8.6,
          overflow: "linebreak",
          valign: "middle",
        },
        columnStyles: toColumnStyles(widths),
      },
    });
    return;
  }

  const widths = scaleColumnWidths(
    ATTENDANCE_SIGNED_BASE_WIDTHS,
    ctx.contentWidth,
  );
  const inlineImages = new Map<number, string>();
  const body = participants.map((participant, index) => {
    const sig = participant.id
      ? signatureByUserId.get(participant.id)
      : undefined;
    const classified = classifyAttendanceSignature(sig);
    if (classified.inlineImage) {
      inlineImages.set(index, classified.inlineImage);
    }
    return [
      index + 1,
      sanitize(participant.nome),
      sanitize(participant.funcao),
      classified.text,
      classified.dateText,
    ];
  });

  drawSemanticTable(ctx, {
    title,
    autoTable,
    head: [["#", "Nome", "Função", "Assinatura", "Data e hora"]],
    body,
    semanticRules: false,
    overrides: {
      tableWidth: ctx.contentWidth,
      styles: {
        font: "helvetica",
        fontSize: 7.4,
        textColor: ctx.theme.tone.textPrimary,
        lineColor: [203, 213, 225],
        lineWidth: 0.18,
        cellPadding: 1.5,
        minCellHeight: 8.6,
        overflow: "linebreak",
        valign: "middle",
      },
      columnStyles: {
        ...toColumnStyles(widths),
        3: { cellWidth: widths[3], halign: "center" },
      },
      didParseCell: (data: CellHookData) => {
        if (data.section !== "body" || data.column.index !== 3) return;
        const text = String(data.cell.raw ?? "");
        if (text === "Não assinou") {
          data.cell.styles.textColor = ctx.theme.tone.danger;
          data.cell.styles.fontStyle = "bold";
        } else if (
          text === "PIN confirmado" ||
          text === "Aceite eletrônico"
        ) {
          data.cell.styles.textColor = ctx.theme.tone.brand;
          data.cell.styles.fontStyle = "bold";
        } else if (text === "Assinatura registrada") {
          data.cell.styles.textColor = ctx.theme.tone.textMuted;
        }
      },
      didDrawCell: (data: CellHookData) => {
        if (data.section !== "body" || data.column.index !== 3) return;
        const imageData = inlineImages.get(data.row.index);
        if (!imageData) return;
        drawAttendanceInlineSignature(ctx, imageData, data.cell);
      },
    },
  });
}

export async function drawDdsBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  dds: Dds,
  signatures: Signature[],
  videoAttachments: GovernedDocumentVideoAttachment[],
  code: string,
  validationUrl: string,
) {
  const participants = (dds.participants || []) as DdsParticipantLike[];
  const participantCount = dds.participant_count ?? participants.length;
  const teamPhotos = signatures
    .filter((signature) => isTeamPhotoSignature(signature.type))
    .map((signature) => parseTeamPhoto(signature))
    .filter((photo): photo is TeamPhotoEvidence => Boolean(photo));
  const participantSignatures = signatures.filter(
    (signature) =>
      !isTeamPhotoSignature(signature.type) &&
      signature.type !== TEAM_PHOTO_REUSE_JUSTIFICATION_TYPE,
  );

  const companyWithCnpj = dds.company as
    | (Dds["company"] & { cnpj?: string })
    | undefined;
  const companyCnpj = extractCompanyCnpj(
    dds.company?.razao_social,
    companyWithCnpj?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    dds.company?.razao_social,
    companyCnpj,
  );

  drawNarrativeSection(ctx, {
    title: "Tema",
    content: dds.tema,
  });

  drawNarrativeSection(ctx, {
    title: "Conteúdo",
    content: dds.conteudo,
  });

  drawMetadataGrid(ctx, {
    title: "Identificação",
    columns: 2,
    fields: [
      { label: "Código", value: code },
      {
        label: "Status",
        value: DDS_STATUS_LABEL[dds.status] ?? sanitize(dds.status),
      },
      { label: "Empresa", value: companyName || "-" },
      { label: "CNPJ", value: companyCnpj || "-" },
      { label: "Data do DDS", value: formatDate(dds.data) },
      { label: "Site / Obra", value: resolveSafeDisplayName(dds.site?.nome) },
      { label: "Facilitador", value: dds.facilitador?.nome },
      { label: "Participantes", value: participantCount },
      { label: "Fotos registradas", value: teamPhotos.length },
      { label: "Revisão", value: `v${dds.version ?? 1}` },
    ],
  });

  if (
    dds.status === "auditado" &&
    (dds.resultado_auditoria || dds.data_auditoria || dds.auditado_por)
  ) {
    drawMetadataGrid(ctx, {
      title: "Resultado da auditoria",
      columns: 2,
      fields: [
        { label: "Auditado por", value: dds.auditado_por?.nome },
        { label: "Data da auditoria", value: formatDate(dds.data_auditoria) },
        {
          label: "Resultado",
          value:
            AUDIT_RESULT_LABEL[dds.resultado_auditoria as string] ??
            sanitize(dds.resultado_auditoria as string | undefined),
        },
      ],
    });

    if (dds.notas_auditoria) {
      drawNarrativeSection(ctx, {
        title: "Notas da auditoria",
        content: dds.notas_auditoria,
      });
    }
  }

  if (dds.approval_flow) {
    drawApprovalsTable(ctx, autoTable, dds.approval_flow);
  }

  if (dds.photo_reuse_justification) {
    drawNarrativeSection(ctx, {
      title: "Justificativa de reutilização de fotos",
      content: dds.photo_reuse_justification,
    });
  }

  const signatureByUserId = new Map<string, Signature>();
  for (const sig of participantSignatures) {
    if (sig.user_id && !signatureByUserId.has(sig.user_id)) {
      signatureByUserId.set(sig.user_id, sig);
    }
  }

  const participantUserIds = new Set<string>(
    participants
      .map((participant) => participant.id)
      .filter((id): id is string => Boolean(id)),
  );

  drawAttendanceTable(
    ctx,
    autoTable,
    participants,
    participantCount,
    signatureByUserId,
  );

  await drawEvidenceGallery(ctx, {
    title: "Registro fotográfico da equipe",
    items: teamPhotos.map((photo, index) => {
      const metaParts = [
        photo.capturedAt
          ? `Capturada em: ${formatDateTime(photo.capturedAt)}`
          : undefined,
        photo.hash ? `Hash: ${sanitize(String(photo.hash))}` : undefined,
        photo.metadata?.latitude != null && photo.metadata?.longitude != null
          ? `GPS: ${photo.metadata.latitude.toFixed(4)}° / ${photo.metadata.longitude.toFixed(4)}°${photo.metadata.accuracy ? ` (±${photo.metadata.accuracy}m)` : ""}`
          : undefined,
      ];

      return {
        title: `Foto da equipe ${index + 1}`,
        description:
          "Evidência fotográfica registrada no DDS para comprovar participação da equipe e contexto de campo.",
        meta: metaParts.filter(Boolean).join(" | "),
        source: photo.imageData,
      };
    }),
  });

  const availableVideos = (videoAttachments || []).filter(
    (video) =>
      video.availability === "stored" ||
      video.availability === "registered_without_signed_url",
  );
  if (availableVideos.length > 0) {
    drawSemanticTable(ctx, {
      title: `Vídeos governados (${availableVideos.length})`,
      autoTable,
      head: [["Arquivo", "Tipo", "Tamanho", "Enviado em", "Hash"]],
      body: availableVideos.map((video) => [
        compactPdfFileName(video.original_name),
        sanitize(video.mime_type || "-"),
        formatVideoBytes(video.size_bytes),
        formatDateTime(video.uploaded_at || video.created_at),
        video.file_hash ? sanitize(video.file_hash) : "-",
      ]),
      overrides: {
        tableWidth: ctx.contentWidth,
        columnStyles: {
          0: { cellWidth: 50 },
          1: { cellWidth: 24 },
          2: { cellWidth: 22 },
          3: { cellWidth: 38 },
          4: { cellWidth: ctx.contentWidth - 134 },
        },
      },
    });
  }

  const closingSignatures = participantSignatures.filter(
    (signature) =>
      !(signature.user_id && participantUserIds.has(signature.user_id)),
  );

  await drawGovernanceClosingBlock(ctx, {
    signatures: closingSignatures.map((signature) => ({
      label: resolveClosingSignerLabel(dds, signature),
      name: resolveSignatureSignerName(signature),
      role: resolveSignatureSignerRole(signature),
      date: formatDateTime(signature.signed_at || signature.created_at),
      image: signature.signature_data ?? null,
      signatureType: signature.type,
      signatureHash: signature.signature_hash ?? null,
    })),
    code,
    url: validationUrl,
    hash: dds.final_pdf_hash_sha256 || undefined,
    title: "Autenticidade e verificação",
    subtitle: "Confira este DDS pelo QR Code ou pelo link.",
  });
}
