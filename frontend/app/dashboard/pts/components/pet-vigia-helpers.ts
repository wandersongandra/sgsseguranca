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

export function isListedPetRecorder(
  snapshot: PtAccessLogResponse | null,
  userId?: string | null,
): boolean {
  if (!snapshot || !userId) {
    return false;
  }
  const inSupervisors = (snapshot.pt.supervisores_entrada ?? []).some(
    (person) => person.id === userId,
  );
  if (inSupervisors) return true;
  return (snapshot.pt.vigias ?? []).some((person) => person.id === userId);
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

export function formatAccessDateTimeBr(value?: string | null): string {
  if (!value) return '-';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? String(value)
    : BRT_DATE_TIME.format(parsed).replace(',', '');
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
  if (err?.code === 'ERR_NETWORK') {
    return 'Sem conexão com o servidor. O controle do vigia exige conexão ativa e nada foi gravado localmente.';
  }
  if (typeof err?.message === 'string' && err.message.trim()) {
    return err.message;
  }
  return 'Falha ao registrar evento no servidor. Nada foi alterado localmente.';
}
