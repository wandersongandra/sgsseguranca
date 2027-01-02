import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isApiCronDisabled } from './scheduler.util';

describe('isApiCronDisabled', () => {
  it('retorna true quando API_CRONS_DISABLED=true', () => {
    expect(isApiCronDisabled({ API_CRONS_DISABLED: 'true' })).toBe(true);
  });

  it('retorna false quando API_CRONS_DISABLED não estiver habilitado', () => {
    expect(isApiCronDisabled({ API_CRONS_DISABLED: 'false' })).toBe(false);
    expect(isApiCronDisabled({})).toBe(false);
  });
});

describe('tarefas com hora marcada', () => {
  it('toda tarefa diária ou semanal roda no horário de Brasília', () => {
    const source = join(__dirname, '../..');
    const withoutTimeZone = readdirSync(source, {
      recursive: true,
      encoding: 'utf8',
    })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .flatMap((file) =>
        (
          readFileSync(join(source, file), 'utf8').match(/@Cron\([^)]*\)/g) ??
          []
        )
          // Com hora fixa: `'30 3 * * *'` ou `EVERY_DAY_AT_...`.
          .filter((cron) => /'[\d,]+ [\d,]+ |_AT_/.test(cron))
          .filter((cron) => !cron.includes('BRAZIL_TIME_ZONE'))
          .map((cron) => `${file}: ${cron}`),
      );

    expect(withoutTimeZone).toEqual([]);
  });
});
