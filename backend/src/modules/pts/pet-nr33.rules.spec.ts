import { BadRequestException } from '@nestjs/common';
import { Training } from '../trainings/entities/training.entity';
import type { WorkerOperationalStatus } from '../users/worker-operational-status.service';
import type { Pt, PtAtmosphericReading } from './entities/pt.entity';
import {
  getAtmosphericReadingViolations,
  PET_AIR_LIMITS_NR33,
  resolvePetLimits,
} from './pt-display';
import {
  assertPetExtensionWindow,
  assertPetInitialWindowWithinJornada,
  assertValidPetApprovalRuleSettings,
  collectPetAtmosphericBlockers,
  collectPetHealthAndTrainingBlockers,
  collectPetIdentificationAndWindowBlockers,
  collectPetPeopleAndSignatureBlockers,
  hasValidNr33Training,
  isCalibrationValidOnReadingDate,
  validatePetWriteFieldsOrThrow,
} from './pet-nr33.rules';

describe('pet-nr33.rules', () => {
  const defaultLimits = resolvePetLimits(null);

  describe('limites atmosféricos NR-33 / NR-15 e configuração estrita', () => {
    it('aceita leitura exatamente dentro dos limites legais', () => {
      const violations = getAtmosphericReadingViolations(
        { oxigenio: 19.5, inflamaveis_lel: 9.9, co: 39, h2s: 8 },
        defaultLimits,
      );
      expect(violations).toEqual([]);

      const upperO2 = getAtmosphericReadingViolations(
        { oxigenio: 23.0, inflamaveis_lel: 0, co: 0, h2s: 0 },
        defaultLimits,
      );
      expect(upperO2).toEqual([]);
    });

    it('reprova O2 abaixo de 19,5% ou acima de 23,0%, inflamáveis >= 10% LIE, CO > 39 ppm e H2S > 8 ppm', () => {
      expect(
        getAtmosphericReadingViolations(
          { oxigenio: 19.4, inflamaveis_lel: 0, co: 0, h2s: 0 },
          defaultLimits,
        ).length,
      ).toBe(1);
      expect(
        getAtmosphericReadingViolations(
          { oxigenio: 23.1, inflamaveis_lel: 0, co: 0, h2s: 0 },
          defaultLimits,
        ).length,
      ).toBe(1);
      expect(
        getAtmosphericReadingViolations(
          { oxigenio: 20.9, inflamaveis_lel: 10, co: 0, h2s: 0 },
          defaultLimits,
        ).length,
      ).toBe(1);
      expect(
        getAtmosphericReadingViolations(
          { oxigenio: 20.9, inflamaveis_lel: 0, co: 40, h2s: 0 },
          defaultLimits,
        ).length,
      ).toBe(1);
      expect(
        getAtmosphericReadingViolations(
          { oxigenio: 20.9, inflamaveis_lel: 0, co: 0, h2s: 8.1 },
          defaultLimits,
        ).length,
      ).toBe(1);
    });

    it('aceita parâmetros mais restritivos da empresa e rejeita qualquer afrouxamento', () => {
      expect(() =>
        assertValidPetApprovalRuleSettings({
          ...defaultLimits,
          jornadaHoras: 6,
          validadeMedicaoInicialMinutos: 15,
          o2MinPercent: 20.0,
          o2MaxPercent: 22.0,
          maxLelPercent: 5,
          maxCoPpm: 25,
          maxH2sPpm: 5,
        }),
      ).not.toThrow();

      const looserCases = [
        { ...defaultLimits, jornadaHoras: 0 },
        { ...defaultLimits, jornadaHoras: 25 },
        {
          ...defaultLimits,
          o2MinPercent: PET_AIR_LIMITS_NR33.o2MinPercent - 0.1,
        },
        {
          ...defaultLimits,
          o2MaxPercent: PET_AIR_LIMITS_NR33.o2MaxPercent + 0.1,
        },
        { ...defaultLimits, o2MinPercent: 21.5, o2MaxPercent: 21.0 },
        { ...defaultLimits, maxLelPercent: 11 },
        { ...defaultLimits, maxCoPpm: 40 },
        { ...defaultLimits, maxH2sPpm: 9 },
      ];
      for (const candidate of looserCases) {
        expect(() => assertValidPetApprovalRuleSettings(candidate)).toThrow(
          BadRequestException,
        );
      }
    });
  });

  describe('jornada inicial e teto total de 24 horas', () => {
    it('aceita janela inicial até a jornada da empresa e recusa quando ultrapassa', () => {
      expect(() =>
        assertPetInitialWindowWithinJornada(
          '2026-06-01T08:00:00.000Z',
          '2026-06-01T16:00:00.000Z',
          8,
        ),
      ).not.toThrow();

      expect(() =>
        assertPetInitialWindowWithinJornada(
          '2026-06-01T08:00:00.000Z',
          '2026-06-01T16:01:00.000Z',
          8,
        ),
      ).toThrow(BadRequestException);
    });

    it('recusa prorrogação anterior ao fim atual ou que ultrapasse 24h do início', () => {
      expect(() =>
        assertPetExtensionWindow(
          '2026-06-01T08:00:00.000Z',
          '2026-06-01T16:00:00.000Z',
          '2026-06-02T08:00:00.000Z',
        ),
      ).not.toThrow();

      expect(() =>
        assertPetExtensionWindow(
          '2026-06-01T08:00:00.000Z',
          '2026-06-01T16:00:00.000Z',
          '2026-06-02T08:01:00.000Z',
        ),
      ).toThrow(BadRequestException);

      expect(() =>
        assertPetExtensionWindow(
          '2026-06-01T08:00:00.000Z',
          '2026-06-01T16:00:00.000Z',
          '2026-06-01T15:59:00.000Z',
        ),
      ).toThrow(BadRequestException);
    });
  });

  describe('calibração e medição inicial na aprovação', () => {
    it('aceita calibração válida na data da leitura em São Paulo e recusa calibração vencida', () => {
      const readingMoment = '2026-06-02T01:30:00.000Z'; // 2026-06-01 22:30 BRT
      expect(isCalibrationValidOnReadingDate('2026-06-01', readingMoment)).toBe(
        true,
      );
      expect(isCalibrationValidOnReadingDate('2026-05-31', readingMoment)).toBe(
        false,
      );
    });

    it('bloqueia quando medição inicial não foi feita por supervisor, expirou (> N min) ou última leitura está fora do limite', () => {
      const now = new Date('2026-06-01T12:00:00.000Z');
      const supervisors = new Set(['sup-1']);

      const badActorReasons: string[] = [];
      collectPetAtmosphericBlockers(
        {
          espaco_confinado: true,
          medicoes_atmosfericas: [
            {
              id: 'r1',
              tipo: 'inicial',
              hora: '08:50',
              oxigenio: 20.9,
              inflamaveis_lel: 0,
              co: 0,
              h2s: 0,
              instrumento: 'MX6',
              calibracao_valida_ate: '2026-12-31',
              medido_por_id: 'vigia-1',
              registrado_em: '2026-06-01T11:50:00.000Z',
              responsavel: 'Vigia Teste',
            },
          ],
        } as unknown as Pt,
        defaultLimits,
        supervisors,
        now,
        badActorReasons,
      );
      expect(
        badActorReasons.some((r) => r.includes('supervisor de entrada')),
      ).toBe(true);

      const expiredReasons: string[] = [];
      collectPetAtmosphericBlockers(
        {
          espaco_confinado: true,
          medicoes_atmosfericas: [
            {
              id: 'r2',
              tipo: 'inicial',
              hora: '08:00',
              oxigenio: 20.9,
              inflamaveis_lel: 0,
              co: 0,
              h2s: 0,
              instrumento: 'MX6',
              calibracao_valida_ate: '2026-12-31',
              medido_por_id: 'sup-1',
              registrado_em: '2026-06-01T11:25:00.000Z', // 35 min antes (> 30 min)
              responsavel: 'Sup Teste',
            },
          ],
        } as unknown as Pt,
        defaultLimits,
        supervisors,
        now,
        expiredReasons,
      );
      expect(expiredReasons.some((r) => r.includes('expirada'))).toBe(true);

      const outOfLimitLaterReadings: PtAtmosphericReading[] = [
        {
          id: 'r1',
          tipo: 'inicial',
          hora: '08:40',
          oxigenio: 20.9,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'MX6',
          calibracao_valida_ate: '2026-12-31',
          medido_por_id: 'sup-1',
          registrado_em: '2026-06-01T11:45:00.000Z',
          responsavel: 'Sup Teste',
        },
        {
          id: 'r2',
          tipo: 'durante',
          hora: '08:55',
          oxigenio: 18.5,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'MX6',
          calibracao_valida_ate: '2026-12-31',
          medido_por_id: 'sup-1',
          registrado_em: '2026-06-01T11:55:00.000Z',
          responsavel: 'Sup Teste',
        },
      ];
      const latestBadReasons: string[] = [];
      collectPetAtmosphericBlockers(
        { medicoes_atmosfericas: outOfLimitLaterReadings } as Pt,
        defaultLimits,
        supervisors,
        now,
        latestBadReasons,
      );
      expect(
        latestBadReasons.some((r) => r.includes('fora dos limites NR-33')),
      ).toBe(true);
    });
  });

  describe('pessoas, assinaturas, ASO apto, treinamento NR-33 e ausência de nomes nas recusas', () => {
    it('valida escrita e bloqueia vigia atuando como executante, identificação ausente e nome livre de vigia', () => {
      expect(() =>
        validatePetWriteFieldsOrThrow({
          espacoConfinado: true,
          identificacao: 'Tanque 01',
          objetivo: 'Inspeção',
          vigiaNome: '',
          executantes: ['u1'],
          vigias: ['u1'],
          dataHoraInicio: '2026-06-01T08:00:00.000Z',
          dataHoraFim: '2026-06-01T12:00:00.000Z',
          jornadaHoras: 8,
        }),
      ).toThrow('trabalhador autorizado (executante)');

      expect(() =>
        validatePetWriteFieldsOrThrow({
          espacoConfinado: true,
          identificacao: 'Tanque 01',
          objetivo: 'Inspeção',
          vigiaNome: 'Nome Livre',
          executantes: ['u1'],
          vigias: ['u2'],
          dataHoraInicio: '2026-06-01T08:00:00.000Z',
          dataHoraFim: '2026-06-01T12:00:00.000Z',
          jornadaHoras: 8,
        }),
      ).toThrow('nome livre');
    });

    it('emite contagens sem expor nomes de trabalhadores e valida ASO apto + NR-33 >= fim da PET', () => {
      const reasons: string[] = [];
      const pt = {
        id: 'pet-1',
        identificacao_espaco_confinado: '',
        objetivo_entrada: '',
        plano_resgate: 'Tripé',
        contato_emergencia: '193',
        data_hora_inicio: new Date('2026-06-01T08:00:00.000Z'),
        data_hora_fim: new Date('2026-06-01T15:00:00.000Z'),
        supervisores_entrada: [{ id: 'sup-1', nome: 'Carlos Segredo' }],
        vigias: [{ id: 'vig-1', nome: 'Maria Oculta' }],
        executantes: [{ id: 'exe-1', nome: 'João Confidencial' }],
      } as unknown as Pt;

      collectPetIdentificationAndWindowBlockers(pt, defaultLimits, reasons);
      collectPetPeopleAndSignatureBlockers(pt, new Set(['sup-1']), reasons);

      const statusMap = new Map<string, WorkerOperationalStatus>([
        [
          'sup-1',
          {
            medicalExam: {
              status: 'VALIDO',
              resultado: 'apto',
              data_vencimento: new Date('2027-01-10T00:00:00.000Z'),
            },
          } as WorkerOperationalStatus,
        ],
        [
          'vig-1',
          {
            medicalExam: { status: 'VALIDO', resultado: 'apto_com_restricoes' },
          } as WorkerOperationalStatus,
        ],
        [
          'exe-1',
          {
            medicalExam: { status: 'VENCIDO', resultado: 'apto' },
          } as WorkerOperationalStatus,
        ],
      ]);

      const trainingsByUser = new Map<string, Training[]>([
        [
          'sup-1',
          [
            {
              id: 't1',
              user_id: 'sup-1',
              nr_codigo: 'NR-33',
              data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
              data_vencimento: new Date('2026-06-01T00:00:00.000Z'),
            } as Training,
          ],
        ],
        [
          'vig-1',
          [
            {
              id: 't2',
              user_id: 'vig-1',
              nr_codigo: 'NR-33',
              data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
              // Vence em 31/05, antes do fim da PET em 01/06
              data_vencimento: new Date('2026-05-31T00:00:00.000Z'),
            } as Training,
          ],
        ],
      ]);

      collectPetHealthAndTrainingBlockers({
        pt,
        petPeopleIds: ['sup-1', 'vig-1', 'exe-1'],
        statusMap,
        trainingsByUser,
        now: new Date('2026-06-01T08:00:00.000Z'),
        reasons,
      });

      const joined = reasons.join(' | ');
      expect(joined).toContain('1 vigia sem assinatura');
      expect(joined).toContain('1 executante sem assinatura');
      expect(joined).toContain(
        '2 pessoas na PET sem ASO válido com resultado "apto" até o término da permissão',
      );
      expect(joined).toContain(
        '2 pessoas na PET sem treinamento NR-33 válido até o término da permissão',
      );
      expect(joined).not.toContain('Carlos Segredo');
      expect(joined).not.toContain('Maria Oculta');
      expect(joined).not.toContain('João Confidencial');
    });

    it.each([
      [
        'vence antes do término',
        'apto',
        '2026-06-10',
        'pessoa na PET sem ASO válido com resultado "apto" até o término da permissão',
      ],
      ['vence no dia do término', 'apto', '2026-06-11', null],
      [
        'não tem vencimento informado',
        'apto',
        null,
        'pessoa na PET com ASO sem data de vencimento (informe a data no cadastro do exame)',
      ],
      // O motivo principal é o resultado; a data não resolveria.
      [
        'não é apto nem tem vencimento',
        'apto_com_restricoes',
        null,
        'pessoa na PET sem ASO válido com resultado "apto" até o término da permissão',
      ],
    ])('ASO que %s', (_case, resultado, expiry, expected) => {
      const reasons: string[] = [];
      collectPetHealthAndTrainingBlockers({
        pt: {
          // 20h do dia 10 às 6h do dia 11, em Brasília.
          data_hora_inicio: new Date('2026-06-10T23:00:00.000Z'),
          data_hora_fim: new Date('2026-06-11T09:00:00.000Z'),
        } as Pt,
        petPeopleIds: ['exe-1'],
        statusMap: new Map([
          [
            'exe-1',
            {
              medicalExam: {
                status: 'VALIDO',
                resultado,
                data_vencimento: expiry,
              },
            } as unknown as WorkerOperationalStatus,
          ],
        ]),
        trainingsByUser: new Map(),
        now: new Date('2026-06-10T22:00:00.000Z'),
        reasons,
      });

      expect(reasons.filter((reason) => reason.includes('ASO'))).toEqual(
        expected ? [`1 ${expected}`] : [],
      );
    });

    it('considera treinamento NR-33 substituído/vencido por data_hora_fim', () => {
      const now = new Date('2026-06-01T08:00:00.000Z');
      const ptEnd = new Date('2026-06-01T16:00:00.000Z');
      expect(
        hasValidNr33Training(
          [
            {
              id: 't-ok',
              nr_codigo: 'NR-33',
              data_conclusao: new Date('2026-01-10T00:00:00.000Z'),
              data_vencimento: new Date('2026-06-01T00:00:00.000Z'),
            } as Training,
          ],
          ptEnd,
          now,
        ),
      ).toBe(true);
      expect(
        hasValidNr33Training(
          [
            {
              id: 't-future',
              nr_codigo: 'NR-33',
              data_conclusao: new Date('2026-06-15T00:00:00.000Z'),
              data_vencimento: new Date('2027-06-15T00:00:00.000Z'),
            } as Training,
          ],
          ptEnd,
          now,
        ),
      ).toBe(false);
      expect(
        hasValidNr33Training(
          [
            {
              id: 't-wrong-nr',
              nr_codigo: 'NR-35',
              data_conclusao: new Date('2026-01-10T00:00:00.000Z'),
              data_vencimento: new Date('2027-06-01T00:00:00.000Z'),
            } as Training,
          ],
          ptEnd,
          now,
        ),
      ).toBe(false);
    });
  });
});
