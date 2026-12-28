import { EntityManager, type FindOptionsWhere, In, IsNull, Not } from 'typeorm';
import {
  DocumentRetainedName,
  type RetainedNameModule,
} from '../../shared/entities/document-retained-name.entity';
import { DocumentUser } from './entities/user.entity';

/** Como aparece, num documento, quem pediu exclusão pela LGPD. */
export const ERASED_PERSON_NAME = 'Titular excluído (LGPD)';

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

/**
 * Pessoas excluídas citadas no documento: direto nele, numa lista ou um nível
 * abaixo, como nas assinaturas e nas etapas de aprovação.
 */
function findErasedPeople(value: unknown, depth = 0): DocumentUser[] {
  if (value instanceof DocumentUser) {
    return value.nome === ERASED_PERSON_NAME ? [value] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => findErasedPeople(item, depth));
  }
  if (value === null || typeof value !== 'object' || depth > 1) {
    return [];
  }
  return Object.values(value).flatMap((item) =>
    findErasedPeople(item, depth + 1),
  );
}

/**
 * Devolve o nome de quem pediu exclusão aos documentos que a norma manda
 * arquivar. Passado o prazo, a limpeza diária apaga o nome e a pessoa volta a
 * aparecer como excluída.
 */
export async function restoreRetainedNames(
  manager: EntityManager,
  module: RetainedNameModule | readonly RetainedNameModule[],
  documents: Array<{ id: string }>,
): Promise<void> {
  const erased = documents.flatMap((document) =>
    findErasedPeople(document).map((person) => ({
      documentId: document.id,
      person,
    })),
  );
  if (erased.length === 0) {
    return;
  }

  const modules: readonly RetainedNameModule[] =
    typeof module === 'string' ? [module] : module;
  const where: FindOptionsWhere<DocumentRetainedName> = {
    module:
      modules.length === 1 ? modules[0] : In<RetainedNameModule>([...modules]),
    document_id: In<string>([
      ...new Set(erased.map((item) => item.documentId)),
    ]),
    user_id: In<string>([...new Set(erased.map((item) => item.person.id))]),
  };

  const retained = await manager.getRepository(DocumentRetainedName).find({
    select: { id: true, document_id: true, user_id: true, nome: true },
    where,
  });
  const names = new Map(
    retained.map((row) => [`${row.document_id}:${row.user_id}`, row.nome]),
  );
  for (const { documentId, person } of erased) {
    person.nome = names.get(`${documentId}:${person.id}`) ?? person.nome;
  }
}
