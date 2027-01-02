import { BadRequestException } from '@nestjs/common';
import { excludeSupersededTrainings } from '../trainings/training-supersession';
import type { Training } from '../trainings/entities/training.entity';
import type { WorkerOperationalStatus } from '../users/worker-operational-status.service';
import type { Pt, PtAtmosphericReading } from './entities/pt.entity';
import {
  formatCountLabel,
  getAtmosphericReadingViolations,
  PET_AIR_LIMITS_NR33,
  PET_MAX_VALIDADE_TOTAL_HORAS,
  type PetEffectiveLimits,
} from './pt-display';
import {
  isBrazilCivilDateExpired,
  resolveBrazilCivilDateEndOfDay,
} from '../../shared/utils/document-calendar.util';

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

export function toSaoPauloCalendarDateKey(value: Date | string): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (DATE_ONLY_RE.test(trimmed)) return trimmed;
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(parsed);
}

export function resolveTrainingExpirationEndOfDay(
  value?: Date | string | null,
): Date | null {
  return resolveBrazilCivilDateEndOfDay(value);
}

export function isCalibrationValidOnReadingDate(
  calibracaoValidaAte: string | null | undefined,
  readingTimestamp: Date | string,
): boolean {
  if (!calibracaoValidaAte || !DATE_ONLY_RE.test(calibracaoValidaAte.trim())) {
    return false;
  }
  const readingDay = toSaoPauloCalendarDateKey(readingTimestamp);
  if (!readingDay) return false;
  return calibracaoValidaAte.trim() >= readingDay;
}

export function assertValidPetApprovalRuleSettings(
  limits: PetEffectiveLimits,
): void {
  if (
    !Number.isInteger(limits.jornadaHoras) ||
    limits.jornadaHoras < 1 ||
    limits.jornadaHoras > PET_MAX_VALIDADE_TOTAL_HORAS
  ) {
    throw new BadRequestException(
      'Jornada da PET deve ser um número inteiro entre 1 e 24 horas.',
    );
  }
  if (
    !Number.isInteger(limits.validadeMedicaoInicialMinutos) ||
    limits.validadeMedicaoInicialMinutos < 1 ||
    limits.validadeMedicaoInicialMinutos > 1440
  ) {
    throw new BadRequestException(
      'Validade da medição inicial da PET deve ser um número inteiro entre 1 e 1440 minutos.',
    );
  }
  assertStricterAirLimits(limits);
}

function assertStricterAirLimits(limits: PetEffectiveLimits): void {
  if (
    !Number.isFinite(limits.o2MinPercent) ||
    limits.o2MinPercent < PET_AIR_LIMITS_NR33.o2MinPercent ||
    limits.o2MinPercent > PET_AIR_LIMITS_NR33.o2MaxPercent
  ) {
    throw new BadRequestException(
      'O limite mínimo de O₂ na PET não pode ser menor que 19,5% (NR-33 item 33.5.15).',
    );
  }
  if (
    !Number.isFinite(limits.o2MaxPercent) ||
    limits.o2MaxPercent > PET_AIR_LIMITS_NR33.o2MaxPercent ||
    limits.o2MaxPercent < limits.o2MinPercent
  ) {
    throw new BadRequestException(
      'O limite máximo de O₂ na PET não pode ultrapassar 23,0% nem ser inferior ao limite mínimo (NR-33 item 33.5.15).',
    );
  }
  if (
    !Number.isFinite(limits.maxLelPercent) ||
    limits.maxLelPercent < 0 ||
    limits.maxLelPercent > PET_AIR_LIMITS_NR33.maxLelPercent
  ) {
    throw new BadRequestException(
      'O limite de inflamáveis na PET não pode ultrapassar 10% do LIE (NR-33).',
    );
  }
  if (
    !Number.isFinite(limits.maxCoPpm) ||
    limits.maxCoPpm < 0 ||
    limits.maxCoPpm > PET_AIR_LIMITS_NR33.maxCoPpm
  ) {
    throw new BadRequestException(
      'O limite de CO na PET não pode ultrapassar 39 ppm (NR-15).',
    );
  }
  if (
    !Number.isFinite(limits.maxH2sPpm) ||
    limits.maxH2sPpm < 0 ||
    limits.maxH2sPpm > PET_AIR_LIMITS_NR33.maxH2sPpm
  ) {
    throw new BadRequestException(
      'O limite de H₂S na PET não pode ultrapassar 8 ppm (NR-15).',
    );
  }
}

export function assertPetInitialWindowWithinJornada(
  inicioInput: Date | string,
  fimInput: Date | string,
  jornadaHoras: number,
): void {
  const inicio = new Date(inicioInput);
  const fim = new Date(fimInput);
  if (Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) {
    return;
  }
  const durationMs = fim.getTime() - inicio.getTime();
  if (durationMs > jornadaHoras * HOUR_MS) {
    throw new BadRequestException(
      `A validade inicial da PET não pode exceder a jornada de ${jornadaHoras}h configurada para a empresa (NR-33).`,
    );
  }
  if (durationMs > PET_MAX_VALIDADE_TOTAL_HORAS * HOUR_MS) {
    throw new BadRequestException(
      'A validade total da PET não pode ultrapassar 24 horas a partir do início (NR-33 item 33.5.12.1.1).',
    );
  }
}

export function assertPetExtensionWindow(
  inicioInput: Date | string,
  currentFimInput: Date | string,
  newFimInput: Date | string,
): Date {
  const inicio = new Date(inicioInput);
  const currentFim = new Date(currentFimInput);
  const newFim = new Date(newFimInput);
  if (Number.isNaN(newFim.getTime())) {
    throw new BadRequestException('Nova data/hora de término inválida.');
  }
  if (newFim.getTime() <= currentFim.getTime()) {
    throw new BadRequestException(
      'A nova data/hora de término da prorrogação deve ser posterior à validade atual.',
    );
  }
  if (
    newFim.getTime() - inicio.getTime() >
    PET_MAX_VALIDADE_TOTAL_HORAS * HOUR_MS
  ) {
    throw new BadRequestException(
      'A validade total da PET com prorrogações não pode ultrapassar 24 horas a partir do início (NR-33 item 33.5.12.1.1).',
    );
  }
  return newFim;
}

export function validatePetWriteFieldsOrThrow(params: {
  espacoConfinado: boolean;
  identificacao?: string | null;
  objetivo?: string | null;
  vigiaNome?: string | null;
  executantes?: string[];
  vigias?: string[];
  dataHoraInicio: Date | string;
  dataHoraFim: Date | string;
  jornadaHoras: number;
}): void {
  if (!params.espacoConfinado) {
    return;
  }
  assertPetInitialWindowWithinJornada(
    params.dataHoraInicio,
    params.dataHoraFim,
    params.jornadaHoras,
  );
  if (!params.identificacao?.trim()) {
    throw new BadRequestException(
      'Identificação do espaço confinado é obrigatória em PET (NR-33 item 33.5.6, a).',
    );
  }
  if (!params.objetivo?.trim()) {
    throw new BadRequestException(
      'Objetivo da entrada é obrigatório em PET (NR-33 item 33.5.6, b).',
    );
  }
  if (params.vigiaNome?.trim()) {
    throw new BadRequestException(
      'Em PETs, selecione os vigias no cadastro em vez de informar nome livre (NR-33).',
    );
  }
  const executanteSet = new Set(params.executantes ?? []);
  const overlap = (params.vigias ?? []).some((id) => executanteSet.has(id));
  if (overlap) {
    throw new BadRequestException(
      'Um vigia não pode atuar simultaneamente como trabalhador autorizado (executante) na mesma PET (NR-33 item 33.3.4, c).',
    );
  }
}

export function findLatestAtmosphericReading(
  readings: PtAtmosphericReading[],
): PtAtmosphericReading | null {
  if (readings.length === 0) return null;
  let latest = readings[0];
  let latestSortKey = resolveReadingSortMs(latest, 0);
  for (let i = 1; i < readings.length; i += 1) {
    const candidate = readings[i];
    const sortKey = resolveReadingSortMs(candidate, i);
    if (sortKey >= latestSortKey) {
      latest = candidate;
      latestSortKey = sortKey;
    }
  }
  return latest;
}

function resolveReadingSortMs(
  reading: PtAtmosphericReading,
  index: number,
): number {
  if (reading.registrado_em) {
    const parsed = new Date(reading.registrado_em).getTime();
    if (!Number.isNaN(parsed)) {
      return parsed * 1000 + index;
    }
  }
  return index;
}

export function hasPetHazardsAndControls(pt: Pt): boolean {
  const hasAprHazards =
    Boolean(pt.apr?.risk_items?.length) || Boolean(pt.apr?.risks?.length);
  const hasOwnControls =
    Boolean(pt.control_description?.trim()) ||
    Boolean(pt.probability && pt.severity && pt.exposure);
  return hasAprHazards || hasOwnControls;
}

export function collectPetIdentificationAndWindowBlockers(
  pt: Pt,
  limits: PetEffectiveLimits,
  reasons: string[],
): void {
  if (!pt.identificacao_espaco_confinado?.trim()) {
    reasons.push(
      'PET exige a identificação do espaço confinado (NR-33 item 33.5.6, a).',
    );
  }
  if (!pt.objetivo_entrada?.trim()) {
    reasons.push(
      'PET exige o objetivo da entrada no espaço confinado (NR-33 item 33.5.6, b).',
    );
  }
  if (!pt.plano_resgate?.trim() || !pt.contato_emergencia?.trim()) {
    reasons.push(
      'PET em espaço confinado exige plano de resgate e contato de emergência (NR-33).',
    );
  }
  if (!hasPetHazardsAndControls(pt)) {
    reasons.push(
      'PET exige perigos e medidas de controle definidos na APR vinculada ou na própria permissão (NR-33 item 33.5.6, c-d).',
    );
  }
  collectPetValidityWindowBlockers(pt, limits, reasons);
}

function collectPetValidityWindowBlockers(
  pt: Pt,
  limits: PetEffectiveLimits,
  reasons: string[],
): void {
  if (!pt.data_hora_inicio || !pt.data_hora_fim) return;
  const durationMs =
    new Date(pt.data_hora_fim).getTime() -
    new Date(pt.data_hora_inicio).getTime();
  if (Number.isNaN(durationMs)) return;
  const hasExtensions =
    Array.isArray(pt.prorrogacoes) && pt.prorrogacoes.length > 0;
  if (!hasExtensions && durationMs > limits.jornadaHoras * HOUR_MS) {
    reasons.push(
      `A validade inicial da PET excede a jornada de ${limits.jornadaHoras}h configurada pela empresa (NR-33).`,
    );
  }
  if (durationMs > PET_MAX_VALIDADE_TOTAL_HORAS * HOUR_MS) {
    reasons.push(
      'A validade total da PET não pode ultrapassar 24 horas (NR-33 item 33.5.12.1.1).',
    );
  }
}

export function collectPetPeopleAndSignatureBlockers(
  pt: Pt,
  signedIds: Set<string>,
  reasons: string[],
): number {
  const supervisores = Array.isArray(pt.supervisores_entrada)
    ? pt.supervisores_entrada
    : [];
  const vigias = Array.isArray(pt.vigias) ? pt.vigias : [];
  const executantes = Array.isArray(pt.executantes) ? pt.executantes : [];

  if (supervisores.length === 0) {
    reasons.push(
      'PET exige ao menos um supervisor de entrada vinculado (NR-33 item 33.5.6, f).',
    );
  }
  if (vigias.length === 0) {
    reasons.push(
      'PET exige ao menos um vigia vinculado (NR-33 item 33.5.6, f).',
    );
  }
  if (executantes.length === 0) {
    reasons.push(
      'PET exige ao menos um executante autorizado vinculado (NR-33 item 33.5.6, h).',
    );
  }

  const executanteIdSet = new Set(executantes.map((u) => u.id));
  const overlapCount = vigias.filter((u) => executanteIdSet.has(u.id)).length;
  if (overlapCount > 0) {
    reasons.push(
      formatCountLabel(
        overlapCount,
        'vigia listado também como executante autorizado na PET (vedado pela NR-33)',
        'vigias listados também como executantes autorizados na PET (vedado pela NR-33)',
      ),
    );
  }

  const pendingSupervisores = supervisores.filter(
    (u) => !signedIds.has(u.id),
  ).length;
  const pendingVigias = vigias.filter((u) => !signedIds.has(u.id)).length;
  const pendingExecutantes = executantes.filter(
    (u) => !signedIds.has(u.id),
  ).length;

  if (pendingSupervisores > 0) {
    reasons.push(
      formatCountLabel(
        pendingSupervisores,
        'supervisor de entrada sem assinatura',
        'supervisores de entrada sem assinatura',
      ),
    );
  }
  if (pendingVigias > 0) {
    reasons.push(
      formatCountLabel(
        pendingVigias,
        'vigia sem assinatura',
        'vigias sem assinatura',
      ),
    );
  }
  if (pendingExecutantes > 0) {
    reasons.push(
      formatCountLabel(
        pendingExecutantes,
        'executante sem assinatura',
        'executantes sem assinatura',
      ),
    );
  }

  return pendingSupervisores + pendingVigias + pendingExecutantes;
}

export function collectPetAtmosphericBlockers(
  pt: Pt,
  limits: PetEffectiveLimits,
  supervisorIds: Set<string>,
  now: Date,
  reasons: string[],
): void {
  const readings = Array.isArray(pt.medicoes_atmosfericas)
    ? pt.medicoes_atmosfericas
    : [];
  if (readings.length === 0) {
    reasons.push(
      'PET sem leitura atmosférica inicial registrada pelo supervisor de entrada (NR-33).',
    );
    return;
  }

  const latest = findLatestAtmosphericReading(readings);
  if (latest) {
    const latestViolations = getAtmosphericReadingViolations(latest, limits);
    if (latestViolations.length > 0) {
      reasons.push(
        `Última leitura atmosférica fora dos limites NR-33: ${latestViolations.join('; ')}.`,
      );
    }
  }

  collectInitialReadingBlockers(readings, limits, supervisorIds, now, reasons);
}

function collectInitialReadingBlockers(
  readings: PtAtmosphericReading[],
  limits: PetEffectiveLimits,
  supervisorIds: Set<string>,
  now: Date,
  reasons: string[],
): void {
  const supervisorInitialReadings = readings.filter(
    (r) =>
      r.tipo === 'inicial' &&
      Boolean(r.medido_por_id) &&
      supervisorIds.has(r.medido_por_id as string),
  );
  if (supervisorInitialReadings.length === 0) {
    reasons.push(
      'PET exige medição atmosférica inicial registrada por um supervisor de entrada da permissão (NR-33).',
    );
    return;
  }

  const validNow = supervisorInitialReadings.some((r) =>
    isValidInitialReadingForApproval(r, limits, now),
  );
  if (validNow) return;

  const latestInitial = findLatestAtmosphericReading(supervisorInitialReadings);
  if (!latestInitial) return;

  const ts = latestInitial.registrado_em
    ? new Date(latestInitial.registrado_em)
    : null;
  if (!ts || Number.isNaN(ts.getTime())) {
    reasons.push(
      'Medição atmosférica inicial sem carimbo de data/hora válido para liberação.',
    );
    return;
  }
  if (
    !isCalibrationValidOnReadingDate(latestInitial.calibracao_valida_ate, ts)
  ) {
    reasons.push(
      'Medição atmosférica inicial com calibração do instrumento vencida ou não informada.',
    );
    return;
  }
  if (getAtmosphericReadingViolations(latestInitial, limits).length > 0) {
    return;
  }
  const ageMs = now.getTime() - ts.getTime();
  if (ageMs < 0 || ageMs > limits.validadeMedicaoInicialMinutos * MINUTE_MS) {
    reasons.push(
      `Medição atmosférica inicial expirada: realize nova medição até ${limits.validadeMedicaoInicialMinutos} minutos antes da liberação.`,
    );
  }
}

export function isValidInitialReadingForApproval(
  reading: PtAtmosphericReading,
  limits: PetEffectiveLimits,
  now: Date,
): boolean {
  if (!reading.registrado_em) return false;
  const recordedAt = new Date(reading.registrado_em);
  if (Number.isNaN(recordedAt.getTime())) return false;
  const ageMs = now.getTime() - recordedAt.getTime();
  if (ageMs < 0 || ageMs > limits.validadeMedicaoInicialMinutos * MINUTE_MS) {
    return false;
  }
  if (
    !isCalibrationValidOnReadingDate(reading.calibracao_valida_ate, recordedAt)
  ) {
    return false;
  }
  return getAtmosphericReadingViolations(reading, limits).length === 0;
}

export function normalizeNrCodigo(nrCodigo?: string | null): string {
  return String(nrCodigo ?? '')
    .trim()
    .toUpperCase();
}

export function hasValidNr33Training(
  userTrainings: Training[],
  ptEnd: Date,
  now: Date,
): boolean {
  const active = excludeSupersededTrainings(userTrainings, userTrainings, now);
  return active.some((training) => {
    if (normalizeNrCodigo(training.nr_codigo) !== 'NR-33') return false;
    const concluido = training.data_conclusao
      ? new Date(training.data_conclusao)
      : null;
    if (
      !concluido ||
      Number.isNaN(concluido.getTime()) ||
      concluido.getTime() > now.getTime()
    ) {
      return false;
    }
    const expiry = resolveTrainingExpirationEndOfDay(training.data_vencimento);
    return expiry !== null && expiry.getTime() >= ptEnd.getTime();
  });
}

export function collectPetHealthAndTrainingBlockers(params: {
  pt: Pt;
  petPeopleIds: string[];
  statusMap: Map<string, WorkerOperationalStatus>;
  trainingsByUser: Map<string, Training[]>;
  now: Date;
  reasons: string[];
}): void {
  const uniqueIds = Array.from(new Set(params.petPeopleIds));
  if (uniqueIds.length === 0) return;

  let asoMissingCount = 0;
  let asoWithoutExpiryCount = 0;
  let nr33MissingCount = 0;
  const ptEnd = params.pt.data_hora_fim
    ? new Date(params.pt.data_hora_fim)
    : params.now;

  for (const userId of uniqueIds) {
    const exam = params.statusMap.get(userId)?.medicalExam;
    const isApto = exam?.status === 'VALIDO' && exam.resultado === 'apto';
    if (isApto && !exam.data_vencimento) {
      // Sem a data não há como afirmar que o ASO cobre a PET até o término.
      asoWithoutExpiryCount += 1;
    } else if (
      !isApto ||
      // Válido hoje não basta: a PET pode terminar depois do vencimento.
      isBrazilCivilDateExpired(exam.data_vencimento, ptEnd)
    ) {
      asoMissingCount += 1;
    }

    const userTrainings = params.trainingsByUser.get(userId) ?? [];
    if (!hasValidNr33Training(userTrainings, ptEnd, params.now)) {
      nr33MissingCount += 1;
    }
  }

  if (asoMissingCount > 0) {
    params.reasons.push(
      formatCountLabel(
        asoMissingCount,
        'pessoa na PET sem ASO válido com resultado "apto" até o término da permissão',
        'pessoas na PET sem ASO válido com resultado "apto" até o término da permissão',
      ),
    );
  }
  if (asoWithoutExpiryCount > 0) {
    params.reasons.push(
      formatCountLabel(
        asoWithoutExpiryCount,
        'pessoa na PET com ASO sem data de vencimento (informe a data no cadastro do exame)',
        'pessoas na PET com ASO sem data de vencimento (informe a data no cadastro dos exames)',
      ),
    );
  }
  if (nr33MissingCount > 0) {
    params.reasons.push(
      formatCountLabel(
        nr33MissingCount,
        'pessoa na PET sem treinamento NR-33 válido até o término da permissão',
        'pessoas na PET sem treinamento NR-33 válido até o término da permissão',
      ),
    );
  }
}
