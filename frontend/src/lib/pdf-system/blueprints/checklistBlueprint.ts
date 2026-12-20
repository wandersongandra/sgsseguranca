import type { Checklist } from "@/services/checklistsService";
import type { Signature } from "@/services/signaturesService";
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
  drawSemanticTable,
} from "../components";
import {
  resolveSignatureSignerName,
  resolveSignatureSignerRole,
  resolveSignatureTypeLabel,
} from "../signaturePresentation";

type ChecklistSubitemLike = { texto?: string };
type ChecklistItemLike = {
  topico_id?: string;
  topico_titulo?: string;
  status?: boolean | string;
  subitens?: ChecklistSubitemLike[];
  ordem_item?: number;
  item?: string;
  tipo_resposta?: string;
  observacao?: string;
};
type ChecklistTopicLike = {
  titulo?: string;
  itens?: ChecklistItemLike[];
};
type ChecklistGroupLike = {
  titulo: string;
  itens: ChecklistItemLike[];
};

export function formatChecklistResponseType(value?: string): string {
  switch (value) {
    case "sim_nao":
      return "Sim / Não";
    case "sim_nao_na":
      return "Sim / Não / N/A";
    case "conforme":
      return "Conforme";
    case "texto":
      return "Texto";
    case "foto":
      return "Foto";
    default:
      return sanitize(value?.replace(/_/g, " ") ?? "Sim / Não");
  }
}

function toAlphabeticalLabel(index: number): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let current = Math.max(index, 0);
  let label = "";

  do {
    label = alphabet[current % 26] + label;
    current = Math.floor(current / 26) - 1;
  } while (current >= 0);

  return `${label})`;
}

function groupChecklistItems(checklist: Checklist) {
  if (Array.isArray(checklist.topicos) && checklist.topicos.length > 0) {
    return checklist.topicos.map((topico: ChecklistTopicLike) => ({
      titulo: sanitize(topico.titulo || "Tópico"),
      itens: Array.isArray(topico.itens) ? topico.itens : [],
    }));
  }

  const items: ChecklistItemLike[] = Array.isArray(checklist.itens)
    ? checklist.itens
    : [];
  const groups = new Map<string, ChecklistGroupLike>();

  items.forEach((item: ChecklistItemLike) => {
    const key = item.topico_id || item.topico_titulo || "legacy-topic";
    if (!groups.has(key)) {
      groups.set(key, {
        titulo: sanitize(item.topico_titulo || "Estrutura principal"),
        itens: [],
      });
    }
    groups.get(key)?.itens.push(item);
  });

  return Array.from(groups.values());
}

function isConforme(status: unknown): boolean {
  return (
    status === true ||
    status === "ok" ||
    status === "sim" ||
    status === "conforme"
  );
}

function isNaoConforme(status: unknown): boolean {
  return status === false || status === "nok" || status === "nao";
}

const CHECKLIST_DOCUMENT_STATUS_MAP: Record<string, string> = {
  "nao conforme": "Não Conforme",
  nao_conforme: "Não Conforme",
  conforme: "Conforme",
  pendente: "Pendente",
  rascunho: "Rascunho",
  "em andamento": "Em andamento",
  em_andamento: "Em andamento",
  concluido: "Concluído",
  concluida: "Concluído",
};

export function formatChecklistDocumentStatus(status?: string | null): string {
  const raw = sanitize(status);
  if (raw === "-") return "Pendente";
  const key = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  return CHECKLIST_DOCUMENT_STATUS_MAP[key] ?? raw;
}

function statusLabel(status: boolean | string | undefined): string {
  if (
    status === true ||
    status === "ok" ||
    status === "sim" ||
    status === "conforme"
  )
    return "Conforme";
  if (status === false || status === "nok" || status === "nao")
    return "Não Conforme";
  if (status === "na") return "N/A";
  return sanitize(status as string);
}

export async function drawChecklistBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  checklist: Checklist,
  signatures: Signature[],
  code: string,
  validationUrl: string,
) {
  const groupedItems = groupChecklistItems(checklist);
  const flattenedItems = groupedItems.flatMap(
    (group: ChecklistGroupLike) => group.itens,
  );
  const totalItems = flattenedItems.length;
  const conformes =
    flattenedItems.filter((item: ChecklistItemLike) => isConforme(item.status))
      .length ?? 0;
  const naoConformes =
    flattenedItems.filter((item: ChecklistItemLike) =>
      isNaoConforme(item.status),
    ).length ?? 0;
  const score = totalItems > 0 ? Math.round((conformes / totalItems) * 100) : 0;
  const companyWithCnpj = checklist.company as
    | (Checklist["company"] & { cnpj?: string })
    | undefined;
  const companyCnpj = extractCompanyCnpj(
    checklist.company?.razao_social,
    companyWithCnpj?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    checklist.company?.razao_social || checklist.company_id,
    companyCnpj,
  );

  drawMetadataGrid(ctx, {
    title: "Identificação e resumo do checklist",
    columns: 2,
    fields: [
      { label: "Código", value: code },
      { label: "Título", value: checklist.titulo },
      { label: "Empresa", value: companyName || checklist.company_id },
      { label: "CNPJ", value: companyCnpj || "-" },
      { label: "Categoria", value: checklist.categoria },
      { label: "Status", value: formatChecklistDocumentStatus(checklist.status) },
      {
        label: "Criticidade",
        value: naoConformes > 0 ? "Alta" : "Baixa",
        tone: naoConformes > 0 ? "danger" : "success",
      },
      { label: "Validade", value: formatDate(checklist.data) },
      { label: "Data", value: formatDate(checklist.data) },
      { label: "Inspetor", value: checklist.inspetor?.nome },
      { label: "Site / Obra", value: checklist.site?.nome },
      {
        label: "Equipamento",
        value: checklist.equipamento || checklist.maquina,
      },
      { label: "Periodicidade", value: checklist.periodicidade },
      { label: "Tópicos", value: groupedItems.length || 1 },
      {
        label: "Conformidade",
        value: `${score}% (${conformes}/${totalItems} conformes, ${naoConformes} não conformes)`,
      },
    ],
  });

  drawNarrativeSection(ctx, {
    title: "Escopo e observações gerais",
    content: checklist.descricao,
  });

  if (flattenedItems.length) {
    const col0 = 78;
    const col1 = 30;
    const col2 = 24;
    const col3 = Math.max(30, ctx.contentWidth - col0 - col1 - col2);

    groupedItems.forEach((group: ChecklistGroupLike, groupIndex: number) => {
      const groupItems = Array.isArray(group.itens) ? group.itens : [];
      if (!groupItems.length) {
        return;
      }

      const groupConformes = groupItems.filter((item: ChecklistItemLike) =>
        isConforme(item.status),
      ).length;
      const groupNaoConformes = groupItems.filter((item: ChecklistItemLike) =>
        isNaoConforme(item.status),
      ).length;

      drawSemanticTable(ctx, {
        title: `${group.titulo || `Tópico ${groupIndex + 1}`} (${groupConformes}/${groupItems.length} conformes)`,
        tone: groupNaoConformes > 0 ? "risk" : "default",
        autoTable,
        head: [["Item avaliado", "Tipo", "Status", "Observação"]],
        body: groupItems.map((item: ChecklistItemLike, index: number) => {
          const subitems = Array.isArray(item.subitens) ? item.subitens : [];
          const itemLabel = [
            `${item.ordem_item || index + 1}. ${sanitize(item.item)}`,
            ...subitems.map(
              (subitem: ChecklistSubitemLike, subitemIndex: number) =>
                `${toAlphabeticalLabel(subitemIndex)} ${sanitize(subitem.texto)}`,
            ),
          ]
            .filter((value) => value.trim().length > 0)
            .join("\n");

          return [
            itemLabel,
            formatChecklistResponseType(item.tipo_resposta),
            statusLabel(item.status),
            sanitize(item.observacao),
          ];
        }),
        semanticRules: { profile: "checklist", columns: [2] },
        overrides: {
          tableWidth: ctx.contentWidth,
          styles: { fontSize: 7.7, cellPadding: 2.1 },
          columnStyles: {
            0: { cellWidth: col0 },
            1: { cellWidth: col1 },
            2: { cellWidth: col2 },
            3: { cellWidth: col3 },
          },
        },
      });
    });
  }

  await drawGovernanceClosingBlock(ctx, {
    signatures: signatures.map((signature) => ({
      label: resolveSignatureTypeLabel(signature.type),
      name: resolveSignatureSignerName(signature),
      role: resolveSignatureSignerRole(signature),
      date: formatDate(signature.signed_at || signature.created_at),
      // For HMAC, signature_data is a hex string — mark it so GovernanceClosingBlock handles it correctly
      image: signature.signature_data ?? null,
      signatureType: signature.type,
    })),
    code,
    url: validationUrl,
    title: "Autenticidade e verificação",
    subtitle: "Valide por QR Code, código público ou URL abaixo.",
  });
}
