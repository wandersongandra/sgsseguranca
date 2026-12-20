import type { Did } from '@/services/didsService';
import {
  getDidStatusLabel,
  getDidTurnoLabel,
} from '../../../../app/dashboard/dids/didMeta';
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

type DidParticipantLike = { nome?: string; funcao?: string };

function resolveDidText(
  value?: string | number | null,
  fallback = 'Não informado',
) {
  const normalized = sanitize(value);
  return normalized === '-' ? fallback : normalized;
}

function buildCriticality(did: Did) {
  if (did.status === 'arquivado') return 'Encerrado';
  if (did.status === 'executado') return 'Controlado';
  if (did.status === 'alinhado') return 'Atenção ativa';
  return 'Em preparação';
}

export async function drawDidBlueprint(
  ctx: PdfContext,
  autoTable: AutoTableFn,
  did: Did,
  code: string,
  validationUrl: string,
) {
  const participantCount = did.participants?.length ?? 0;
  const shiftLabel = resolveDidText(getDidTurnoLabel(did.turno), 'A definir');
  const responsibleName = resolveDidText(did.responsavel?.nome);
  const siteName = resolveDidText(did.site?.nome || did.site_id);
  const frontName = resolveDidText(did.frente_trabalho);
  const companyWithCnpj = did.company as
    | (Did['company'] & { cnpj?: string })
    | undefined;
  const companyCnpj = extractCompanyCnpj(
    did.company?.razao_social,
    companyWithCnpj?.cnpj,
  );
  const companyName = resolveCompanyNameWithoutCnpj(
    did.company?.razao_social || did.company_id,
    companyCnpj,
  );
  const criticality = buildCriticality(did);
  const criticalityTone =
    did.status === 'executado'
      ? ('success' as const)
      : did.status === 'alinhado' || did.status === 'rascunho'
        ? ('warning' as const)
        : ('default' as const);

  drawMetadataGrid(ctx, {
    title: 'Identificação e contexto do turno',
    columns: 2,
    fields: [
      { label: 'Código', value: code },
      { label: 'Título do DID', value: did.titulo },
      { label: 'Empresa', value: resolveDidText(companyName) },
      { label: 'CNPJ', value: resolveDidText(companyCnpj) },
      { label: 'Status', value: sanitize(getDidStatusLabel(did.status)) },
      { label: 'Criticidade', value: criticality, tone: criticalityTone },
      { label: 'Data do alinhamento', value: formatDate(did.data) },
      { label: 'Turno previsto', value: shiftLabel },
      { label: 'Site / Obra', value: siteName },
      { label: 'Frente de trabalho', value: frontName },
      { label: 'Responsável pelo alinhamento', value: responsibleName },
      { label: 'Participantes previstos', value: participantCount },
      { label: 'Criado em', value: formatDateTime(did.created_at) },
      { label: 'Última atualização', value: formatDateTime(did.updated_at) },
    ],
  });

  drawNarrativeSection(ctx, {
    title: 'Descrição e objetivo do alinhamento',
    content: did.descricao,
  });

  drawNarrativeSection(ctx, {
    title: 'Atividade principal do turno',
    content: did.atividade_principal,
  });

  drawNarrativeSection(ctx, {
    title: 'Atividades planejadas',
    content: did.atividades_planejadas,
  });

  drawNarrativeSection(ctx, {
    title: 'Riscos operacionais prioritários',
    content: did.riscos_operacionais,
  });

  drawNarrativeSection(ctx, {
    title: 'Barreiras e controles definidos',
    content: did.controles_planejados,
  });

  drawNarrativeSection(ctx, {
    title: 'EPIs / EPCs aplicáveis',
    content: did.epi_epc_aplicaveis,
  });

  drawNarrativeSection(ctx, {
    title: 'Observações e recados finais',
    content: did.observacoes,
  });

  drawParticipantTable(
    ctx,
    autoTable,
    `Participantes (${participantCount})`,
    (did.participants || []).map((participant: DidParticipantLike) => ({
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
    title: 'Autenticidade e verificação',
    subtitle: 'Valide o documento pelo QR Code, pelo código público ou pela URL abaixo.',
  });
}
