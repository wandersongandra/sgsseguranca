import { EntityManager, In, IsNull, Not } from 'typeorm';
import { DocumentUser } from './entities/user.entity';

type PersonId = string | null | undefined;

/**
 * Entre as pessoas que já estão no documento, quais saíram do cadastro. A
 * edição mantém essas pessoas; só quem entra agora precisa estar ativo.
 */
export async function findRemovedPeople(
  manager: EntityManager,
  ids: PersonId[],
): Promise<Set<string>> {
  const uniqueIds = [...new Set(ids.filter((id): id is string => !!id))];
  if (uniqueIds.length === 0) {
    return new Set();
  }

  const removed = await manager.getRepository(DocumentUser).find({
    select: { id: true },
    where: { id: In(uniqueIds), deletedAt: Not(IsNull()) },
  });
  return new Set(removed.map((person) => person.id));
}

/**
 * Participantes de um documento que se prova por assinatura (APR, PT e DDS).
 * Quem assinou fica, mesmo fora do cadastro. Quem saiu sem assinar não
 * participou: deixa a lista e não trava a aprovação nem o PDF.
 *
 * As assinaturas só são consultadas quando alguém da lista saiu do cadastro.
 */
export async function keepActiveOrSigned<
  T extends { id: string; deletedAt?: Date | null },
>(
  people: T[] | null | undefined,
  findSignerIds: () => Promise<Set<string>>,
): Promise<T[]> {
  const list = people ?? [];
  if (!list.some((person) => person.deletedAt)) {
    return list;
  }

  const signerIds = await findSignerIds();
  return list.filter((person) => !person.deletedAt || signerIds.has(person.id));
}
