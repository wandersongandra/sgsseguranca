import type { Type } from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { discoverEndpoints } from '../operability/route-discovery';
import {
  createCatalogs,
  createDocuments,
  documentForms,
  type Records,
  recordOf,
} from './document-forms';
import { describeFlows, today, useFlowKit } from './flow-kit';

/** Os cadastros também têm edição; `recordOf` só traz os documentos. */
const EDITED: Record<string, string> = {
  ...recordOf,
  '/activities': 'activity',
  '/epis': 'epi',
  '/machines': 'machine',
  '/risks': 'risk',
  '/sites': 'site',
  '/tools': 'tool',
  '/users': 'worker',
};

type Body = Record<string, unknown>;

/** O que a edição destes documentos exige além do campo mudado. */
const WITH_THE_EDIT: Record<string, (form?: Body) => Body> = {
  // A auditoria é editada com o formulário inteiro.
  '/audits': (form) => form ?? {},
  '/dds': () => ({ confirm_signature_reset: true }),
};

/**
 * A assinatura trava o documento para as edições seguintes, e o SLA em branco
 * volta ao padrão da prioridade.
 */
const LEFT_OUT = /^(assinatura|sla_days$)/;

type Rules = Map<string, unknown[]>;

/** Os campos da classe de edição, com as regras de cada um. */
function fieldRules(type: Type<object>): Map<string, Rules> {
  const fields = new Map<string, Rules>();
  for (const rule of getMetadataStorage().getTargetValidationMetadatas(
    type,
    '',
    false,
    false,
  )) {
    const rules = fields.get(rule.propertyName) ?? new Map<string, unknown[]>();
    rules.set(rule.each ? 'each' : (rule.name ?? rule.type), rule.constraints);
    fields.set(rule.propertyName, rules);
  }
  return fields;
}

/** Um valor simples que o campo aceita; listas e referências ficam de fora. */
function exampleFor(rules: Rules): unknown {
  if (rules.has('each') || rules.has('isUuid') || rules.has('isArray')) return;
  const choices = (rules.get('isIn') ?? rules.get('isEnum'))?.[0];
  if (choices) return Object.values(choices)[0];
  if (rules.has('isDateString') || rules.has('isIso8601')) return '2027-01-10';
  if (rules.has('isInt') || rules.has('isNumber')) return 2;
  return rules.has('isString') ? 'Texto sintético' : undefined;
}

/**
 * O formulário manda "" no campo que ficou em branco. Uma data opcional vazia
 * impedia salvar a não conformidade, e um número vazio virava 0. Limpar um
 * campo obrigatório na edição dava erro interno ou gravava 01/01/1970.
 */
describeFlows('Fluxos — campo em branco', () => {
  const kit = useFlowKit('campo-em-branco');
  const records: Records = {};

  const edits = () =>
    new Map(
      discoverEndpoints(kit.testApp.app)
        .filter((route) => route.method === 'PATCH' && route.bodyType)
        .map((route) => [route.path, route.bodyType as Type<object>]),
    );

  beforeAll(async () => {
    records.site = kit.tenant().siteId;
    records.technician = kit.user(Role.TST).id;
    records.worker = kit.user(Role.TRABALHADOR).id;
    await createCatalogs(kit.actors.admin, records);
    await createDocuments(kit.actors.admin, records);
  });

  it('conhece a edição de todos os documentos e cadastros', () => {
    const known = edits();
    expect(
      Object.keys(EDITED).filter((path) => !known.has(`${path}/:id`)),
    ).toEqual([]);
  });

  it.each(Object.keys(EDITED))(
    '%s: limpar qualquer campo nunca dá erro interno, e o obrigatório é recusado',
    async (path) => {
      const type = edits().get(`${path}/:id`) as Type<object>;
      const wrong: string[] = [];
      for (const [field, rules] of fieldRules(type)) {
        const acceptsNull = rules.has('isOptional');
        for (const value of [null, '']) {
          const failedBefore = kit.queryErrors();
          const { status, body } = await kit.actors.admin.patch<{
            message?: string;
          }>(`${path}/${records[EDITED[path]]}`, {
            expect: [200, 400, 403, 404, 409, 422, 500],
            kind: 'deny',
            body: { [field]: value },
          });
          if (
            status >= 500 ||
            kit.queryErrors() > failedBefore ||
            (value === null && !acceptsNull && status < 400)
          ) {
            wrong.push(
              `${field}=${JSON.stringify(value)}: ${status} ${body.message}`,
            );
          }
        }
      }
      expect(wrong).toEqual([]);
    },
  );

  /**
   * Preenche e depois limpa cada campo opcional: se a edição foi aceita, o
   * valor antigo não pode continuar no documento.
   */
  it.each(Object.keys(EDITED))(
    '%s: o que se apaga fica apagado',
    async (path) => {
      const form = documentForms[path]?.(records);
      const id = form
        ? (
            await kit.actors.admin.post<{ id: string }>(path, {
              expect: 201,
              kind: 'issue',
              document: `Documento sintético ${path}`,
              body: form,
            })
          ).body.id
        : records[EDITED[path]];
      const url = `${path}/${id}`;
      const edit = async (field: string, value: unknown) =>
        (
          await kit.actors.admin.patch(url, {
            expect: [200, 400, 403, 404, 409, 422],
            kind: 'transition',
            body: { ...WITH_THE_EDIT[path]?.(form), [field]: value },
          })
        ).status === 200;
      const read = async (field: string) =>
        (
          await kit.actors.admin.get<Record<string, unknown>>(url, {
            expect: 200,
          })
        ).body[field] ?? null;

      const kept: string[] = [];
      for (const [field, rules] of fieldRules(
        edits().get(`${path}/:id`) as Type<object>,
      )) {
        const value = exampleFor(rules);
        if (value === undefined || LEFT_OUT.test(field)) continue;
        if (!rules.has('isOptional')) continue;
        if (!(await edit(field, value)) || (await read(field)) === null)
          continue;
        if (!(await edit(field, ''))) continue;
        const left = await read(field);
        if (left !== null && left !== '') {
          kept.push(`${field}: ${JSON.stringify(left)}`);
        }
      }
      expect(kept).toEqual([]);
    },
  );

  it('a não conformidade é salva com as datas de ação em branco', async () => {
    const dates = {
      acao_imediata_data: '',
      acao_definitiva_prazo: '',
      acao_definitiva_data_prevista: '',
      verificacao_data: '',
    };
    const created = await kit.actors.tst.post<Record<string, unknown>>(
      '/nonconformities',
      {
        expect: 201,
        kind: 'issue',
        document: 'NC sem datas de ação',
        body: { ...documentForms['/nonconformities'](records), ...dates },
      },
    );
    const path = `/nonconformities/${String(created.body.id)}`;
    const readDeadline = async () =>
      (
        await kit.actors.tst.get<{ acao_definitiva_prazo?: string | null }>(
          path,
          { expect: 200 },
        )
      ).body.acao_definitiva_prazo?.slice(0, 10) ?? '';
    expect(await readDeadline()).toBe('');

    for (const value of [today(), '']) {
      await kit.actors.tst.patch(path, {
        expect: 200,
        kind: 'transition',
        body: { acao_definitiva_prazo: value },
      });
      expect(await readDeadline()).toBe(value);
    }
  });

  it('a temperatura que ninguém informou no RDO não vira 0 °C', async () => {
    const created = await kit.actors.admin.post<Record<string, unknown>>(
      '/rdos',
      {
        expect: 201,
        kind: 'issue',
        document: 'RDO sem temperatura',
        body: {
          ...documentForms['/rdos'](records),
          data: '2027-01-05',
          temperatura_min: '',
          temperatura_max: '31',
        },
      },
    );
    expect(created.body.temperatura_min ?? null).toBeNull();
    expect(Number(created.body.temperatura_max)).toBe(31);
  });

  it('diz em português qual campo falta', async () => {
    const refused = await kit.actors.admin.patch<{ message: string }>(
      `/checklists/${records.checklist}`,
      { expect: 400, kind: 'deny', body: { data: null } },
    );
    expect(refused.body.message).toBe(
      'Dados inválidos — Data: não pode ficar em branco',
    );
  });
});
