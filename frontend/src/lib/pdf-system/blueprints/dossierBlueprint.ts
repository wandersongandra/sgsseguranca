import type {
  DossierContext,
  EmployeeDossierContext,
  SiteDossierContext,
} from "@/services/dossiersService";
import type { AutoTableFn, PdfContext } from "../core/types";
import {
  extractCompanyCnpj,
  formatDate,
  formatDateTime,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
  sanitize,
} from "../core/format";
import {
  drawGovernanceClosingBlock,
  drawMetadataGrid,
  drawSemanticTable,
} from "../components";

const DOSSIER_STATUS_LABEL: Record<string, string> = {
  entregue: "Entregue",
  devolvido: "Devolvido",
  substituido: "Substituído",
  valido: "Válido",
  vencido: "Vencido",
  pendente: "Pendente",
  aprovada: "Aprovada",
  aprovado: "Aprovado",
  cancelada: "Cancelada",
  cancelado: "Cancelado",
  encerrada: "Encerrada",
  encerrado: "Encerrado",
  expirada: "Expirada",
  expirado: "Expirado",
  aberta: "Aberta",
  aberto: "Aberto",
  investigacao: "Em investigação",
  "em investigacao": "Em investigação",
  fechada: "Fechada",
  fechado: "Fechado",
  rascunho: "Rascunho",
  publicado: "Publicado",
  publicada: "Publicada",
  auditado: "Auditado",
  auditada: "Auditada",
  arquivado: "Arquivado",
  arquivada: "Arquivada",
  enviado: "Enviado",
  enviada: "Enviada",
  analisada: "Analisada",
  tratada: "Tratada",
  alinhado: "Alinhado",
  executado: "Executado",
  emitido: "Emitido",
  conforme: "Conforme",
  "nao conforme": "Não Conforme",
  "em andamento": "Em andamento",
  "aguardando validacao": "Aguardando validação",
  concluido: "Concluído",
  concluida: "Concluída",
  ativo: "Ativo",
  inativo: "Inativo",
};

const DOSSIER_CAT_GRAVIDADE_LABEL: Record<string, string> = {
  leve: "Leve",
  moderada: "Moderada",
  grave: "Grave",
  fatal: "Fatal",
};

function formatDossierStatusLabel(status?: string | null): string {
  const cleaned = sanitize(status);
  if (cleaned === "-") return "-";
  const key = cleaned
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return DOSSIER_STATUS_LABEL[key] ?? cleaned;
}

function isEmployeeContext(
  context: DossierContext,
): context is EmployeeDossierContext {
  return context.kind === "employee";
}

function drawEmployeeSections(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  context: EmployeeDossierContext,
) {
  const companyName = resolveCompanyNameWithoutCnpj(
    context.companyName,
    context.companyCnpj,
  );
  const companyCnpj =
    extractCompanyCnpj(context.companyName, context.companyCnpj) || "-";
  const summaryLine = [
    `Treinamentos: ${context.summary.trainings}`,
    `EPIs: ${context.summary.assignments}`,
    `PTs: ${context.summary.pts}`,
    `CATs: ${context.summary.cats}`,
    `Oficiais: ${context.summary.officialDocuments}`,
    `Pendências: ${context.summary.pendingOfficialDocuments}`,
  ].join(" | ");

  drawMetadataGrid(ctx, {
    title: "Identificação do colaborador",
    columns: 2,
    fields: [
      { label: "Nome", value: context.subject.nome },
      { label: "CPF", value: context.subject.cpf || "-" },
      { label: "Função", value: context.subject.funcao || "-" },
      { label: "Perfil", value: context.subject.profileName || "-" },
      { label: "Empresa", value: companyName || "-" },
      { label: "CNPJ", value: companyCnpj },
      { label: "Obra/Setor", value: resolveSafeDisplayName(context.subject.siteName) },
      {
        label: "Status",
        value: context.subject.status ? "Ativo" : "Inativo",
        tone: context.subject.status ? "success" : "danger",
      },
      { label: "Emitido em", value: formatDateTime(context.generatedAt) },
      { label: "Resumo consolidado", value: summaryLine },
    ],
  });

  drawSemanticTable(ctx, {
    title: "Treinamentos e validade",
    autoTable,
    head: [["Treinamento", "NR/Código", "Conclusão", "Vencimento", "Status"]],
    body:
      context.trainings.length > 0
        ? context.trainings.map((item) => [
            sanitize(item.nome),
            sanitize(item.nrCodigo),
            formatDate(item.dataConclusao),
            formatDate(item.dataVencimento),
            formatDossierStatusLabel(item.status),
          ])
        : [["-", "-", "-", "-", "Nenhum treinamento encontrado"]],
    semanticRules: { profile: "audit", columns: [4] },
  });

  drawSemanticTable(ctx, {
    title: "Controle de EPIs",
    autoTable,
    head: [["EPI", "CA", "Validade CA", "Status", "Entrega", "Devolução"]],
    body:
      context.assignments.length > 0
        ? context.assignments.map((item) => [
            sanitize(item.epiNome),
            sanitize(item.ca),
            formatDate(item.validadeCa),
            formatDossierStatusLabel(item.status),
            formatDate(item.entregueEm),
            formatDate(item.devolvidoEm),
          ])
        : [["-", "-", "-", "-", "-", "Nenhuma ficha de EPI encontrada"]],
    semanticRules: { profile: "checklist", columns: [3] },
  });

  drawSemanticTable(ctx, {
    title: "Permissões de trabalho relacionadas",
    autoTable,
    head: [["Número", "Título", "Status", "Responsável", "Período"]],
    body:
      context.pts.length > 0
        ? context.pts.map((item) => [
            sanitize(item.numero),
            sanitize(item.titulo),
            formatDossierStatusLabel(item.status),
            sanitize(item.responsavel),
            `${formatDateTime(item.dataInicio)} até ${formatDateTime(item.dataFim)}`,
          ])
        : [["-", "-", "-", "-", "Nenhuma PT relacionada"]],
    semanticRules: { profile: "pt", columns: [2] },
  });

  drawSemanticTable(ctx, {
    title: "CATs relacionadas",
    autoTable,
    head: [["Número", "Status", "Gravidade", "Data", "Descrição"]],
    body:
      context.cats.length > 0
        ? context.cats.map((item) => [
            sanitize(item.numero),
            formatDossierStatusLabel(item.status),
            DOSSIER_CAT_GRAVIDADE_LABEL[item.gravidade] ?? sanitize(item.gravidade),
            formatDateTime(item.dataOcorrencia),
            sanitize(item.descricao),
          ])
        : [["-", "-", "-", "-", "Nenhuma CAT relacionada"]],
    semanticRules: { profile: "audit", columns: [1, 2] },
    overrides: {
      styles: { fontSize: 8, cellPadding: 2.1 },
      columnStyles: {
        4: { cellWidth: 58 },
      },
    },
  });
}

function drawSiteSections(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  context: SiteDossierContext,
) {
  const companyName = resolveCompanyNameWithoutCnpj(
    context.companyName,
    context.companyCnpj,
  );
  const companyCnpj =
    extractCompanyCnpj(context.companyName, context.companyCnpj) || "-";
  const summaryLine = [
    `Colaboradores: ${context.workers.length}`,
    `Treinamentos: ${context.summary.trainings}`,
    `EPIs: ${context.summary.assignments}`,
    `Oficiais: ${context.summary.officialDocuments}`,
    `Pendências: ${context.summary.pendingOfficialDocuments}`,
  ].join(" | ");

  drawMetadataGrid(ctx, {
    title: "Identificação da obra/setor",
    columns: 2,
    fields: [
      { label: "Nome", value: context.subject.nome },
      { label: "Empresa", value: companyName || "-" },
      { label: "CNPJ", value: companyCnpj },
      { label: "Endereço", value: context.subject.endereco || "-" },
      {
        label: "Cidade/UF",
        value:
          [context.subject.cidade, context.subject.estado]
            .filter(Boolean)
            .join(" - ") || "-",
      },
      {
        label: "Status",
        value: context.subject.status ? "Ativo" : "Inativo",
        tone: context.subject.status ? "success" : "danger",
      },
      { label: "Emitido em", value: formatDateTime(context.generatedAt) },
      { label: "Resumo consolidado", value: summaryLine },
    ],
  });

  drawSemanticTable(ctx, {
    title: "Equipe vinculada",
    autoTable,
    head: [["Colaborador", "Função", "Perfil", "Status"]],
    body:
      context.workers.length > 0
        ? context.workers.map((item) => [
            sanitize(item.nome),
            sanitize(item.funcao),
            sanitize(item.profileName),
            item.status ? "Ativo" : "Inativo",
          ])
        : [["-", "-", "-", "Nenhum colaborador vinculado"]],
    semanticRules: { profile: "audit", columns: [3] },
  });

  drawSemanticTable(ctx, {
    title: "Treinamentos do escopo",
    autoTable,
    head: [["Treinamento", "Colaborador", "Conclusão", "Vencimento", "Status"]],
    body:
      context.trainings.length > 0
        ? context.trainings.map((item) => [
            sanitize(item.nome),
            sanitize(item.workerName),
            formatDate(item.dataConclusao),
            formatDate(item.dataVencimento),
            formatDossierStatusLabel(item.status),
          ])
        : [["-", "-", "-", "-", "Nenhum treinamento encontrado"]],
    semanticRules: { profile: "audit", columns: [4] },
  });

  drawSemanticTable(ctx, {
    title: "Entregas de EPI do escopo",
    autoTable,
    head: [["Colaborador", "EPI", "Status", "Entrega", "Devolução"]],
    body:
      context.assignments.length > 0
        ? context.assignments.map((item) => [
            sanitize(item.workerName),
            sanitize(item.epiNome),
            formatDossierStatusLabel(item.status),
            formatDate(item.entregueEm),
            formatDate(item.devolvidoEm),
          ])
        : [["-", "-", "-", "-", "Nenhuma ficha de EPI encontrada"]],
    semanticRules: { profile: "checklist", columns: [2] },
  });

  drawSemanticTable(ctx, {
    title: "PTs e CATs vinculadas",
    autoTable,
    head: [["Tipo", "Número", "Status", "Responsável / Colaborador", "Data"]],
    body:
      context.pts.length > 0 || context.cats.length > 0
        ? [
            ...context.pts.map((item) => [
              "PT",
              sanitize(item.numero),
              formatDossierStatusLabel(item.status),
              sanitize(item.responsavel),
              formatDateTime(item.dataInicio),
            ]),
            ...context.cats.map((item) => [
              "CAT",
              sanitize(item.numero),
              formatDossierStatusLabel(item.status),
              sanitize(item.workerName),
              formatDateTime(item.dataOcorrencia),
            ]),
          ]
        : [["-", "-", "-", "-", "Nenhum documento relacionado"]],
    semanticRules: { profile: "audit", columns: [2] },
  });
}

export async function drawDossierBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  context: DossierContext,
  code: string,
  validationUrl: string,
) {
  if (isEmployeeContext(context)) {
    drawEmployeeSections(ctx, autoTable, context);
  } else {
    drawSiteSections(ctx, autoTable, context);
  }

  drawSemanticTable(ctx, {
    title: "Documentos oficiais",
    autoTable,
    head: [["Módulo", "Referência", "Código", "Arquivo", "Disponibilidade"]],
    body:
      context.governedDocumentLines.length > 0
        ? context.governedDocumentLines.map((item) => [
            sanitize(item.modulo_label),
            sanitize(item.referencia),
            sanitize(item.codigo_documento),
            sanitize(item.arquivo),
            item.disponibilidade === "ready" ? "Pronto" : "Registrado",
          ])
        : [["-", "-", "-", "-", "Nenhum documento oficial relacionado"]],
    semanticRules: { profile: "audit", columns: [0, 4] },
    overrides: {
      styles: { fontSize: 7.6, cellPadding: 2 },
      columnStyles: {
        2: { cellWidth: 38 },
        3: { cellWidth: 48 },
      },
    },
  });

  drawSemanticTable(ctx, {
    title: "Documentos oficiais pendentes",
    autoTable,
    head: [["Módulo", "Referência", "Status atual", "Pendência"]],
    body:
      context.pendingGovernedDocumentLines.length > 0
        ? context.pendingGovernedDocumentLines.map((item) => [
            sanitize(item.modulo_label),
            sanitize(item.referencia),
            formatDossierStatusLabel(item.status_atual),
            sanitize(item.pendencia),
          ])
        : [["-", "-", "-", "Nenhuma pendência documental oficial identificada"]],
    semanticRules: { profile: "audit", columns: [0, 2] },
    overrides: {
      styles: { fontSize: 7.6, cellPadding: 2 },
      columnStyles: {
        3: { cellWidth: 62 },
      },
    },
  });

  drawSemanticTable(ctx, {
    title: "Anexos",
    autoTable,
    head: [["Tipo", "Referência", "Arquivo"]],
    body:
      context.attachmentLines.length > 0
        ? context.attachmentLines.map((item) => [
            sanitize(item.tipo),
            sanitize(item.referencia),
            sanitize(item.arquivo),
          ])
        : [["-", "-", "Nenhum anexo complementar relacionado"]],
    semanticRules: { profile: "audit", columns: [0] },
    overrides: {
      styles: { fontSize: 7.6, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 38 },
        1: { cellWidth: 74 },
        2: { cellWidth: ctx.contentWidth - 38 - 74 },
      },
    },
  });

  await drawGovernanceClosingBlock(ctx, {
    code,
    url: validationUrl,
    signatures: [],
    title: "Validação e autenticidade",
    subtitle: "Confira este dossiê pelo QR Code ou pelo link.",
  });
}
