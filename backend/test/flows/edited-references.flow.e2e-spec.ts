import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  type Body,
  createCatalogs,
  createDocuments,
  documentForms,
  nextSequence,
  type Records,
  recordOf,
} from './document-forms';
import { describeFlows, syntheticCpf, useFlowKit } from './flow-kit';

/** A entrega de EPI não tem edição, só devolução. */
const WITHOUT_EDIT = new Set(['/epi-assignments']);
/** O que cada rota exige ou recusa além das referências. */
const EXTRA: Record<string, (edited: Body, records: Records) => Body> = {
  // A auditoria é editada com o formulário inteiro.
  '/audits': (_edited, records) => documentForms['/audits'](records),
  // A obra da ação é a da origem.
  '/corrective-actions': ({ site_id: _site, ...edited }) => ({
    ...edited,
    source_type: 'nonconformity',
  }),
  '/dds': (edited) => ({ ...edited, confirm_signature_reset: true }),
};

/** O que cada documento aceita nascer sem ter. */
const OPTIONAL: Record<string, string[]> = {
  '/aprs': ['auditado_por_id'],
  '/pts': ['apr_id', 'auditado_por_id'],
  '/trainings': ['auditado_por_id', 'responsavel_tecnico_id'],
  '/cats': ['worker_id'],
  '/checklists': ['auditado_por_id'],
  '/nonconformities': ['checklist_id'],
  '/corrective-actions': ['responsible_user_id'],
  '/medical-exams': ['auditado_por_id'],
  '/service-orders': ['responsavel_id'],
};

/**
 * Trocar a obra, uma pessoa ou um vínculo respondia 200 com o valor novo, e o
 * banco continuava com o antigo. Aqui cada documento da obra 1 passa inteiro
 * para a obra 2, e a leitura seguinte tem de devolver o que a edição respondeu.
 */
describeFlows(
  'Fluxos — a edição grava a obra, as pessoas e os vínculos',
  () => {
    const kit = useFlowKit('referencias-editadas');
    const from: Records = {};
    const to: Records = {};

    const createPerson = async (role: Role, siteId: string) =>
      (
        await kit.actors.admin.post<{ id: string }>('/users', {
          expect: 201,
          kind: 'setup',
          body: {
            nome: 'Pessoa da Obra Nova',
            cpf: syntheticCpf(50_270_000 + nextSequence()),
            identity_type: 'employee_signer',
            profile_id: kit.user(role).profileId,
            site_id: siteId,
            site_ids: [siteId],
          },
        })
      ).body.id;

    it('prepara os mesmos documentos em duas obras', async () => {
      from.site = kit.tenant().siteId;
      from.technician = kit.user(Role.TST).id;
      from.worker = kit.user(Role.TRABALHADOR).id;
      await createCatalogs(kit.actors.admin, from);
      await createDocuments(kit.actors.admin, from);

      const site = await kit.actors.admin.post<{ id: string }>('/sites', {
        expect: 201,
        kind: 'setup',
        body: { nome: 'Obra Nova', endereco: 'Rua Sintética, 2' },
      });
      Object.assign(to, from, { site: site.body.id });
      to.technician = await createPerson(Role.TST, to.site);
      to.worker = await createPerson(Role.TRABALHADOR, to.site);
      await createDocuments(kit.actors.admin, to);
      await kit.resetSecurityCounters();
    });

    it('não muda de obra a APR que está em uma PT', async () => {
      const answer = await kit.actors.admin.patch<{ message: string }>(
        `/aprs/${from.apr}`,
        {
          expect: 409,
          kind: 'deny',
          body: {
            site_id: to.site,
            elaborador_id: to.technician,
            auditado_por_id: to.technician,
            participants: [to.worker],
          },
        },
      );

      expect(answer.body.message).toContain('já foi usada em uma PT');
    });

    // De trás para a frente: a PT troca de APR antes de a APR trocar de obra.
    it.each(
      Object.keys(recordOf)
        .filter((path) => !WITHOUT_EDIT.has(path))
        .reverse(),
    )('grava a troca em %s', async (path) => {
      await kit.resetSecurityCounters();
      const kindOf = new Map(
        Object.entries(from).map(([kind, id]) => [id, kind]),
      );
      const references = Object.entries(documentForms[path](from))
        .map(([field, value]) => [
          field,
          kindOf.get(String(Array.isArray(value) ? value[0] : value)),
          Array.isArray(value),
        ])
        .filter((entry): entry is [string, string, boolean] =>
          Boolean(
            entry[1] && from[entry[1] as string] !== to[entry[1] as string],
          ),
        );
      const edited = Object.fromEntries(
        references.map(([field, kind, list]) => [
          field,
          list ? [to[kind]] : to[kind],
        ]),
      );
      const body = EXTRA[path]?.(edited, to) ?? edited;
      const url = `${path}/${from[recordOf[path]]}`;

      const answered = await kit.actors.admin.patch<Body>(url, {
        expect: 200,
        body,
      });
      const saved = await kit.actors.admin.get<Body>(url, { expect: 200 });

      const expected = Object.fromEntries(
        references
          .filter(([field]) => field in body)
          .map(([field, kind]) => [field, to[kind]]),
      );
      const fields = Object.keys(expected);
      expect({
        resposta: readReferences(answered.body, fields),
        banco: readReferences(saved.body, fields),
      }).toEqual({ resposta: expected, banco: expected });
    });

    it.each(Object.entries(OPTIONAL))(
      'grava em %s a referência que estava vazia',
      async (path, fields) => {
        await kit.resetSecurityCounters();
        const form = documentForms[path](to);
        const filled = Object.fromEntries(
          fields.map((field) => [field, form[field]]),
        );
        const { body: created } = await kit.actors.admin.post<Body>(path, {
          expect: 201,
          kind: 'setup',
          body: Object.fromEntries(
            Object.entries(form).filter(([field]) => !fields.includes(field)),
          ),
        });
        const url = `${path}/${String(created.id)}`;

        const answered = await kit.actors.admin.patch<Body>(url, {
          expect: 200,
          body: filled,
        });
        const saved = await kit.actors.admin.get<Body>(url, { expect: 200 });

        expect({
          resposta: readReferences(answered.body, fields),
          banco: readReferences(saved.body, fields),
        }).toEqual({ resposta: filled, banco: filled });
      },
    );
  },
);

const readReferences = (document: Body, fields: string[]) =>
  Object.fromEntries(fields.map((field) => [field, idOf(document, field)]));

/** O id gravado: o da relação devolvida, quando há uma, ou o da coluna. */
function idOf(document: Body, field: string): unknown {
  const value = document[field.replace(/_id$/, '')];
  const related = Array.isArray(value) ? (value[0] as unknown) : value;
  if (related && typeof related === 'object') {
    return (related as { id?: string }).id;
  }
  return document[field];
}
