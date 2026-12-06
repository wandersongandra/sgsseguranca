import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  StaleEntityVersionException,
  lockAndAssertRowVersion,
} from './row-version.util';

class FakeEntity {}

function makeManager(row: { id: string; row_version: number } | null) {
  const findOne = jest.fn().mockResolvedValue(row);
  const getRepository = jest.fn(() => ({ findOne }));
  return {
    manager: { getRepository } as unknown as EntityManager,
    findOne,
    getRepository,
  };
}

describe('lockAndAssertRowVersion', () => {
  it('passa quando a versão da linha é a que foi lida', async () => {
    const { manager } = makeManager({ id: 'a-1', row_version: 3 });

    await expect(
      lockAndAssertRowVersion(manager, FakeEntity, 'a-1', 3, 'Auditoria'),
    ).resolves.toBeUndefined();
  });

  it('trava a linha com FOR UPDATE e lê só id e row_version, sem relações', async () => {
    const { manager, findOne, getRepository } = makeManager({
      id: 'a-1',
      row_version: 3,
    });

    await lockAndAssertRowVersion(manager, FakeEntity, 'a-1', 3, 'Auditoria');

    expect(getRepository).toHaveBeenCalledWith(FakeEntity);
    expect(findOne).toHaveBeenCalledWith({
      where: { id: 'a-1' },
      select: { id: true, row_version: true },
      lock: { mode: 'pessimistic_write' },
      loadEagerRelations: false,
    });
  });

  it('lança 409 quando outra requisição já gravou (versão maior)', async () => {
    const { manager } = makeManager({ id: 'a-1', row_version: 4 });

    const promise = lockAndAssertRowVersion(
      manager,
      FakeEntity,
      'a-1',
      3,
      'Auditoria',
    );

    await expect(promise).rejects.toBeInstanceOf(StaleEntityVersionException);
    await expect(promise).rejects.toBeInstanceOf(ConflictException);
    await expect(promise).rejects.toMatchObject({ status: 409 });
  });

  it('a mensagem nomeia o documento e orienta a recarregar', async () => {
    const { manager } = makeManager({ id: 'a-1', row_version: 9 });

    await expect(
      lockAndAssertRowVersion(manager, FakeEntity, 'a-1', 3, 'Treinamento'),
    ).rejects.toThrow(/Treinamento .*Recarregue e tente novamente/);
  });

  it('linha removida ou excluída nesse meio-tempo também é conflito', async () => {
    const { manager } = makeManager(null);

    await expect(
      lockAndAssertRowVersion(manager, FakeEntity, 'a-1', 3, 'Auditoria'),
    ).rejects.toBeInstanceOf(StaleEntityVersionException);
  });
});
