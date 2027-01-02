import {
  excludeSupersededTrainings,
  type TrainingSupersessionRecord,
} from './training-supersession';

const NOW = new Date('2026-11-25T12:00:00.000Z');

const record = (
  overrides: Partial<Record<keyof TrainingSupersessionRecord, unknown>> = {},
): TrainingSupersessionRecord =>
  ({
    user_id: 'user-1',
    nome: 'NR-35 Trabalho em Altura',
    nr_codigo: null,
    data_conclusao: '2024-10-01',
    data_vencimento: '2026-10-01',
    bloqueia_operacao_quando_vencido: true,
    ...overrides,
  }) as TrainingSupersessionRecord;

const renewal = (
  overrides: Parameters<typeof record>[0] = {},
): TrainingSupersessionRecord =>
  record({
    data_conclusao: '2026-09-20',
    data_vencimento: '2028-09-20',
    ...overrides,
  });

const remaining = (...others: TrainingSupersessionRecord[]) => {
  const expired = record();
  return excludeSupersededTrainings([expired], [expired, ...others], NOW);
};

describe('excludeSupersededTrainings', () => {
  it('mantém o vencido quando não há registro mais novo', () => {
    expect(remaining()).toHaveLength(1);
  });

  it('retira o vencido quando o mesmo colaborador renovou o treinamento', () => {
    expect(remaining(renewal())).toHaveLength(0);
  });

  it('ignora caixa, acentos e espaços repetidos no nome e no código NR', () => {
    const expired = record({
      nome: 'Espaço  Confinado ',
      nr_codigo: 'NR-33',
    });
    const newer = renewal({
      nome: 'ESPACO CONFINADO',
      nr_codigo: ' nr-33 ',
    });

    expect(
      excludeSupersededTrainings([expired], [expired, newer], NOW),
    ).toHaveLength(0);
  });

  it.each([
    ['outro colaborador', { user_id: 'user-2' }],
    ['outro nome', { nome: 'NR-35 Resgate' }],
    ['outro código NR', { nr_codigo: 'NR-35' }],
    ['mesmo vencimento', { data_vencimento: '2026-10-01' }],
    ['vencimento anterior', { data_vencimento: '2026-09-30' }],
    ['conclusão futura', { data_conclusao: '2026-12-01' }],
    [
      'vencido que não bloqueia',
      {
        data_vencimento: '2026-11-01',
        bloqueia_operacao_quando_vencido: false,
      },
    ],
    ['data de vencimento inválida', { data_vencimento: 'sem data' }],
  ])('mantém o vencido quando o outro registro é de %s', (_label, change) => {
    expect(remaining(renewal(change))).toHaveLength(1);
  });

  it('aceita como substituto um registro em dia que não bloqueia', () => {
    expect(
      remaining(renewal({ bloqueia_operacao_quando_vencido: false })),
    ).toHaveLength(0);
  });

  it.each([
    ['texto', '2026-11-26'],
    ['data do banco', new Date('2026-11-26T00:00:00.000Z')],
  ])(
    'às 22h no Brasil, a conclusão de amanhã (%s) ainda não substitui',
    (_label, data_conclusao) => {
      const tonight = new Date('2026-11-26T01:00:00.000Z');
      const afterMidnight = new Date('2026-11-26T03:30:00.000Z');
      const expired = record();
      const newer = renewal({ data_conclusao });
      const remainingAt = (now: Date) =>
        excludeSupersededTrainings([expired], [expired, newer], now);

      expect(remainingAt(tonight)).toHaveLength(1);
      expect(remainingAt(afterMidnight)).toHaveLength(0);
    },
  );

  it('entre vários vencidos bloqueantes, só o de vencimento mais recente continua bloqueando', () => {
    const oldest = record({ data_vencimento: '2024-10-01' });
    const latest = record({ data_vencimento: '2026-10-01' });

    expect(
      excludeSupersededTrainings([oldest, latest], [oldest, latest], NOW),
    ).toEqual([latest]);
  });
});
