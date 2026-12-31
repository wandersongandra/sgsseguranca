import type { Pt, PtAccessLogResponse } from '@/services/ptsService';

type MinimalPetForVigiaLink = Pick<
  Pt,
  'id' | 'espaco_confinado' | 'status' | 'supervisores_entrada' | 'vigias'
>;

export function canOpenPetVigiaLog(
  pt: MinimalPetForVigiaLink | null | undefined,
  userId?: string | null,
): boolean {
  if (!pt?.id || !pt.espaco_confinado || !userId) {
    return false;
  }
  if (!['Aprovada', 'Encerrada', 'Expirada'].includes(pt.status)) {
    return false;
  }
  const inSupervisors = (pt.supervisores_entrada ?? []).some(
    (person) => person.id === userId,
  );
  if (inSupervisors) return true;
  return (pt.vigias ?? []).some((person) => person.id === userId);
}

export const PET_STALE_SNAPSHOT_MS = 45_000;

export const PET_VIGIA_ONLY_RECORD_MESSAGE =
  'Apenas os vigias listados nesta PET podem registrar entradas, saídas e ocorrências. Se o supervisor de entrada for fazer a função de vigia, inclua-o também na lista de vigias da PET (NR-33 33.3.3 g).';

export const PET_NO_RESUME_AFTER_ABANDONO_MESSAGE =
  'Após ordem de abandono a PET não pode ser retomada. Registre a saída de todos e encerre a PET; para voltar ao espaço confinado, emita uma nova PET.';

export const PET_OFFLINE_RECORD_MESSAGE =
  'Sem resposta do servidor: não foi possível confirmar o registro. Mantenha a contagem em papel. Quando a conexão voltar, confira o histórico antes de registrar de novo; se o evento não aparecer, registre-o informando o horário real na observação.';

export const PET_OFFLINE_LOAD_MESSAGE =
  'Sem conexão com o servidor. O controle do vigia exige conexão ativa para carregar os dados da PET.';

const NETWORK_OR_TIMEOUT_CODES = new Set([
  'ERR_NETWORK',
  'ECONNABORTED',
  'ETIMEDOUT',
]);

export function isListedPetRecorder(
  snapshot: PtAccessLogResponse | null,
  userId?: string | null,
): boolean {
  if (!snapshot || !userId) {
    return false;
  }
  return (snapshot.pt.vigias ?? []).some((person) => person.id === userId);
}

export function isListedPetSupervisor(
  snapshot: PtAccessLogResponse | null,
  userId?: string | null,
): boolean {
  if (!snapshot || !userId) {
    return false;
  }
  return (snapshot.pt.supervisores_entrada ?? []).some(
    (person) => person.id === userId,
  );
}

export function petHasAbandono(
  acessos?: ReadonlyArray<{ tipo?: string }> | null,
): boolean {
  return (acessos ?? []).some((item) => item.tipo === 'abandono');
}

export function canRecordPetAccessNow(
  snapshot: PtAccessLogResponse | null,
  isListedRecorder: boolean,
): boolean {
  if (!snapshot || !isListedRecorder) {
    return false;
  }
  return snapshot.pt.status === 'Aprovada' && !snapshot.pt.pdf_file_key;
}

export function canReconcilePetExitNow(
  snapshot: PtAccessLogResponse | null,
  isListedRecorder: boolean,
): boolean {
  if (!snapshot || !isListedRecorder || snapshot.pt.pdf_file_key) {
    return false;
  }
  return (
    snapshot.pt.status === 'Aprovada' || snapshot.pt.status === 'Expirada'
  );
}

export function isAccessConflictError(error: unknown): boolean {
  const status = (error as { response?: { status?: number } })?.response
    ?.status;
  return status === 400 || status === 403 || status === 409;
}

const BRT_DATE_TIME = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const BRT_TIME_SECONDS = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export function formatAccessDateTimeBr(value?: string | null): string {
  if (!value) return '-';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? String(value)
    : BRT_DATE_TIME.format(parsed).replace(',', '');
}

export function formatAccessTimeSecondsBr(
  value?: Date | number | string | null,
): string {
  if (value === null || value === undefined || value === '') return '--:--:--';
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime())
    ? '--:--:--'
    : BRT_TIME_SECONDS.format(parsed);
}

export function isSnapshotStale(
  lastUpdatedAtMs: number | null,
  nowMs: number,
): boolean {
  if (lastUpdatedAtMs === null) return false;
  return nowMs - lastUpdatedAtMs > PET_STALE_SNAPSHOT_MS;
}

function extractApiErrorMessage(error: unknown): string | null {
  const apiMessage = (
    error as { response?: { data?: { message?: unknown } } } | null | undefined
  )?.response?.data?.message;
  if (typeof apiMessage === 'string' && apiMessage.trim()) {
    return apiMessage;
  }
  if (
    Array.isArray(apiMessage) &&
    typeof apiMessage[0] === 'string' &&
    apiMessage[0].trim()
  ) {
    return apiMessage[0];
  }
  return null;
}

export function isNetworkOrTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as {
    code?: unknown;
    isAxiosError?: unknown;
    request?: unknown;
    response?: unknown;
  };
  if (err.response) {
    return false;
  }
  if (typeof err.code === 'string' && NETWORK_OR_TIMEOUT_CODES.has(err.code)) {
    return true;
  }
  return err.isAxiosError === true && Boolean(err.request);
}

export function extractOnlineAccessErrorMessage(error: unknown): string {
  const apiMessage = extractApiErrorMessage(error);
  if (apiMessage) {
    return apiMessage;
  }
  if (isNetworkOrTimeoutError(error)) {
    return PET_OFFLINE_RECORD_MESSAGE;
  }
  if ((error as { response?: unknown } | null | undefined)?.response) {
    return 'Falha ao processar o registro no servidor. Confira o histórico antes de tentar novamente.';
  }
  return 'Ocorreu um erro inesperado na tela ao atualizar o controle. Confira o histórico para confirmar o estado atual.';
}

export function extractOnlineAccessLoadErrorMessage(error: unknown): string {
  const apiMessage = extractApiErrorMessage(error);
  if (apiMessage) {
    return apiMessage;
  }
  if (isNetworkOrTimeoutError(error)) {
    return PET_OFFLINE_LOAD_MESSAGE;
  }
  return 'Não foi possível carregar o controle do vigia. Tente novamente.';
}
