export const CLOSED_PT_STATUSES = [
  'Aprovada',
  'Encerrada',
  'Expirada',
  'Cancelada',
] as const;

export type ClosedPtStatus = (typeof CLOSED_PT_STATUSES)[number];
export type PtReadinessTone = 'success' | 'neutral' | 'warning' | 'danger';

export interface PtReadinessDisplay {
  isClosed: boolean;
  ready: boolean;
  tone: PtReadinessTone;
  statusLabel: string;
  releaseLabel: string;
  stepPillLabel: string;
  headline: string;
  description: string;
  suppressBlockers: boolean;
}

export function isClosedPtStatus(
  status?: string | null,
): status is ClosedPtStatus {
  return (
    typeof status === 'string' &&
    (CLOSED_PT_STATUSES as readonly string[]).includes(status)
  );
}

export function formatCountLabel(
  count: number,
  singular: string,
  plural: string,
): string {
  const normalized = Number.isFinite(count)
    ? Math.max(0, Math.trunc(count))
    : 0;
  return `${normalized} ${normalized === 1 ? singular : plural}`;
}

export function getPtReadinessDisplay(
  status: string | null | undefined,
  ready: boolean,
): PtReadinessDisplay {
  switch (status) {
    case 'Aprovada':
      return {
        isClosed: true,
        ready: true,
        tone: 'success',
        statusLabel: 'Aprovada',
        releaseLabel: 'Aprovada',
        stepPillLabel: 'Aprovada',
        headline: 'PT aprovada',
        description: 'A PT foi aprovada e não possui pendências de liberação.',
        suppressBlockers: true,
      };
    case 'Encerrada':
      return {
        isClosed: true,
        ready: false,
        tone: 'neutral',
        statusLabel: 'Encerrada',
        releaseLabel: 'Encerrada',
        stepPillLabel: 'Encerrada',
        headline: 'PT encerrada',
        description:
          'A PT foi encerrada; o histórico operacional está preservado.',
        suppressBlockers: true,
      };
    case 'Expirada':
      return {
        isClosed: true,
        ready: false,
        tone: 'warning',
        statusLabel: 'Expirada',
        releaseLabel: 'Expirada',
        stepPillLabel: 'Expirada',
        headline: 'PT expirada',
        description:
          'A validade da PT terminou; esta permissão não está liberada para execução.',
        suppressBlockers: true,
      };
    case 'Cancelada':
      return {
        isClosed: true,
        ready: false,
        tone: 'danger',
        statusLabel: 'Cancelada',
        releaseLabel: 'Cancelada',
        stepPillLabel: 'Cancelada',
        headline: 'PT cancelada',
        description:
          'Esta PT foi cancelada e não pode ser liberada ou utilizada.',
        suppressBlockers: true,
      };
    default:
      return {
        isClosed: false,
        ready,
        tone: ready ? 'success' : 'warning',
        statusLabel: ready ? 'Pronta' : 'Bloqueada',
        releaseLabel: ready ? 'Liberável' : 'Com bloqueios',
        stepPillLabel: ready
          ? 'Pronta para liberar'
          : 'Há bloqueios de fechamento',
        headline: ready
          ? 'PT pronta para revisão final'
          : 'Pendências antes da liberação',
        description: ready
          ? 'Os dados principais, os checklists críticos e as assinaturas mínimas já estão consistentes.'
          : 'Use este painel para identificar rapidamente o que ainda impede uma liberação segura da atividade.',
        suppressBlockers: false,
      };
  }
}

export const PET_DEFAULT_JORNADA_HORAS = 8;
export const PET_MAX_VALIDADE_TOTAL_HORAS = 24;
export const PET_DEFAULT_VALIDADE_MEDICAO_INICIAL_MINUTOS = 30;

export const PET_AIR_LIMITS_NR33 = {
  o2MinPercent: 19.5,
  o2MaxPercent: 23.0,
  maxLelPercent: 10,
  maxCoPpm: 39,
  maxH2sPpm: 8,
} as const;

export const PET_MOTIVOS_ENCERRAMENTO = [
  'Atividades concluídas',
  'Condição não prevista',
  'Saída de todos os trabalhadores do espaço confinado',
  'Substituição de vigia por outro não relacionado na PET',
] as const;

export type PetLimitsInput = {
  petJornadaHoras?: number | null;
  petValidadeMedicaoInicialMinutos?: number | null;
  petO2MinPercent?: number | null;
  petO2MaxPercent?: number | null;
  petMaxLelPercent?: number | null;
  petMaxCoPpm?: number | null;
  petMaxH2sPpm?: number | null;
} | null;

export type PetEffectiveLimits = {
  jornadaHoras: number;
  validadeMedicaoInicialMinutos: number;
  o2MinPercent: number;
  o2MaxPercent: number;
  maxLelPercent: number;
  maxCoPpm: number;
  maxH2sPpm: number;
};

function pickFiniteNumber(
  value: number | null | undefined,
  fallback: number,
): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function resolvePetLimits(rules?: PetLimitsInput): PetEffectiveLimits {
  return {
    jornadaHoras: pickFiniteNumber(
      rules?.petJornadaHoras,
      PET_DEFAULT_JORNADA_HORAS,
    ),
    validadeMedicaoInicialMinutos: pickFiniteNumber(
      rules?.petValidadeMedicaoInicialMinutos,
      PET_DEFAULT_VALIDADE_MEDICAO_INICIAL_MINUTOS,
    ),
    o2MinPercent: pickFiniteNumber(
      rules?.petO2MinPercent,
      PET_AIR_LIMITS_NR33.o2MinPercent,
    ),
    o2MaxPercent: pickFiniteNumber(
      rules?.petO2MaxPercent,
      PET_AIR_LIMITS_NR33.o2MaxPercent,
    ),
    maxLelPercent: pickFiniteNumber(
      rules?.petMaxLelPercent,
      PET_AIR_LIMITS_NR33.maxLelPercent,
    ),
    maxCoPpm: pickFiniteNumber(
      rules?.petMaxCoPpm,
      PET_AIR_LIMITS_NR33.maxCoPpm,
    ),
    maxH2sPpm: pickFiniteNumber(
      rules?.petMaxH2sPpm,
      PET_AIR_LIMITS_NR33.maxH2sPpm,
    ),
  };
}

export function getPetReadingTypeLabel(tipo?: string | null): string {
  if (tipo === 'inicial') return 'Inicial (antes da entrada)';
  if (tipo === 'durante') return 'Durante o trabalho';
  return 'Registro legado';
}

export function getAtmosphericReadingViolations(
  reading: {
    oxigenio: number;
    inflamaveis_lel: number;
    co: number;
    h2s: number;
  },
  limits: PetEffectiveLimits = resolvePetLimits(null),
): string[] {
  const violations: string[] = [];
  if (
    !Number.isFinite(reading.oxigenio) ||
    reading.oxigenio < limits.o2MinPercent ||
    reading.oxigenio > limits.o2MaxPercent
  ) {
    violations.push(
      `O₂ (${reading.oxigenio}%) fora da faixa ${limits.o2MinPercent}%–${limits.o2MaxPercent}%`,
    );
  }
  const lelExceeded =
    limits.maxLelPercent <= 0
      ? reading.inflamaveis_lel !== 0
      : reading.inflamaveis_lel >= limits.maxLelPercent;
  if (
    !Number.isFinite(reading.inflamaveis_lel) ||
    reading.inflamaveis_lel < 0 ||
    lelExceeded
  ) {
    const lelLabel =
      limits.maxLelPercent <= 0 ? '0% LIE' : `< ${limits.maxLelPercent}% LIE`;
    violations.push(
      `Inflamáveis (${reading.inflamaveis_lel}% LIE) acima do permitido (${lelLabel})`,
    );
  }
  if (
    !Number.isFinite(reading.co) ||
    reading.co < 0 ||
    reading.co > limits.maxCoPpm
  ) {
    violations.push(
      `CO (${reading.co} ppm) acima do permitido (≤ ${limits.maxCoPpm} ppm)`,
    );
  }
  if (
    !Number.isFinite(reading.h2s) ||
    reading.h2s < 0 ||
    reading.h2s > limits.maxH2sPpm
  ) {
    violations.push(
      `H₂S (${reading.h2s} ppm) acima do permitido (≤ ${limits.maxH2sPpm} ppm)`,
    );
  }
  return violations;
}

export function formatBrDecimal(value: number, minOneDecimal = false): string {
  if (!Number.isFinite(value)) return '-';
  const text =
    minOneDecimal && Number.isInteger(value * 10)
      ? value.toFixed(1)
      : String(value);
  return text.replace('.', ',');
}

export function formatPetAirLimitsSummary(
  limits: PetEffectiveLimits = resolvePetLimits(null),
): string {
  const lelText =
    limits.maxLelPercent <= 0
      ? 'inflamáveis 0% do LIE'
      : `inflamáveis abaixo de ${formatBrDecimal(limits.maxLelPercent)}% do LIE`;
  return `O₂ de ${formatBrDecimal(limits.o2MinPercent, true)}% a ${formatBrDecimal(limits.o2MaxPercent, true)}% · ${lelText} · CO até ${formatBrDecimal(limits.maxCoPpm)} ppm · H₂S até ${formatBrDecimal(limits.maxH2sPpm)} ppm`;
}

export type PtAccessTipoLike =
  'entrada' | 'saida' | 'parada' | 'retomada' | 'abandono' | 'correcao';

export type PtAccessPersonLike = {
  id: string;
  nome?: string | null;
  funcao?: string | null;
};

export type PtAccessLike = {
  id: string;
  pt_id?: string | null;
  tipo: PtAccessTipoLike;
  executante_id?: string | null;
  executante?: PtAccessPersonLike | null;
  registrado_por_id?: string | null;
  registrado_por?: PtAccessPersonLike | null;
  referencia_acesso_id?: string | null;
  motivo?: string | null;
  observacao?: string | null;
  registrado_em: Date | string;
};

export type PetAccessInsideWorker = {
  executante_id: string;
  nome: string;
  funcao: string | null;
  entrada_em: string;
  ultimo_acesso_id: string;
};

export type PetAccessStopInterval = {
  tipo: 'parada' | 'abandono';
  inicio_em: string;
  fim_em: string | null;
  motivo: string;
  duracao_minutos: number | null;
};

export type PetAccessCorrectionInfo = {
  id: string;
  motivo: string;
  registrado_em: string;
  registrado_por_nome: string;
};

export type PetExtensionPrefill = {
  intervalos_parada_retomada: string;
  continuidade_e_substituicoes: string;
};

export type PetAccessComputedState = {
  operacaoStatus: 'aberta' | 'parada' | 'abandono';
  hasAbandono: boolean;
  dentro: PetAccessInsideWorker[];
  headcount: number;
  intervalosParadaRetomada: PetAccessStopInterval[];
  correctionByTargetId: Map<string, PetAccessCorrectionInfo>;
  entriesByWorkerId: Map<string, number>;
  exitsByWorkerId: Map<string, number>;
  entradasTotal: number;
  saidasTotal: number;
  activeCount: number;
  totalEvents: number;
};

export function getPetAccessTypeLabel(tipo?: string | null): string {
  switch (tipo) {
    case 'entrada':
      return 'Entrada';
    case 'saida':
      return 'Saída';
    case 'parada':
      return 'Parada';
    case 'retomada':
      return 'Retomada';
    case 'abandono':
      return 'Abandono';
    case 'correcao':
      return 'Correção';
    default:
      return 'Registro';
  }
}

function toTimestampIso(value: Date | string): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function toTimestampMs(value: Date | string): number {
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

export function sortPetAccessesChronologically<T extends PtAccessLike>(
  acessos: readonly T[],
): T[] {
  return [...acessos].sort((a, b) => {
    const diff =
      toTimestampMs(a.registrado_em) - toTimestampMs(b.registrado_em);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
}

function buildCorrectionMap(
  ordered: readonly PtAccessLike[],
): Map<string, PetAccessCorrectionInfo> {
  const map = new Map<string, PetAccessCorrectionInfo>();
  for (const event of ordered) {
    if (event.tipo !== 'correcao' || !event.referencia_acesso_id) continue;
    map.set(event.referencia_acesso_id, {
      id: event.id,
      motivo: (event.motivo || '').trim(),
      registrado_em: toTimestampIso(event.registrado_em),
      registrado_por_nome:
        event.registrado_por?.nome?.trim() || 'Não identificado',
    });
  }
  return map;
}

type MutableAccessState = {
  operacaoStatus: 'aberta' | 'parada' | 'abandono';
  hasAbandono: boolean;
  insideMap: Map<string, PetAccessInsideWorker>;
  intervalos: PetAccessStopInterval[];
  openStop: PetAccessStopInterval | null;
  entriesByWorkerId: Map<string, number>;
  exitsByWorkerId: Map<string, number>;
  entradasTotal: number;
  saidasTotal: number;
  activeCount: number;
};

function closeOpenStopInterval(
  state: MutableAccessState,
  endIso: string,
): void {
  if (!state.openStop) return;
  const startMs = toTimestampMs(state.openStop.inicio_em);
  const endMs = toTimestampMs(endIso);
  state.openStop.fim_em = endIso;
  state.openStop.duracao_minutos =
    endMs >= startMs ? Math.round((endMs - startMs) / 60_000) : 0;
  state.intervalos.push(state.openStop);
  state.openStop = null;
}

function applyEntryEvent(
  state: MutableAccessState,
  event: PtAccessLike,
  workerMap: Map<string, PtAccessPersonLike>,
): void {
  if (!event.executante_id) return;
  const worker = workerMap.get(event.executante_id) ?? event.executante;
  state.insideMap.set(event.executante_id, {
    executante_id: event.executante_id,
    nome: worker?.nome?.trim() || 'Trabalhador autorizado',
    funcao: worker?.funcao?.trim() || null,
    entrada_em: toTimestampIso(event.registrado_em),
    ultimo_acesso_id: event.id,
  });
  state.entradasTotal += 1;
  state.entriesByWorkerId.set(
    event.executante_id,
    (state.entriesByWorkerId.get(event.executante_id) ?? 0) + 1,
  );
}

function applyExitEvent(state: MutableAccessState, event: PtAccessLike): void {
  if (!event.executante_id) return;
  state.insideMap.delete(event.executante_id);
  state.saidasTotal += 1;
  state.exitsByWorkerId.set(
    event.executante_id,
    (state.exitsByWorkerId.get(event.executante_id) ?? 0) + 1,
  );
}

function applyActiveEvent(
  state: MutableAccessState,
  event: PtAccessLike,
  workerMap: Map<string, PtAccessPersonLike>,
): void {
  state.activeCount += 1;
  const eventIso = toTimestampIso(event.registrado_em);
  if (event.tipo === 'entrada') {
    applyEntryEvent(state, event, workerMap);
  } else if (event.tipo === 'saida') {
    applyExitEvent(state, event);
  } else if (event.tipo === 'parada' || event.tipo === 'abandono') {
    closeOpenStopInterval(state, eventIso);
    state.openStop = {
      tipo: event.tipo,
      inicio_em: eventIso,
      fim_em: null,
      motivo: (event.motivo || '').trim() || 'Não informado',
      duracao_minutos: null,
    };
    state.operacaoStatus = event.tipo;
    if (event.tipo === 'abandono') {
      state.hasAbandono = true;
    }
  } else if (event.tipo === 'retomada') {
    if (state.operacaoStatus === 'abandono') {
      return;
    }
    closeOpenStopInterval(state, eventIso);
    state.operacaoStatus = 'aberta';
  }
}

export function computePetAccessState(
  acessos: readonly PtAccessLike[],
  workers: readonly PtAccessPersonLike[] = [],
): PetAccessComputedState {
  const ordered = sortPetAccessesChronologically(acessos);
  const correctionByTargetId = buildCorrectionMap(ordered);
  const workerMap = new Map(workers.map((w) => [w.id, w]));

  const state: MutableAccessState = {
    operacaoStatus: 'aberta',
    hasAbandono: false,
    insideMap: new Map(),
    intervalos: [],
    openStop: null,
    entriesByWorkerId: new Map(),
    exitsByWorkerId: new Map(),
    entradasTotal: 0,
    saidasTotal: 0,
    activeCount: 0,
  };

  for (const event of ordered) {
    if (event.tipo === 'correcao' || correctionByTargetId.has(event.id)) {
      continue;
    }
    applyActiveEvent(state, event, workerMap);
  }

  const intervalosParadaRetomada = state.openStop
    ? [...state.intervalos, state.openStop]
    : state.intervalos;

  return {
    operacaoStatus: state.operacaoStatus,
    hasAbandono: state.hasAbandono,
    dentro: Array.from(state.insideMap.values()),
    headcount: state.insideMap.size,
    intervalosParadaRetomada,
    correctionByTargetId,
    entriesByWorkerId: state.entriesByWorkerId,
    exitsByWorkerId: state.exitsByWorkerId,
    entradasTotal: state.entradasTotal,
    saidasTotal: state.saidasTotal,
    activeCount: state.activeCount,
    totalEvents: ordered.length,
  };
}

function formatSaoPauloTimeShort(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

function formatSaoPauloDateTimeShort(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(parsed)
    .replace(',', '');
}

export function buildPetExtensionPrefill(
  acessos: readonly PtAccessLike[],
  workers: readonly PtAccessPersonLike[] = [],
): PetExtensionPrefill {
  if (acessos.length === 0) {
    return {
      intervalos_parada_retomada: '',
      continuidade_e_substituicoes: '',
    };
  }

  const summary = computePetAccessState(acessos, workers);
  const intervalosText =
    summary.intervalosParadaRetomada.length > 0
      ? summary.intervalosParadaRetomada
          .map((item) => {
            const inicio = formatSaoPauloDateTimeShort(item.inicio_em);
            if (item.tipo === 'abandono' && !item.fim_em) {
              return `Abandono ${inicio} (${item.motivo})`;
            }
            const label = item.tipo === 'abandono' ? 'Abandono' : 'Parada';
            const fim = item.fim_em
              ? formatSaoPauloTimeShort(item.fim_em)
              : 'em aberto';
            return `${label} ${inicio}–${fim} (${item.motivo})`;
          })
          .join('; ')
      : 'Nenhuma parada ou abandono registrado até o momento.';

  const workerNames = resolveWorkerNamesFromEvents(acessos, workers);
  const perWorker = Array.from(summary.entriesByWorkerId.entries()).map(
    ([workerId, entries]) => {
      const exits = summary.exitsByWorkerId.get(workerId) ?? 0;
      const name = workerNames.get(workerId) || 'Trabalhador autorizado';
      return `${name} (${formatCountLabel(entries, 'entrada', 'entradas')}, ${formatCountLabel(exits, 'saída', 'saídas')})`;
    },
  );
  const movementSummary = [
    formatCountLabel(
      summary.entradasTotal,
      'entrada registrada',
      'entradas registradas',
    ),
    formatCountLabel(
      summary.saidasTotal,
      'saída registrada',
      'saídas registradas',
    ),
    formatCountLabel(
      summary.headcount,
      'trabalhador dentro no momento',
      'trabalhadores dentro no momento',
    ),
  ].join(', ');

  const continuidadeText =
    perWorker.length > 0
      ? `${movementSummary}. Movimentação nominal: ${perWorker.join('; ')}.`
      : `${movementSummary}.`;

  return {
    intervalos_parada_retomada: intervalosText,
    continuidade_e_substituicoes: continuidadeText,
  };
}

function resolveWorkerNamesFromEvents(
  acessos: readonly PtAccessLike[],
  workers: readonly PtAccessPersonLike[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const w of workers) {
    if (w.id && w.nome?.trim()) map.set(w.id, w.nome.trim());
  }
  for (const item of acessos) {
    if (item.executante_id && item.executante?.nome?.trim()) {
      map.set(item.executante_id, item.executante.nome.trim());
    }
  }
  return map;
}
