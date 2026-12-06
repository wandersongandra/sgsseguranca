import {
  formatMedicalExamDateOnly,
  getMedicalExamDateKey,
  getMedicalExamExpiryTone,
  toMedicalExamInputDateValue,
} from './date';

describe('medical exams date helpers', () => {
  it('extrai a data ISO sem considerar timezone', () => {
    expect(getMedicalExamDateKey('2026-05-14T03:00:00.000Z')).toBe('2026-05-14');
    expect(toMedicalExamInputDateValue('2026-05-14T03:00:00.000Z')).toBe('2026-05-14');
  });

  it('formata datas sem deslocamento de fuso', () => {
    expect(formatMedicalExamDateOnly('2026-05-14T03:00:00.000Z')).toBe('14/05/2026');
  });

  it('classifica vencimento com base em data de calendário', () => {
    // Usa tempo LOCAL, igual ao date-fns (parseISO sem fuso = meia-noite local,
    // startOfDay = meia-noite local). Usar UTC aqui causava falha entre 21h-24h
    // Brasília (UTC-3) porque getUTCDate() já retornava o dia seguinte.
    const pad = (n: number) => String(n).padStart(2, '0');
    const localKey = (d: Date) =>
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    const today = new Date();
    const todayKey = localKey(today);

    const yesterdayDate = new Date(today);
    yesterdayDate.setDate(today.getDate() - 1);
    const expiredKey = localKey(yesterdayDate);

    const soonDate = new Date(today);
    soonDate.setDate(today.getDate() + 15);
    const soonKey = localKey(soonDate);

    const validDate = new Date(today);
    validDate.setDate(today.getDate() + 60);
    const validKey = localKey(validDate);

    expect(getMedicalExamExpiryTone(null)).toEqual({
      label: 'Sem vencimento',
      tone: 'neutral',
    });
    expect(getMedicalExamExpiryTone(expiredKey)).toEqual({
      label: 'Vencido',
      tone: 'danger',
    });
    expect(getMedicalExamExpiryTone(soonKey)).toEqual({
      label: 'Vence em breve',
      tone: 'warning',
    });
    expect(getMedicalExamExpiryTone(validKey)).toEqual({
      label: 'Em dia',
      tone: 'success',
    });
    expect(getMedicalExamDateKey(todayKey)).toBe(todayKey);
  });
});
