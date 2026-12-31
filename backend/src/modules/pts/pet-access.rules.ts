import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Pt } from './entities/pt.entity';
import type { PtAccess, PtAccessTipo } from './entities/pt-acesso.entity';
import type { CreatePtAccessDto } from './dto/create-pt-access.dto';
import {
  computePetAccessState,
  formatCountLabel,
  sortPetAccessesChronologically,
  type PtAccessLike,
} from './pt-display';

export const PET_NO_RESUME_AFTER_ABANDONO_MSG =
  'Após ordem de abandono a PET não pode ser retomada. Registre a saída de todos e encerre a PET; para voltar ao espaço confinado, emita uma nova PET.';

export const PET_VIGIA_ONLY_RECORD_MSG =
  'Apenas os vigias listados nesta PET podem registrar entradas, saídas e ocorrências. Se o supervisor de entrada for fazer a função de vigia, inclua-o também na lista de vigias da PET (NR-33 33.3.3 g).';

export const PET_ABANDONO_NO_CANCEL_MSG =
  'Uma ordem de abandono não pode ser anulada. Registre a saída de todos e encerre a PET.';

export const PET_CLOSURE_REASON_AFTER_ABANDONO = 'Condição não prevista';

export function assertPetAccessRecordingAllowed(
  pt: Pt,
  actorUserId: string | undefined,
  now: Date,
  tipo?: PtAccessTipo,
  hasWorkersInside = false,
): void {
  if (!pt.espaco_confinado) {
    throw new BadRequestException(
      'Registro de entradas e saídas está disponível apenas para PET (espaço confinado).',
    );
  }
  if (pt.pdf_file_key) {
    throw new ConflictException(
      'PET com PDF final emitido. Controle de acessos encerrado.',
    );
  }
  const allowReconciliationAfterExpiry =
    tipo === 'saida' ||
    tipo === 'correcao' ||
    (tipo === 'abandono' && hasWorkersInside);
  assertStatusAndWindowForAccess(pt, now, allowReconciliationAfterExpiry);
  if (!isListedVigia(pt, actorUserId)) {
    throw new ForbiddenException(PET_VIGIA_ONLY_RECORD_MSG);
  }
}

function isBeforeValidityStart(pt: Pt, now: Date): boolean {
  const inicio = pt.data_hora_inicio ? new Date(pt.data_hora_inicio) : null;
  return (
    inicio !== null &&
    !Number.isNaN(inicio.getTime()) &&
    now.getTime() < inicio.getTime()
  );
}

function isAfterValidityEnd(pt: Pt, now: Date): boolean {
  const fim = pt.data_hora_fim ? new Date(pt.data_hora_fim) : null;
  return (
    fim !== null &&
    !Number.isNaN(fim.getTime()) &&
    now.getTime() > fim.getTime()
  );
}

function assertStatusAndWindowForAccess(
  pt: Pt,
  now: Date,
  allowExitReconciliation: boolean,
): void {
  const isApproved = pt.status === 'Aprovada';
  const isExpiredStatus = pt.status === 'Expirada';
  if (!isApproved && !(isExpiredStatus && allowExitReconciliation)) {
    throw new BadRequestException(
      'Registros de entrada e saída só podem ser feitos enquanto a PET está Aprovada.',
    );
  }
  if (isBeforeValidityStart(pt, now)) {
    throw new BadRequestException(
      'Registros de entrada e saída só são permitidos dentro da janela de validade da PET.',
    );
  }
  if (
    !allowExitReconciliation &&
    (isExpiredStatus || isAfterValidityEnd(pt, now))
  ) {
    throw new BadRequestException(
      'Registros de entrada e saída só são permitidos dentro da janela de validade da PET.',
    );
  }
}

function isListedVigia(pt: Pt, actorUserId?: string): boolean {
  if (!actorUserId) return false;
  return (pt.vigias ?? []).some((u) => u.id === actorUserId);
}

export function validateAndBuildPetAccessRecord(params: {
  pt: Pt;
  existingAcessos: PtAccess[];
  dto: CreatePtAccessDto;
  actorUserId: string;
  now: Date;
}): Partial<PtAccess> {
  const { pt, existingAcessos, dto, actorUserId, now } = params;
  const state = computePetAccessState(existingAcessos, pt.executantes ?? []);

  if (dto.tipo === 'entrada' || dto.tipo === 'saida') {
    assertEntryOrExitEvent({ pt, dto, state });
  } else if (dto.tipo === 'correcao') {
    assertCorrectionEvent({ existingAcessos, dto, state });
  } else {
    assertCollectiveEvent({ dto, operacaoStatus: state.operacaoStatus });
  }

  return {
    company_id: pt.company_id,
    pt_id: pt.id,
    executante_id: dto.executante_id ?? null,
    registrado_por_id: actorUserId,
    tipo: dto.tipo,
    referencia_acesso_id: dto.referencia_acesso_id ?? null,
    motivo: dto.motivo?.trim() || null,
    observacao: dto.observacao?.trim() || null,
    registrado_em: now,
  };
}

function assertEntryOrExitEvent(params: {
  pt: Pt;
  dto: CreatePtAccessDto;
  state: ReturnType<typeof computePetAccessState>;
}): void {
  const { pt, dto, state } = params;
  if (dto.referencia_acesso_id) {
    throw new BadRequestException(
      'Referência de correção deve ser usada apenas no evento "correcao".',
    );
  }
  if (!dto.executante_id) {
    throw new BadRequestException(
      'Selecione um trabalhador autorizado (executante) da PET.',
    );
  }
  const authorizedIds = new Set((pt.executantes ?? []).map((u) => u.id));
  if (!authorizedIds.has(dto.executante_id)) {
    throw new BadRequestException(
      'Somente trabalhadores autorizados (executantes) vinculados a esta PET podem entrar ou sair.',
    );
  }

  const inside = state.dentro.some(
    (w) => w.executante_id === dto.executante_id,
  );
  if (dto.tipo === 'entrada') {
    assertEntryAllowed(state.operacaoStatus, inside);
    return;
  }
  if (!inside) {
    throw new BadRequestException(
      'Não há entrada em aberto para registrar saída deste trabalhador.',
    );
  }
}

function assertEntryAllowed(
  operacaoStatus: 'aberta' | 'parada' | 'abandono',
  alreadyInside: boolean,
): void {
  if (operacaoStatus === 'parada') {
    throw new BadRequestException(
      'Entradas bloqueadas: trabalho paralisado. Registre uma retomada antes de autorizar novas entradas.',
    );
  }
  if (operacaoStatus === 'abandono') {
    throw new BadRequestException(
      'Entradas bloqueadas após ordem de abandono. Registre a saída de todos e encerre a PET; para voltar ao espaço confinado, emita uma nova PET.',
    );
  }
  if (alreadyInside) {
    throw new BadRequestException(
      'Este trabalhador autorizado já possui entrada registrada e ainda não saiu.',
    );
  }
}

function assertCollectiveEvent(params: {
  dto: CreatePtAccessDto;
  operacaoStatus: 'aberta' | 'parada' | 'abandono';
}): void {
  const { dto, operacaoStatus } = params;
  if (dto.executante_id || dto.referencia_acesso_id) {
    throw new BadRequestException(
      'Eventos coletivos não aceitam vínculo individual de executante ou referência.',
    );
  }
  if (dto.tipo === 'parada') {
    if (!dto.motivo?.trim()) {
      throw new BadRequestException('Informe o motivo da parada.');
    }
    if (operacaoStatus === 'parada') {
      throw new BadRequestException(
        'Já existe uma parada em aberto. Registre a retomada antes de iniciar nova parada.',
      );
    }
    if (operacaoStatus === 'abandono') {
      throw new BadRequestException(
        'Há uma ordem de abandono registrada. Não é possível registrar nova parada; registre a saída de todos e encerre a PET.',
      );
    }
    return;
  }
  if (dto.tipo === 'abandono') {
    if (!dto.motivo?.trim()) {
      throw new BadRequestException(
        'Informe o motivo do abandono (evacuação).',
      );
    }
    if (operacaoStatus === 'abandono') {
      throw new BadRequestException(
        'Já existe uma ordem de abandono registrada para esta PET. Registre a saída de todos e encerre a PET.',
      );
    }
    return;
  }
  if (operacaoStatus === 'abandono') {
    throw new BadRequestException(PET_NO_RESUME_AFTER_ABANDONO_MSG);
  }
  if (operacaoStatus === 'aberta') {
    throw new BadRequestException('Não há parada em aberto para retomar.');
  }
}

function assertCorrectionEvent(params: {
  existingAcessos: PtAccess[];
  dto: CreatePtAccessDto;
  state: ReturnType<typeof computePetAccessState>;
}): void {
  const { existingAcessos, dto, state } = params;
  if (dto.executante_id) {
    throw new BadRequestException(
      'Evento de correção não deve informar executante diretamente.',
    );
  }
  if (!dto.referencia_acesso_id) {
    throw new BadRequestException(
      'Informe o registro que está sendo corrigido.',
    );
  }
  if (!dto.motivo?.trim()) {
    throw new BadRequestException('Informe o motivo da correção.');
  }
  const target = existingAcessos.find(
    (item) => item.id === dto.referencia_acesso_id,
  );
  if (!target) {
    throw new NotFoundException(
      'Registro referenciado para correção não encontrado nesta PET.',
    );
  }
  if (target.tipo === 'abandono') {
    throw new BadRequestException(PET_ABANDONO_NO_CANCEL_MSG);
  }
  if (target.tipo === 'correcao') {
    throw new BadRequestException(
      'Um evento de correção não pode ser corrigido novamente.',
    );
  }
  if (state.correctionByTargetId.has(target.id)) {
    throw new BadRequestException(
      'Este registro já foi corrigido anteriormente.',
    );
  }
  assertTimelineConsistentWithoutTarget(existingAcessos, target.id);
}

function assertTimelineConsistentWithoutTarget(
  existingAcessos: readonly PtAccessLike[],
  removedEventId: string,
): void {
  const ordered = sortPetAccessesChronologically(existingAcessos);
  const correctedIds = new Set<string>([removedEventId]);
  for (const row of ordered) {
    if (row.tipo === 'correcao' && row.referencia_acesso_id) {
      correctedIds.add(row.referencia_acesso_id);
    }
  }

  let operacaoStatus: 'aberta' | 'parada' | 'abandono' = 'aberta';
  const inside = new Set<string>();
  for (const row of ordered) {
    if (row.tipo === 'correcao' || correctedIds.has(row.id)) continue;
    operacaoStatus = stepSimulatedTimeline(
      row.tipo,
      row.executante_id,
      operacaoStatus,
      inside,
    );
  }
}

function stepSimulatedTimeline(
  tipo: PtAccessTipo,
  executanteId: string | null | undefined,
  operacaoStatus: 'aberta' | 'parada' | 'abandono',
  inside: Set<string>,
): 'aberta' | 'parada' | 'abandono' {
  if (tipo === 'entrada' && executanteId) {
    if (operacaoStatus !== 'aberta' || inside.has(executanteId)) {
      throw new BadRequestException(
        'Corrija primeiro os registros posteriores vinculados a este trabalhador ou ocorrência antes de anular este evento.',
      );
    }
    inside.add(executanteId);
    return operacaoStatus;
  }
  if (tipo === 'saida' && executanteId) {
    if (!inside.has(executanteId)) {
      throw new BadRequestException(
        'Corrija primeiro os registros posteriores vinculados a este trabalhador ou ocorrência antes de anular este evento.',
      );
    }
    inside.delete(executanteId);
    return operacaoStatus;
  }
  return stepSimulatedCollective(tipo, operacaoStatus);
}

function stepSimulatedCollective(
  tipo: PtAccessTipo,
  operacaoStatus: 'aberta' | 'parada' | 'abandono',
): 'aberta' | 'parada' | 'abandono' {
  if (tipo === 'parada') {
    if (operacaoStatus !== 'aberta') {
      throw new BadRequestException(
        'Corrija primeiro os registros posteriores vinculados a este trabalhador ou ocorrência antes de anular este evento.',
      );
    }
    return 'parada';
  }
  if (tipo === 'abandono') {
    if (operacaoStatus === 'abandono') {
      throw new BadRequestException(
        'Corrija primeiro os registros posteriores vinculados a este trabalhador ou ocorrência antes de anular este evento.',
      );
    }
    return 'abandono';
  }
  if (tipo === 'retomada') {
    if (operacaoStatus === 'abandono') {
      throw new BadRequestException(PET_NO_RESUME_AFTER_ABANDONO_MSG);
    }
    if (operacaoStatus === 'aberta') {
      throw new BadRequestException(
        'Corrija primeiro os registros posteriores vinculados a este trabalhador ou ocorrência antes de anular este evento.',
      );
    }
    return 'aberta';
  }
  return operacaoStatus;
}

export function assertPetNoWorkersInsideOnClose(
  pt: Pt,
  existingAcessos: readonly PtAccessLike[],
): void {
  if (!pt.espaco_confinado) {
    return;
  }
  const summary = computePetAccessState(existingAcessos, pt.executantes ?? []);
  if (summary.headcount > 0) {
    throw new BadRequestException(
      `Não é possível encerrar a PET enquanto houver ${formatCountLabel(summary.headcount, 'trabalhador dentro do espaço confinado', 'trabalhadores dentro do espaço confinado')}.`,
    );
  }
}

export function assertPetNoWorkersInsideOnCancel(
  pt: Pt,
  existingAcessos: readonly PtAccessLike[],
): void {
  if (!pt.espaco_confinado) {
    return;
  }
  const summary = computePetAccessState(existingAcessos, pt.executantes ?? []);
  if (summary.headcount > 0) {
    throw new BadRequestException(
      `Não é possível cancelar a PET enquanto houver ${formatCountLabel(summary.headcount, 'trabalhador dentro do espaço confinado', 'trabalhadores dentro do espaço confinado')}. Registre a saída de todos antes de cancelar.`,
    );
  }
}

export function assertPetCloseReasonAfterAbandono(
  pt: Pt,
  existingAcessos: readonly PtAccessLike[],
  motivoEncerramento?: string | null,
): void {
  if (!pt.espaco_confinado) {
    return;
  }
  const summary = computePetAccessState(existingAcessos, pt.executantes ?? []);
  if (
    summary.hasAbandono &&
    motivoEncerramento !== PET_CLOSURE_REASON_AFTER_ABANDONO
  ) {
    throw new BadRequestException(
      `PET com ordem de abandono exige o motivo de encerramento "${PET_CLOSURE_REASON_AFTER_ABANDONO}" (NR-33 item 33.5.11, b).`,
    );
  }
}
