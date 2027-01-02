import { CACHE_MANAGER, type Cache } from '@nestjs/cache-manager';
import { MailService } from '../../src/infra/mail/mail.service';
import { describeFlows, useFlowKit } from './flow-kit';

const RECIPIENT = 'seguranca.resumo@e2e.test';

/** O relógio anda só para o código do sistema: banco e rede seguem reais. */
const REAL_TIMERS = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
] as const;

describeFlows('Fluxos — resumo diário por e-mail', () => {
  const kit = useFlowKit('resumo-diario');
  const sentAt: string[] = [];
  const cronsDisabled = process.env.API_CRONS_DISABLED;

  /** Roda a tarefa na hora de Brasília dada e devolve os envios até agora. */
  const runAt = async (time: string) => {
    jest.useFakeTimers({
      now: new Date(`${time}:00-03:00`),
      doNotFake: [...REAL_TIMERS],
    });
    try {
      await (
        kit.getService(MailService) as unknown as {
          runScheduledAlerts(): Promise<void>;
        }
      ).runScheduledAlerts();
    } finally {
      jest.useRealTimers();
    }
    return sentAt;
  };

  beforeAll(async () => {
    process.env.API_CRONS_DISABLED = 'false';
    await kit.getService<Cache>(CACHE_MANAGER).del('companies:active:ids');
    const mail = kit.getService(MailService);
    jest
      .spyOn(
        mail as unknown as { hasConfiguredProvider(): boolean },
        'hasConfiguredProvider',
      )
      .mockReturnValue(true);
    jest.spyOn(mail, 'sendMailSimple').mockImplementation((to) => {
      if (to === RECIPIENT) {
        sentAt.push(
          new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
        );
      }
      return Promise.resolve({ usingTestAccount: false } as never);
    });
  });

  afterAll(() => {
    process.env.API_CRONS_DISABLED = cronsDisabled;
    jest.restoreAllMocks();
  });

  it('sai uma vez, na hora que a empresa escolheu', async () => {
    await kit.actors.admin.patch('/mail/alerts/settings', {
      expect: 200,
      body: { deliveryHour: 8, recipients: [RECIPIENT] },
    });

    // Quinta-feira. Às 5h de Brasília o servidor marca 8h.
    expect(await runAt('2027-01-07T05:10')).toEqual([]);
    expect(await runAt('2027-01-07T08:02')).toEqual(['07/01/2027, 08:02:00']);
    expect(await runAt('2027-01-07T08:20')).toHaveLength(1);
  });

  it('registra o envio e calcula o próximo dia útil', async () => {
    expect(await runAt('2027-01-08T08:05')).toHaveLength(2);

    const settings = await kit.actors.admin.get<{
      deliveryHour: number;
      recipients: string[];
      lastScheduledDispatchAt: string;
    }>('/mail/alerts/settings', { expect: 200 });
    expect(settings.body).toMatchObject({
      deliveryHour: 8,
      recipients: [RECIPIENT],
      lastScheduledDispatchAt: '2027-01-08T11:05:00.000Z',
    });
    expect(await runAt('2027-01-09T08:05')).toHaveLength(2);
    expect(await runAt('2027-01-11T08:05')).toHaveLength(3);
  });
});
