import type { Dds } from "@/services/ddsService";
import { formatVideoBytes } from "@/lib/videos/documentVideos";
import type {
  DdsApprovalAction,
  DdsApprovalRecord,
} from "@/services/ddsService";
import type { Signature } from "@/services/signaturesService";
import type { GovernedDocumentVideoAttachment } from "@/lib/videos/documentVideos";
import type { AutoTableFn, PdfContext } from "../core/types";
import { formatDate, formatDateTime, sanitize } from "../core/format";
import {
  drawEditorialSection,
  drawEvidenceGallery,
  drawGovernanceClosingBlock,
  drawSemanticTable,
} from "../components";
import { drawParticipantTable } from "../tables";
import {
  resolveSignatureSignerName,
  resolveSignatureSignerRole,
} from "../signaturePresentation";

const TEAM_PHOTO_REUSE_JUSTIFICATION_TYPE = "team_photo_reuse_justification";
const TEAM_PHOTO_SIGNATURE_PATTERN = /^team_photo_\d+$/i;

// Mapeamento de tipos técnicos de assinatura para rótulos legíveis em PT-BR.
const SIGNATURE_TYPE_LABEL: Record<string, string> = {
  digital: "Participante",
  facilitador: "Facilitador",
  supervisor: "Supervisor",
  gestor: "Gestor",
  coordenador: "Coordenador",
  auditor: "Auditor",
  responsavel: "Responsável",
  lider: "Líder",
  encarregado: "Encarregado",
  tecnico: "Técnico",
  operador: "Operador",
};

function resolveDdsSignatureLabel(type?: string): string {
  if (!type) return "Signatário";
  const key = type.toLowerCase().trim();
  return SIGNATURE_TYPE_LABEL[key] ?? sanitize(type);
}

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

// Mapeia os valores canônicos da entidade AuditResult para labels legíveis.
// Os valores já vêm formatados do backend (ex: "Não Conforme"), mas este mapa
// serve de fallback para variações antigas ou vindas de migração.
const AUDIT_RESULT_LABEL: Record<string, string> = {
  Conforme: "Conforme",
  "Não Conforme": "Não Conforme",
  Observação: "Observação",
  // Aliases de versões anteriores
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

function approvalStatusLabel(action?: string | null): string {
  if (!action) return "Não registrado";
  return APPROVAL_STATUS_LABEL[action as DdsApprovalAction] ?? sanitize(action);
}

function approvalActorLabel(event?: DdsApprovalRecord): string {
  return sanitize(event?.actor?.nome || event?.actor_user_id || "Sistema");
}

function eventHashPreview(hash?: string | null): string {
  return hash ? `${hash.slice(0, 12)}...` : "Não registrado";
}

function signatureHashPreview(hash?: string | null): string {
  return hash ? `${hash.slice(0, 12)}...` : "Não registrada";
}

function approvalTrailPreview(event: DdsApprovalRecord): string {
  const parts = [
    event.actor_signature_hash
      ? `Ass: ${signatureHashPreview(event.actor_signature_hash)}`
      : null,
    event.previous_event_hash
      ? `Ant: ${eventHashPreview(event.previous_event_hash)}`
      : null,
    `Evt: ${eventHashPreview(event.event_hash)}`,
  ].filter(Boolean);

  return parts.join(" | ");
}

function compactPdfFileName(value?: string | null): string {
  const fileName = sanitize(value || "video");
  if (fileName.length <= 24) {
    return fileName;
  }
  const extensionIndex = fileName.lastIndexOf(".");
  const extension =
    extensionIndex > 0 ? fileName.slice(extensionIndex).slice(0, 8) : "";
  const base = extension ? fileName.slice(0, extensionIndex) : fileName;
  return `${base.slice(0, Math.max(12, 21 - extension.length))}...${extension}`;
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

export async function drawDdsBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  dds: Dds,
  signatures: Signature[],
  videoAttachments: GovernedDocumentVideoAttachment[],
  code: string,
  validationUrl: string,
) {
  const participantCount =
    dds.participant_count ?? dds.participants?.length ?? 0;
  const teamPhotos = signatures
    .filter((signature) => isTeamPhotoSignature(signature.type))
    .map((signature) => parseTeamPhoto(signature))
    .filter((photo): photo is TeamPhotoEvidence => Boolean(photo));
  const participantSignatures = signatures.filter(
    (signature) =>
      !isTeamPhotoSignature(signature.type) &&
      signature.type !== TEAM_PHOTO_REUSE_JUSTIFICATION_TYPE,
  );

  drawEditorialSection(ctx, { title: "Tema", content: dds.tema });
  drawEditorialSection(ctx, {
    title: "Orientação de segurança",
    content: dds.conteudo,
  });

  const signedUserIds = new Set<string>(
    participantSignatures
      .filter((signature) => Boolean(signature.user_id))
      .map((signature) => signature.user_id as string),
  );

  drawParticipantTable(
    ctx,
    autoTable,
    `Participantes (${participantCount})`,
    (dds.participants || []).map((participant: DdsParticipantLike) => ({
      name: participant.nome,
      role: participant.funcao,
      userId: participant.id,
    })),
    signedUserIds.size > 0 ? signedUserIds : undefined,
    "editorial",
  );

  await drawEvidenceGallery(ctx, {
    title: "Registro fotográfico da equipe",
    appearance: "editorial",
    items: teamPhotos.map((photo, index) => {
      const metaParts = [
        photo.capturedAt
          ? `Capturada em: ${formatDateTime(photo.capturedAt)}`
          : undefined,
        photo.hash ? `Hash: ${String(photo.hash).slice(0, 32)}...` : undefined,
        photo.metadata?.latitude != null && photo.metadata?.longitude != null
          ? `GPS: ${photo.metadata.latitude.toFixed(4)}° / ${photo.metadata.longitude.toFixed(4)}°${photo.metadata.accuracy ? ` (±${photo.metadata.accuracy}m)` : ""}`
          : undefined,
      ];

      return {
        title: `Foto da equipe ${index + 1}`,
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
      tone: "default",
      appearance: "editorial",
      semanticRules: false,
      autoTable,
      head: [["Arquivo", "Tipo", "Tamanho", "Enviado em", "Hash"]],
      body: availableVideos.map((video) => [
        compactPdfFileName(video.original_name),
        sanitize(video.mime_type || "-"),
        formatVideoBytes(video.size_bytes),
        formatDateTime(video.uploaded_at || video.created_at),
        video.file_hash ? `${video.file_hash.slice(0, 16)}...` : "-",
      ]),
      overrides: {
        tableWidth: ctx.contentWidth - 4,
        headStyles: {
          fillColor: ctx.theme.tone.surfaceMuted,
          textColor: ctx.theme.tone.textPrimary,
          lineColor: ctx.theme.tone.border,
          lineWidth: 0.16,
        },
        columnStyles: {
          0: { cellWidth: 50 },
          1: { cellWidth: 24 },
          2: { cellWidth: 20 },
          3: { cellWidth: 38 },
          4: { cellWidth: 42 },
        },
      },
    });
  }

  if (dds.photo_reuse_justification) {
    drawEditorialSection(ctx, {
      title: "Justificativa de reutilização de fotos",
      content: dds.photo_reuse_justification,
    });
  }

  // Seção de auditoria — exibida apenas quando o DDS foi auditado.
  if (
    dds.status === "auditado" &&
    (dds.resultado_auditoria || dds.data_auditoria || dds.auditado_por)
  ) {
    const auditSummary = [
      dds.resultado_auditoria
        ? `Resultado: ${AUDIT_RESULT_LABEL[dds.resultado_auditoria as string] ?? sanitize(dds.resultado_auditoria as string | undefined)}`
        : undefined,
      dds.auditado_por?.nome
        ? `Auditado por: ${sanitize(dds.auditado_por.nome)}`
        : undefined,
      dds.data_auditoria
        ? `Data: ${formatDate(dds.data_auditoria)}`
        : undefined,
    ].filter(Boolean).join(" · ");

    drawEditorialSection(ctx, {
      title: "Auditoria",
      content: auditSummary,
    });

    if (dds.notas_auditoria) {
      drawEditorialSection(ctx, {
        title: "Observações da auditoria",
        content: dds.notas_auditoria,
      });
    }
  }

  const issuanceDetails = [
    dds.emitted_by?.nome
      ? `Emitido por: ${sanitize(dds.emitted_by.nome)}`
      : undefined,
    dds.emitted_ip ? `IP de emissão: ${sanitize(dds.emitted_ip)}` : undefined,
  ].filter(Boolean).join(" · ");
  if (issuanceDetails) {
    drawEditorialSection(ctx, {
      title: "Registro de emissão",
      content: issuanceDetails,
    });
  }

  if (dds.approval_flow && dds.approval_flow.activeCycle != null) {
    const approvalFlow = dds.approval_flow;
    const activeCycleEvents = approvalFlow.events.filter(
      (event) => event.cycle === approvalFlow.activeCycle,
    );
    const finalApprovalEvent = [...activeCycleEvents]
      .reverse()
      .find((event) => event.action === "approved");
    const latestEvent = approvalFlow.events[approvalFlow.events.length - 1];

    const approvalSummary = [
      `Status: ${approvalStatusLabel(approvalFlow.status)}`,
      `Ciclo: ${approvalFlow.activeCycle}`,
      `Etapas: ${approvalFlow.steps.length}`,
      finalApprovalEvent
        ? `Aprovador final: ${approvalActorLabel(finalApprovalEvent)}`
        : undefined,
      latestEvent
        ? `Último evento: ${approvalStatusLabel(latestEvent.action)} em ${formatDateTime(latestEvent.event_at)}`
        : "Sem eventos registrados",
      latestEvent
        ? `Hash da trilha: ${eventHashPreview(latestEvent.event_hash)}`
        : undefined,
    ].filter(Boolean).join(" · ");

    drawEditorialSection(ctx, {
      title: "Fluxo de aprovação",
      content: approvalSummary,
    });

    if (approvalFlow.steps.length > 0) {
      drawSemanticTable(ctx, {
        title: "Etapas de aprovação",
        tone: "default",
        appearance: "editorial",
        semanticRules: false,
        autoTable,
        head: [
          [
            "Nível",
            "Etapa",
            "Perfil",
            "Status",
            "Decisão",
            "Assinatura",
            "Hash",
          ],
        ],
        body: approvalFlow.steps.map((step) => {
          const decisionEvent = findDecisionEvent(
            approvalFlow.events,
            approvalFlow.activeCycle,
            step.level_order,
          );
          return [
            step.level_order,
            sanitize(step.title),
            sanitize(step.approver_role),
            approvalStatusLabel(step.status),
            decisionEvent
              ? `${approvalActorLabel(decisionEvent)} | ${formatDateTime(decisionEvent.event_at)}`
              : "Pendente",
            step.actor_signature_hash
              ? `${signatureHashPreview(step.actor_signature_hash)} | ${formatDateTime(step.actor_signature_signed_at)}`
              : "Sem assinatura",
            eventHashPreview(step.event_hash),
          ];
        }),
        overrides: {
          tableWidth: ctx.contentWidth - 8,
          headStyles: {
            fillColor: ctx.theme.tone.surfaceMuted,
            textColor: ctx.theme.tone.textPrimary,
            lineColor: ctx.theme.tone.border,
            lineWidth: 0.16,
          },
          columnStyles: {
            0: { cellWidth: 10 },
            1: { cellWidth: 31 },
            2: { cellWidth: 22 },
            3: { cellWidth: 16 },
            4: { cellWidth: 31 },
            5: { cellWidth: 34 },
            6: { cellWidth: 20 },
          },
        },
      });
    }

    if (approvalFlow.events.length > 0) {
      drawSemanticTable(ctx, {
        title: "Histórico técnico de aprovação",
        tone: "default",
        appearance: "editorial",
        semanticRules: false,
        autoTable,
        head: [
          [
            "Data/hora",
            "Ação",
            "Ator",
            "Rastro técnico",
          ],
        ],
        body: approvalFlow.events.map((event) => [
          formatDateTime(event.event_at),
          approvalStatusLabel(event.action),
          approvalActorLabel(event),
          approvalTrailPreview(event),
        ]),
        overrides: {
          tableWidth: ctx.contentWidth - 8,
          headStyles: {
            fillColor: ctx.theme.tone.surfaceMuted,
            textColor: ctx.theme.tone.textPrimary,
            lineColor: ctx.theme.tone.border,
            lineWidth: 0.16,
          },
          columnStyles: {
            0: { cellWidth: 24 },
            1: { cellWidth: 18 },
            2: { cellWidth: 24 },
            3: { cellWidth: 94 },
          },
        },
      });
    }
  }

  await drawGovernanceClosingBlock(ctx, {
    signatures: participantSignatures.map((signature) => ({
      label: resolveDdsSignatureLabel(signature.type),
      name: resolveSignatureSignerName(signature),
      role: resolveSignatureSignerRole(signature),
      date: formatDate(signature.signed_at || signature.created_at),
      image: signature.signature_data ?? null,
    })),
    code,
    url: validationUrl,
    hash: dds.final_pdf_hash_sha256 || undefined,
    title: "Governança e autenticidade",
    subtitle:
      "Consulte o código no portal SGS para validar a emissão e a assinatura.",
    appearance: "editorial",
  });
}



