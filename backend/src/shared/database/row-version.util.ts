import type { EntityManager, EntityTarget } from 'typeorm';
import { VersionConflictException } from '../exceptions/conflict.exceptions';

/**
 * Entidade com `@VersionColumn({ name: 'row_version' })`.
 */
export type RowVersioned = { id: string; row_version: number };

/**
 * A linha foi alterada por outra requisição depois de ter sido lida por esta.
 * Continua sendo um 409 (`ConflictException`): o cliente recarrega e refaz a
 * edição em vez de sobrescrever o trabalho do outro.
 */
export class StaleEntityVersionException extends VersionConflictException {
  constructor(label: string) {
    super(
      `${label} foi alterado(a) por outra requisição enquanto você editava. Recarregue e tente novamente.`,
    );
  }
}

const GUARD_TOLERANCE_MS = 1000;

/**
 * Recusa a edição feita sobre uma versão antiga do documento. Só a diferença
 * para mais conta: um relógio adiantado no aparelho não é conflito.
 */
export function assertNotEditedSince(
  updatedAt: Date | string,
  seenUpdatedAt: string | undefined,
): void {
  if (!seenUpdatedAt) return;
  const seen = new Date(seenUpdatedAt).getTime();
  if (new Date(updatedAt).getTime() - seen > GUARD_TOLERANCE_MS) {
    throw new VersionConflictException(
      'Este documento mudou depois que você o abriu. Abra a versão atual e refaça a alteração.',
    );
  }
}

/**
 * Trava a linha (`FOR UPDATE`) e confere que `row_version` ainda é a que foi
 * lida. Deve ser a PRIMEIRA instrução da transação que grava a entidade.
 *
 * Por que isto existe: `@VersionColumn` só INCREMENTA a versão a cada
 * `save`/`update`; o `save` do TypeORM não a compara com nada. Sem esta
 * conferência, o padrão `findOne` → `Object.assign` → `save` reverte colunas
 * que outra requisição alterou entre a leitura e a gravação (o `save` atualiza
 * toda coluna cujo valor difere da leitura nova do banco), inclusive ponteiros
 * de documento final (`pdf_file_key`) e campos de workflow.
 *
 * Com o lock mantido até o commit, entre esta conferência e o `save` nenhuma
 * outra transação grava a linha, então a cópia em memória está atualizada.
 *
 * `expectedVersion` deve ser capturado logo depois da leitura e ANTES de
 * `Object.assign(entity, dto)`, para não depender do conteúdo do payload.
 */
export async function lockAndAssertRowVersion<T extends RowVersioned>(
  manager: EntityManager,
  target: EntityTarget<T>,
  id: string,
  expectedVersion: number,
  label: string,
): Promise<void> {
  const current = await manager.getRepository<RowVersioned>(target).findOne({
    where: { id },
    select: { id: true, row_version: true },
    lock: { mode: 'pessimistic_write' },
    loadEagerRelations: false,
  });

  // Linha excluída (soft delete) ou removida nesse meio-tempo conta como
  // alterada: não há o que atualizar.
  if (!current || current.row_version !== expectedVersion) {
    throw new StaleEntityVersionException(label);
  }
}
