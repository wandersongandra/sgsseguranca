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
  'Sem conexão com o servidor. Nada foi salvo no sistema — mantenha a contagem em papel até a conexão voltar e, ao reconectar, registre o evento informando o horário real na observação.';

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

export function extractOnlineAccessErrorMessage(error: unknown): string {
  const err = error as {
    code?: string;
    message?: string;
    response?: { data?: { message?: unknown } };
  };
  const apiMessage = err?.response?.data?.message;
  if (typeof apiMessage === 'string' && apiMessage.trim()) {
    return apiMessage;
  }
  if (Array.isArray(apiMessage) && typeof apiMessage[0] === 'string') {
    return apiMessage[0];
  }
  if (err?.code === 'ERR_NETWORK' || !err?.response) {
    return PET_OFFLINE_RECORD_MESSAGE;
  }
  if (typeof err?.message === 'string' && err.message.trim()) {
    return err.message;
  }
  return 'Falha ao registrar evento no servidor. Nada foi alterado localmente.';
}
