import type { Training } from './entities/training.entity';
import {
  getBrazilCivilDateKey,
  getBrazilDateKey,
  resolveBrazilCivilDateEndOfDay,
} from '../../shared/utils/document-calendar.util';

export type TrainingSupersessionRecord = Pick<
  Training,
  | 'user_id'
  | 'nome'
  | 'nr_codigo'
  | 'data_conclusao'
  | 'data_vencimento'
  | 'bloqueia_operacao_quando_vencido'
>;

const normalizeKeyPart = (value: string | null | undefined): string =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

const identityKey = (record: TrainingSupersessionRecord): string =>
  JSON.stringify([
    record.user_id,
    normalizeKeyPart(record.nome),
    normalizeKeyPart(record.nr_codigo),
  ]);

const toExpirationTime = (value: Date | string): number =>
  resolveBrazilCivilDateEndOfDay(value)?.getTime() ?? Number.NaN;

// Um registro com conclusão futura ainda não foi feito, e um vencido que não
// bloqueia deixaria o colaborador liberado sem nenhum treinamento em dia.
const canSupersede = (
  record: TrainingSupersessionRecord,
  now: Date,
): boolean => {
  const conclusion = getBrazilCivilDateKey(record.data_conclusao);
  return (
    conclusion !== null &&
    conclusion <= getBrazilDateKey(now) &&
    (toExpirationTime(record.data_vencimento) >= now.getTime() ||
      record.bloqueia_operacao_quando_vencido)
  );
};

/**
 * Remove de `expired` os registros substituídos: o mesmo colaborador tem outro,
 * com o mesmo nome e código NR, que vence depois. É assim que um treinamento é
 * renovado, já que o registro com certificado emitido não pode ser editado nem
 * excluído.
 */
export function excludeSupersededTrainings<
  T extends TrainingSupersessionRecord,
>(expired: T[], records: TrainingSupersessionRecord[], now: Date): T[] {
  const latestExpiryByKey = new Map<string, number>();
  for (const record of records) {
    if (!canSupersede(record, now)) {
      continue;
    }
    const key = identityKey(record);
    const expiry = toExpirationTime(record.data_vencimento);
    if (expiry > (latestExpiryByKey.get(key) ?? Number.NEGATIVE_INFINITY)) {
      latestExpiryByKey.set(key, expiry);
    }
  }

  return expired.filter((training) => {
    const latest = latestExpiryByKey.get(identityKey(training));
    return !(
      latest !== undefined &&
      latest > toExpirationTime(training.data_vencimento)
    );
  });
}
