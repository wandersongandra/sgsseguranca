import { validate } from 'class-validator';
import { IsEmailList, MAX_EMAIL_LIST_ITEMS } from './email-list.validator';

class Probe {
  @IsEmailList()
  to!: unknown;
}

async function isValid(to: unknown): Promise<boolean> {
  const probe = new Probe();
  probe.to = to;
  return (await validate(probe)).length === 0;
}

describe('IsEmailList', () => {
  it('accepts e-mails separated by commas or semicolons', async () => {
    await expect(isValid('sst@empresa.com.br')).resolves.toBe(true);
    await expect(
      isValid('a@empresa.com; b@empresa.com , c@empresa.com'),
    ).resolves.toBe(true);
  });

  it('rejects lists with any invalid item, empty lists and non-strings', async () => {
    for (const to of [
      '',
      ' , ; ',
      'a@empresa.com, nao-e-email',
      "' OR '1'='1' --",
      '[object Object]',
      { $gt: '' },
      ['a@empresa.com'],
      42,
    ]) {
      await expect(isValid(to)).resolves.toBe(false);
    }
  });

  it(`rejects more than ${MAX_EMAIL_LIST_ITEMS} recipients`, async () => {
    const many = Array.from(
      { length: MAX_EMAIL_LIST_ITEMS + 1 },
      (_, index) => `u${index}@empresa.com`,
    );
    await expect(isValid(many.join(','))).resolves.toBe(false);
    await expect(
      isValid(many.slice(0, MAX_EMAIL_LIST_ITEMS).join(',')),
    ).resolves.toBe(true);
  });
});
