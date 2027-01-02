import { DataSource, In } from 'typeorm';
import { GDPRDeletionService } from '../../src/modules/admin/services/gdpr-deletion.service';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { generateTotpCode } from '../../src/modules/auth/utils/totp.util';
import { ERASED_PERSON_NAME } from '../../src/modules/users/document-people';
import { User } from '../../src/modules/users/entities/user.entity';
import { UsersService } from '../../src/modules/users/users.service';
import { DocumentRetainedName } from '../../src/shared/entities/document-retained-name.entity';
import { readExcelBuffer } from '../../src/shared/utils/excel.util';
import { ProvisioningDataSourceService } from '../../src/shared/database/provisioning-datasource.service';
import {
  PT_CHECKLIST_CATALOG,
  PT_CHECKLIST_FIELDS,
  type PtChecklistFieldName,
  type PtChecklistItemLike,
} from '../../src/modules/pts/pt-checklist-rules';
import {
  dateIn,
  describeFlows,
  isoIn,
  lastRenderedPdfHtml,
  SIGNATURE_DATA_URL,
  syntheticCpf,
  today,
  useFlowKit,
} from './flow-kit';

type IdBody = { id: string };
type Person = { id: string; nome: string };
type DocumentBody = Record<string, unknown>;
type SignatureBody = {
  user_id: string;
  user: Person | null;
  signature_data: string | null;
};

/**
 * Quem participou, assinou ou respondeu por um documento continua nele depois
 * de sair do cadastro. Quem saiu sem assinar não trava o documento.
 *
 * Quem pede exclusão pela LGPD só continua com nome nos documentos que a norma
 * manda arquivar (treinamento, APR, PT e ARR), até o fim do prazo de guarda.
 */
describeFlows('Fluxos — documentos de quem saiu da empresa', () => {
  const kit = useFlowKit('people-who-left');
  const ids: Record<string, string> = {};
  let worker: Person;
  let author: Person;
  let absent: Person;

  const siteId = () => kit.tenant().siteId;
  const inTenant = <T>(callback: () => Promise<T>) =>
    kit.runInTenant(kit.tenant().companyId, callback, undefined, {
      siteScope: 'all',
    });
  const users = () => kit.getService(DataSource).getRepository(User);
  const create = async (path: string, body: DocumentBody) => {
    const created = await kit.actors.admin.post<IdBody>(path, {
      expect: 201,
      kind: 'issue',
      document: `Documento de quem saiu (${path})`,
      body,
    });
    return created.body.id;
  };
  const read = async (path: string) =>
    (await kit.actors.admin.get<DocumentBody>(path, { expect: 200 })).body;
  const names = (people: unknown) =>
    (people as Person[]).map((person) => person.nome).sort();
  const signatureOfWorker = async (type: string, id: string) => {
    const signatures = await kit.actors.admin.get<SignatureBody[]>(
      '/signatures',
      { expect: 200, query: { document_id: id, document_type: type } },
    );
    const signature = signatures.body.find(
      (item) => item.user_id === worker.id,
    );
    if (!signature) {
      throw new Error(`Assinatura do trabalhador ausente em ${type}`);
    }
    return signature;
  };
  const riskItem = {
    atividade: 'Corte de chapa com esmerilhadeira',
    agente_ambiental: 'Ruído e partículas',
    condicao_perigosa: 'Disco sem proteção',
    fonte_circunstancia: 'Bancada de corte',
    lesao: 'Corte e lesão ocular',
    probabilidade: 2,
    severidade: 3,
    medidas_prevencao: 'Proteção do disco, óculos e protetor auricular',
    responsavel: 'Técnico SST',
  };
  const validChecklists = Object.fromEntries(
    PT_CHECKLIST_FIELDS.map((field: PtChecklistFieldName) => [
      field,
      PT_CHECKLIST_CATALOG[field].map((def): PtChecklistItemLike => ({
        id: def.id,
        pergunta: def.pergunta,
        ...(def.section ? { section: def.section } : {}),
        ...(def.secao ? { secao: def.secao } : {}),
        resposta:
          field === 'recomendacoes_gerais_checklist'
            ? 'Ciente'
            : def.kind === 'hazard' || def.requiresCategoryOnYes
              ? 'Não'
              : def.dependsOn
                ? 'Não aplicável'
                : 'Sim',
      })),
    ]),
  );

  const permit = (numero: string, executantes: string[]) => ({
    numero,
    titulo: `PT sintética ${numero}`,
    descricao: 'Manutenção em altura com dados sintéticos',
    data_hora_inicio: isoIn(0),
    data_hora_fim: isoIn(1),
    site_id: siteId(),
    responsavel_id: author.id,
    executantes,
    trabalho_altura: true,
    probability: 2,
    severity: 2,
    exposure: 1,
    residual_risk: 'LOW',
    ...validChecklists,
  });
  const signPermit = (id: string, userId: string) =>
    kit.actors.tst.put(`/pts/${id}/signatures`, {
      expect: [200, 201],
      kind: 'transition',
      body: {
        signatures: [
          {
            user_id: userId,
            signature_data: SIGNATURE_DATA_URL,
            type: 'drawn',
          },
        ],
      },
    });

  it('prepara os documentos com as pessoas ainda na empresa', async () => {
    const load = (id: string) =>
      inTenant(() => users().findOneByOrFail({ id }));
    worker = await load(kit.user(Role.TRABALHADOR).id);
    author = await load(kit.user(Role.TST).id);
    const created = await kit.actors.admin.post<Person>('/users', {
      expect: 201,
      kind: 'setup',
      body: {
        nome: 'Ausente Sintético',
        cpf: syntheticCpf(20261222),
        identity_type: 'employee_signer',
        profile_id: (await load(worker.id)).profile_id,
        site_id: siteId(),
      },
    });
    absent = created.body;

    ids.training = await create('/trainings', {
      nome: 'NR-35 Trabalho em Altura',
      nr_codigo: 'NR-35',
      carga_horaria: 8,
      data_conclusao: dateIn(-400),
      data_vencimento: dateIn(-5),
      user_id: worker.id,
      obrigatorio_para_funcao: true,
      bloqueia_operacao_quando_vencido: true,
    });
    ids.apr = await create('/aprs', {
      numero: 'APR-LEFT-001',
      titulo: 'APR com quem saiu',
      data_inicio: today(),
      data_fim: dateIn(2),
      site_id: siteId(),
      elaborador_id: author.id,
      participants: [author.id, worker.id, absent.id],
      risk_items: [riskItem],
    });
    ids.openApr = await create('/aprs', {
      numero: 'APR-LEFT-002',
      titulo: 'APR em aberto',
      data_inicio: today(),
      data_fim: dateIn(2),
      site_id: siteId(),
      elaborador_id: author.id,
      participants: [worker.id],
      risk_items: [riskItem],
    });
    ids.pt = await create(
      '/pts',
      permit('PT-LEFT-001', [worker.id, absent.id]),
    );
    ids.openPt = await create('/pts', permit('PT-LEFT-002', [author.id]));
    ids.dds = await create('/dds', {
      tema: 'Uso correto do cinto paraquedista',
      conteudo: 'Inspeção visual, ancoragem e fator de queda',
      data: today(),
      site_id: siteId(),
      facilitador_id: author.id,
      participants: [worker.id, absent.id],
    });
    ids.openDds = await create('/dds', {
      tema: 'DDS em aberto',
      conteudo: 'Ordem e limpeza da frente de trabalho',
      data: today(),
      site_id: siteId(),
      facilitador_id: author.id,
    });
    ids.did = await create('/dids', {
      titulo: 'DID sintético de montagem',
      data: today(),
      atividade_principal: 'Montagem de estrutura metálica',
      atividades_planejadas: 'Içamento e fixação das vigas do mezanino',
      riscos_operacionais: 'Queda de material e trabalho em altura',
      controles_planejados: 'Isolamento da área e uso de cinto paraquedista',
      site_id: siteId(),
      responsavel_id: author.id,
      participants: [worker.id],
    });
    ids.arr = await create('/arrs', {
      titulo: 'ARR sintética de esmerilhamento',
      data: today(),
      atividade_principal: 'Esmerilhamento de chapas',
      condicao_observada: 'Projeção de partículas na bancada',
      risco_identificado: 'Lesão ocular por partículas',
      nivel_risco: 'medio',
      probabilidade: 'media',
      severidade: 'moderada',
      controles_imediatos: 'Anteparo e óculos de proteção',
      site_id: siteId(),
      responsavel_id: author.id,
      participants: [worker.id],
    });

    for (const actor of [kit.actors.tst, kit.actors.worker]) {
      await actor.post('/signatures', {
        expect: 201,
        kind: 'transition',
        document: 'Assinatura (APR)',
        body: {
          document_id: ids.apr,
          document_type: 'APR',
          signature_data: SIGNATURE_DATA_URL,
          type: 'drawn',
        },
      });
    }
    await kit.actors.worker.post('/signatures', {
      expect: 201,
      kind: 'transition',
      document: 'Assinatura (DDS)',
      body: {
        document_id: ids.dds,
        document_type: 'DDS',
        signature_data: SIGNATURE_DATA_URL,
        type: 'drawn',
      },
    });
    await signPermit(ids.pt, worker.id);
  });

  it('tira do cadastro quem assinou, quem não assinou e o autor', async () => {
    const summary = await read('/trainings/expiry/summary');
    expect(summary).toMatchObject({ total: 1, expired: 1 });

    await inTenant(() => users().softDelete([worker.id, absent.id, author.id]));
    await kit.actors.admin.get(`/users/${worker.id}`, { expect: 404 });
  });

  it('mantém o nome de quem participou, assinou ou respondeu', async () => {
    const apr = await read(`/aprs/${ids.apr}`);
    expect(names(apr.participants)).toEqual([author.nome, worker.nome].sort());
    expect(apr.elaborador).toMatchObject({ nome: author.nome });

    const pt = await read(`/pts/${ids.pt}`);
    expect(names(pt.executantes)).toEqual([worker.nome]);
    expect(pt.responsavel).toMatchObject({ nome: author.nome });

    const dds = await read(`/dds/${ids.dds}`);
    expect(names(dds.participants)).toEqual([worker.nome]);
    expect(dds.facilitador).toMatchObject({ nome: author.nome });

    for (const path of [`/dids/${ids.did}`, `/arrs/${ids.arr}`]) {
      const document = await read(path);
      expect(names(document.participants)).toEqual([worker.nome]);
      expect(document.responsavel).toMatchObject({ nome: author.nome });
    }

    const training = await read(`/trainings/${ids.training}`);
    expect(training.user).toMatchObject({ nome: worker.nome });

    for (const [type, id] of [
      ['APR', ids.apr],
      ['PT', ids.pt],
      ['DDS', ids.dds],
    ]) {
      await expect(signatureOfWorker(type, id)).resolves.toMatchObject({
        user: { nome: worker.nome },
      });
    }
  });

  it('não conta quem saiu nos treinamentos vencidos', async () => {
    await expect(read('/trainings/expiry/summary')).resolves.toMatchObject({
      total: 0,
      expired: 0,
    });
    const blocked = await kit.actors.admin.get<unknown[]>(
      '/trainings/compliance/blocking-users',
      { expect: 200 },
    );
    expect(blocked.body).toEqual([]);
  });

  it('edita o documento aberto sem perder quem já estava nele', async () => {
    const edits: Array<[string, DocumentBody]> = [
      [`/aprs/${ids.openApr}`, { titulo: 'APR revisada' }],
      [
        `/dds/${ids.openDds}`,
        { tema: 'DDS revisado', confirm_signature_reset: true },
      ],
      [`/pts/${ids.openPt}`, { titulo: 'PT revisada' }],
      [`/dids/${ids.did}`, { titulo: 'DID revisado' }],
      [`/arrs/${ids.arr}`, { titulo: 'ARR revisada' }],
      [`/trainings/${ids.training}`, { carga_horaria: 16 }],
    ];
    for (const [path, body] of edits) {
      await kit.actors.admin.patch(path, {
        expect: 200,
        kind: 'transition',
        body,
      });
    }
    for (const path of [`/dids/${ids.did}`, `/arrs/${ids.arr}`]) {
      const document = await read(path);
      expect(names(document.participants)).toEqual([worker.nome]);
      expect(document.responsavel).toMatchObject({ nome: author.nome });
    }
    await expect(read(`/aprs/${ids.openApr}`)).resolves.toMatchObject({
      titulo: 'APR revisada',
      elaborador: { nome: author.nome },
    });
    await expect(read(`/dds/${ids.openDds}`)).resolves.toMatchObject({
      tema: 'DDS revisado',
      facilitador: { nome: author.nome },
    });
    await expect(read(`/pts/${ids.openPt}`)).resolves.toMatchObject({
      titulo: 'PT revisada',
      responsavel: { nome: author.nome },
    });
    await expect(read(`/trainings/${ids.training}`)).resolves.toMatchObject({
      carga_horaria: 16,
      user: { nome: worker.nome },
    });

    // Quem entra agora precisa estar no cadastro.
    await kit.actors.admin.patch(`/dids/${ids.did}`, {
      expect: 400,
      kind: 'deny',
      body: { participants: [worker.id, absent.id] },
    });
  });

  it('aprova e emite o PDF com o nome de quem assinou e já saiu', async () => {
    await kit.actors.admin.patch(`/aprs/${ids.apr}/approve`, {
      expect: [200, 201],
      kind: 'transition',
      body: { reason: 'Riscos e controles conferidos em campo' },
    });
    await kit.actors.admin.post(`/aprs/${ids.apr}/generate-final-pdf`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'APR (PDF de quem saiu)',
      body: {},
    });
    const aprHtml = lastRenderedPdfHtml();
    expect(aprHtml).toContain(worker.nome);
    expect(aprHtml).toContain(author.nome);
    expect(aprHtml).not.toContain(absent.nome);

    for (const status of ['analisada', 'tratada']) {
      await kit.actors.admin.patch(`/arrs/${ids.arr}/status`, {
        expect: 200,
        kind: 'transition',
        body: { status },
      });
    }
    await kit.actors.admin.post(`/arrs/${ids.arr}/generate-final-pdf`, {
      expect: [200, 201],
      kind: 'issue',
      document: 'ARR (PDF de quem saiu)',
      body: {},
    });
    expect(lastRenderedPdfHtml()).toContain(worker.nome);

    // O executante que saiu sem assinar não trava a aprovação da PT.
    await kit.actors.admin.post(`/pts/${ids.pt}/approve`, {
      expect: [200, 201],
      kind: 'transition',
      body: {},
    });
  });

  describe('exclusão pela LGPD de quem já saiu', () => {
    const readNames = async () => {
      const [training, apr, pt, arr, dds, did] = await Promise.all([
        read(`/trainings/${ids.training}`),
        read(`/aprs/${ids.apr}`),
        read(`/pts/${ids.pt}`),
        read(`/arrs/${ids.arr}`),
        read(`/dds/${ids.dds}`),
        read(`/dids/${ids.did}`),
      ]);
      return {
        training: (training.user as Person).nome,
        apr: names(apr.participants),
        pt: names(pt.executantes),
        arr: names(arr.participants),
        dds: names(dds.participants),
        did: names(did.participants),
      };
    };

    it('mantém o nome só nos documentos que a norma manda arquivar', async () => {
      await inTenant(() => kit.getService(UsersService).gdprErasure(worker.id));

      await expect(readNames()).resolves.toEqual({
        training: worker.nome,
        apr: [author.nome, worker.nome].sort(),
        pt: [worker.nome],
        arr: [worker.nome],
        dds: [ERASED_PERSON_NAME],
        did: [ERASED_PERSON_NAME],
      });
      for (const [path, person] of [
        ['/trainings', 'user'],
        ['/aprs', 'elaborador'],
        ['/arrs', 'responsavel'],
      ]) {
        const page = await kit.actors.admin.get<{ data: DocumentBody[] }>(
          path,
          { expect: 200, query: { page: 1, limit: 20 } },
        );
        expect(JSON.stringify(page.body.data)).not.toContain(
          ERASED_PERSON_NAME,
        );
        expect(page.body.data[0][person]).toBeTruthy();
      }

      const sheet = await kit.actors.admin.get('/trainings/export/excel', {
        expect: 200,
        binary: true,
      });
      const [{ rows }] = await readExcelBuffer(sheet.body as unknown as Buffer);
      expect(rows.flat()).toContain(worker.nome);
      expect(rows.flat()).not.toContain(ERASED_PERSON_NAME);
    });

    it('mostra a assinatura só onde o nome continua', async () => {
      for (const [type, id] of [
        ['APR', ids.apr],
        ['PT', ids.pt],
      ]) {
        await expect(signatureOfWorker(type, id)).resolves.toMatchObject({
          user: { nome: worker.nome },
          signature_data: SIGNATURE_DATA_URL,
        });
      }
      await expect(signatureOfWorker('DDS', ids.dds)).resolves.toMatchObject({
        user: { nome: ERASED_PERSON_NAME },
        signature_data: null,
      });
    });

    it('não guarda o nome de quem saiu da APR e da PT sem assinar', async () => {
      await inTenant(() => kit.getService(UsersService).gdprErasure(absent.id));

      const kept = await inTenant(() =>
        kit
          .getService(DataSource)
          .getRepository(DocumentRetainedName)
          .find({ order: { module: 'ASC' } }),
      );
      expect(kept.map((row) => [row.module, row.user_id, row.nome])).toEqual(
        ['apr', 'arr', 'pt', 'training'].map((module) => [
          module,
          worker.id,
          worker.nome,
        ]),
      );
    });

    it('não mostra o nome guardado para outra empresa', async () => {
      const tenantB = await kit.runInTenant(
        kit.tenant('tenantB').companyId,
        () =>
          kit.getService(DataSource).getRepository(DocumentRetainedName).find(),
        undefined,
        { siteScope: 'all' },
      );
      expect(tenantB).toEqual([]);
    });

    it('apaga o nome no fim do prazo de cada documento', async () => {
      const cleanUp = async () => {
        const run = await kit
          .getService(GDPRDeletionService)
          .deleteExpiredData();
        return run.tables_cleaned.find(
          (item) => item.table === 'document_retained_names',
        )?.rows_deleted;
      };
      const ageDocuments = (years: number) =>
        kit
          .getService(ProvisioningDataSourceService)
          .requiredTransaction('flow_age_retained_names', (manager) => {
            const date = new Date();
            date.setFullYear(date.getFullYear() - years);
            date.setDate(date.getDate() - 1);
            return manager.query(
              'UPDATE document_retained_names SET document_date = $1',
              [date.toISOString().slice(0, 10)],
            );
          });

      await expect(cleanUp()).resolves.toBe(0);

      await ageDocuments(5);
      await expect(cleanUp()).resolves.toBe(3);
      await expect(readNames()).resolves.toMatchObject({
        training: worker.nome,
        apr: [ERASED_PERSON_NAME, author.nome].sort(),
        pt: [ERASED_PERSON_NAME],
        arr: [ERASED_PERSON_NAME],
      });
      await expect(signatureOfWorker('PT', ids.pt)).resolves.toMatchObject({
        user: { nome: ERASED_PERSON_NAME },
        signature_data: null,
      });

      await ageDocuments(20);
      await expect(cleanUp()).resolves.toBe(1);
      await expect(readNames()).resolves.toMatchObject({
        training: ERASED_PERSON_NAME,
      });
    });

    it('mantém também o nome do responsável técnico do treinamento após exclusão pela LGPD', async () => {
      const adminUser = await inTenant(() =>
        users().findOneByOrFail({ id: kit.user(Role.ADMIN_EMPRESA).id }),
      );
      const tstUser = await inTenant(() =>
        users().findOneOrFail({
          where: { id: author.id },
          withDeleted: true,
        }),
      );
      const createdTechLead = await kit.actors.admin.post<Person>('/users', {
        expect: 201,
        kind: 'setup',
        body: {
          nome: 'Responsável Técnico Sintético',
          cpf: syntheticCpf(20261223),
          identity_type: 'employee_signer',
          profile_id: tstUser.profile_id,
          site_id: siteId(),
        },
      });
      const techLead = createdTechLead.body;
      const trainingWithRtId = await create('/trainings', {
        nome: 'NR-10 Segurança em Eletricidade',
        nr_codigo: 'NR-10',
        carga_horaria: 40,
        data_conclusao: today(),
        data_vencimento: dateIn(730),
        user_id: adminUser.id,
        responsavel_tecnico_id: techLead.id,
      });

      await inTenant(() => users().softDelete(techLead.id));
      await inTenant(() =>
        kit.getService(UsersService).gdprErasure(techLead.id),
      );

      await expect(
        read(`/trainings/${trainingWithRtId}`),
      ).resolves.toMatchObject({
        responsavel_tecnico: { nome: techLead.nome },
      });
    });
  });

  describe('retenção NR-7 em exames médicos na exclusão pela LGPD', () => {
    type ExamResponse = {
      id: string;
      exposicao_anexo_v?: string;
      user?: { id: string; nome: string } | null;
    };

    const setUserDeletedAt = (userId: string, deletedAtIso: string) =>
      kit
        .getService(ProvisioningDataSourceService)
        .requiredTransaction('flow_set_user_deleted_at', (manager) =>
          manager.query('UPDATE users SET deleted_at = $1 WHERE id = $2', [
            deletedAtIso,
            userId,
          ]),
        );

    const ageMedicalRetainedNames = (userIds: string[], years: number) =>
      kit
        .getService(ProvisioningDataSourceService)
        .requiredTransaction('flow_age_medical_retained_names', (manager) => {
          const date = new Date();
          date.setFullYear(date.getFullYear() - years);
          date.setDate(date.getDate() - 1);
          return manager.query(
            'UPDATE document_retained_names SET document_date = $1 WHERE user_id = ANY($2::uuid[])',
            [date.toISOString().slice(0, 10), userIds],
          );
        });

    const createWorkerUser = async (nome: string, cpfSeed: number) => {
      const tst = await inTenant(() =>
        users().findOneOrFail({
          where: { id: author.id },
          withDeleted: true,
        }),
      );
      const res = await kit.actors.admin.post<Person>('/users', {
        expect: 201,
        kind: 'setup',
        body: {
          nome,
          cpf: syntheticCpf(cpfSeed),
          identity_type: 'employee_signer',
          profile_id: tst.profile_id,
          site_id: siteId(),
        },
      });
      return res.body;
    };

    it('mantém nomes em exames por 20, 30 e 40 anos a partir da saída, segue a maior exposição e limpa no prazo certo sem gravar rótulo LGPD', async () => {
      await kit.resetSecurityCounters();
      const normalWorker = await createWorkerUser(
        'Trabalhador Normal NR7',
        20261231,
      );
      const radiationWorker = await createWorkerUser(
        'Trabalhador Radiação NR7',
        20261232,
      );
      const carcinogenWorker = await createWorkerUser(
        'Trabalhador Cancerígeno NR7',
        20261233,
      );

      const normalExamId = await create('/medical-exams', {
        tipo_exame: 'periodico',
        resultado: 'apto',
        data_realizacao: dateIn(-30),
        data_vencimento: dateIn(335),
        user_id: normalWorker.id,
      });

      const radiationNormalExamId = await create('/medical-exams', {
        tipo_exame: 'admissional',
        resultado: 'apto',
        data_realizacao: dateIn(-60),
        data_vencimento: dateIn(305),
        user_id: radiationWorker.id,
        exposicao_anexo_v: 'nenhuma',
      });
      const radiationExposureExamId = await create('/medical-exams', {
        tipo_exame: 'periodico',
        resultado: 'apto',
        data_realizacao: dateIn(-10),
        data_vencimento: dateIn(355),
        user_id: radiationWorker.id,
        exposicao_anexo_v: 'radiacao_ionizante',
      });

      const carcinogenNormalExamId = await create('/medical-exams', {
        tipo_exame: 'admissional',
        resultado: 'apto',
        data_realizacao: dateIn(-90),
        data_vencimento: dateIn(275),
        user_id: carcinogenWorker.id,
      });
      const carcinogenRadiationExamId = await create('/medical-exams', {
        tipo_exame: 'periodico',
        resultado: 'apto',
        data_realizacao: dateIn(-45),
        data_vencimento: dateIn(320),
        user_id: carcinogenWorker.id,
        exposicao_anexo_v: 'radiacao_ionizante',
      });
      const carcinogenExposureExamId = await create('/medical-exams', {
        tipo_exame: 'retorno',
        resultado: 'apto',
        data_realizacao: dateIn(-5),
        data_vencimento: dateIn(360),
        user_id: carcinogenWorker.id,
        exposicao_anexo_v: 'substancia_quimica_cancerigena',
      });

      // Normal e radiação saíram antes da exclusão (document_date = deleted_at);
      // cancerígeno ainda estava ativo no pedido LGPD (document_date = hoje).
      await inTenant(() => users().softDelete(normalWorker.id));
      await setUserDeletedAt(normalWorker.id, '2026-01-15T12:00:00.000Z');
      await inTenant(() => users().softDelete(radiationWorker.id));
      await setUserDeletedAt(radiationWorker.id, '2026-02-20T12:00:00.000Z');

      await inTenant(() =>
        kit.getService(UsersService).gdprErasure(normalWorker.id),
      );
      await inTenant(() =>
        kit.getService(UsersService).gdprErasure(radiationWorker.id),
      );
      await inTenant(() =>
        kit.getService(UsersService).gdprErasure(carcinogenWorker.id),
      );

      const expectedToday = new Date().toISOString().slice(0, 10);
      const medicalIds = [
        normalWorker.id,
        radiationWorker.id,
        carcinogenWorker.id,
      ];
      const retainedRows = await inTenant(() =>
        kit
          .getService(DataSource)
          .getRepository(DocumentRetainedName)
          .find({
            where: { user_id: In(medicalIds) },
            order: { document_id: 'ASC' },
          }),
      );
      expect(retainedRows).toHaveLength(6);
      expect(
        retainedRows
          .filter((row) => row.user_id === normalWorker.id)
          .map((row) => [row.module, row.document_date, row.nome]),
      ).toEqual([['medical_exam', '2026-01-15', normalWorker.nome]]);
      expect(
        retainedRows
          .filter((row) => row.user_id === radiationWorker.id)
          .map((row) => [row.module, row.document_date, row.nome]),
      ).toEqual([
        ['medical_exam_radiation', '2026-02-20', radiationWorker.nome],
        ['medical_exam_radiation', '2026-02-20', radiationWorker.nome],
      ]);
      expect(
        retainedRows
          .filter((row) => row.user_id === carcinogenWorker.id)
          .map((row) => [row.module, row.document_date, row.nome]),
      ).toEqual([
        ['medical_exam_carcinogen', expectedToday, carcinogenWorker.nome],
        ['medical_exam_carcinogen', expectedToday, carcinogenWorker.nome],
        ['medical_exam_carcinogen', expectedToday, carcinogenWorker.nome],
      ]);

      // Leituras do exame (detalhe, listagem e export) restauram todos os nomes.
      await expect(
        read(`/medical-exams/${normalExamId}`),
      ).resolves.toMatchObject({
        exposicao_anexo_v: 'nenhuma',
        user: { nome: normalWorker.nome },
      });
      await expect(
        read(`/medical-exams/${radiationNormalExamId}`),
      ).resolves.toMatchObject({
        user: { nome: radiationWorker.nome },
      });
      await expect(
        read(`/medical-exams/${carcinogenExposureExamId}`),
      ).resolves.toMatchObject({
        exposicao_anexo_v: 'substancia_quimica_cancerigena',
        user: { nome: carcinogenWorker.nome },
      });

      const exported = await kit.actors.admin.get<ExamResponse[]>(
        '/medical-exams/export/all',
        { expect: 200 },
      );
      const exportById = new Map(exported.body.map((e) => [e.id, e]));
      expect(exportById.get(normalExamId)?.user?.nome).toBe(normalWorker.nome);
      expect(exportById.get(radiationExposureExamId)?.user?.nome).toBe(
        radiationWorker.nome,
      );
      expect(exportById.get(carcinogenRadiationExamId)?.user?.nome).toBe(
        carcinogenWorker.nome,
      );

      // Após 20 anos: apenas normal expira; radiação e cancerígeno permanecem.
      await kit.resetSecurityCounters();
      await ageMedicalRetainedNames(medicalIds, 20);
      await kit.getService(GDPRDeletionService).deleteExpiredData();

      await expect(
        read(`/medical-exams/${normalExamId}`),
      ).resolves.toMatchObject({
        user: { nome: ERASED_PERSON_NAME },
      });
      await expect(
        read(`/medical-exams/${radiationNormalExamId}`),
      ).resolves.toMatchObject({
        user: { nome: radiationWorker.nome },
      });
      await expect(
        read(`/medical-exams/${carcinogenNormalExamId}`),
      ).resolves.toMatchObject({
        user: { nome: carcinogenWorker.nome },
      });

      // Repetir a exclusão depois que o nome foi removido nunca grava rótulo LGPD.
      await inTenant(() =>
        kit.getService(UsersService).gdprErasure(normalWorker.id),
      );
      const afterRepeat = await inTenant(() =>
        kit
          .getService(DataSource)
          .getRepository(DocumentRetainedName)
          .find({ where: { user_id: normalWorker.id } }),
      );
      expect(afterRepeat).toEqual([]);

      // Após 30 anos: exames de radiação expiram; os 3 de cancerígeno permanecem.
      await ageMedicalRetainedNames(medicalIds, 30);
      await kit.getService(GDPRDeletionService).deleteExpiredData();

      await expect(
        read(`/medical-exams/${radiationNormalExamId}`),
      ).resolves.toMatchObject({
        user: { nome: ERASED_PERSON_NAME },
      });
      await expect(
        read(`/medical-exams/${radiationExposureExamId}`),
      ).resolves.toMatchObject({
        user: { nome: ERASED_PERSON_NAME },
      });
      await expect(
        read(`/medical-exams/${carcinogenExposureExamId}`),
      ).resolves.toMatchObject({
        user: { nome: carcinogenWorker.nome },
      });

      // Após 40 anos: todos os 3 exames de quem teve exposição cancerígena expiram.
      await ageMedicalRetainedNames(medicalIds, 40);
      await kit.getService(GDPRDeletionService).deleteExpiredData();

      for (const id of [
        carcinogenNormalExamId,
        carcinogenRadiationExamId,
        carcinogenExposureExamId,
      ]) {
        await expect(read(`/medical-exams/${id}`)).resolves.toMatchObject({
          user: { nome: ERASED_PERSON_NAME },
        });
      }
    });

    it('recomputa as linhas retidas de exames médicos ao corrigir a exposição após a exclusão pela LGPD', async () => {
      await kit.resetSecurityCounters();
      const worker = await createWorkerUser(
        'Trabalhador Reclassificado NR7',
        20261234,
      );

      const examOneId = await create('/medical-exams', {
        tipo_exame: 'admissional',
        resultado: 'apto',
        data_realizacao: dateIn(-20),
        data_vencimento: dateIn(345),
        user_id: worker.id,
        exposicao_anexo_v: 'nenhuma',
      });
      const examTwoId = await create('/medical-exams', {
        tipo_exame: 'periodico',
        resultado: 'apto',
        data_realizacao: dateIn(-10),
        data_vencimento: dateIn(355),
        user_id: worker.id,
        exposicao_anexo_v: 'nenhuma',
      });

      await inTenant(() => kit.getService(UsersService).gdprErasure(worker.id));

      const readModules = async () => {
        const rows = await inTenant(() =>
          kit
            .getService(DataSource)
            .getRepository(DocumentRetainedName)
            .find({
              where: {
                user_id: worker.id,
                document_id: In([examOneId, examTwoId]),
              },
            }),
        );
        return rows.map((r) => r.module);
      };

      expect(await readModules()).toEqual(['medical_exam', 'medical_exam']);

      await kit.actors.admin.patch(`/medical-exams/${examOneId}`, {
        expect: 200,
        kind: 'transition',
        body: { exposicao_anexo_v: 'substancia_quimica_cancerigena' },
      });

      expect(await readModules()).toEqual([
        'medical_exam_carcinogen',
        'medical_exam_carcinogen',
      ]);

      await kit.actors.admin.patch(`/medical-exams/${examOneId}`, {
        expect: 200,
        kind: 'transition',
        body: { exposicao_anexo_v: 'nenhuma' },
      });

      expect(await readModules()).toEqual(['medical_exam', 'medical_exam']);
    });
  });

  describe('pessoas removidas ainda não anonimizadas (/users/removed)', () => {
    type RemovedRow = {
      id: string;
      nome: string;
      funcao: string | null;
      site?: { id: string; nome: string } | null;
      deleted_at: string;
      cpf?: unknown;
      email?: unknown;
    };

    type RemovedPage = {
      data: RemovedRow[];
      total: number;
    };

    it('lista removidos sem ativos ou anonimizados, sem CPF/e-mail, isolada por tenant e anonimiza só com step-up', async () => {
      await kit.resetSecurityCounters();
      const tstProfile = await inTenant(() =>
        users().findOneOrFail({
          where: { id: author.id },
          withDeleted: true,
        }),
      );
      const createTestUser = async (input: {
        nome: string;
        cpfSeed: number;
        email?: string;
        funcao: string;
      }) => {
        const res = await kit.actors.admin.post<Person>('/users', {
          expect: 201,
          kind: 'setup',
          body: {
            nome: input.nome,
            cpf: syntheticCpf(input.cpfSeed),
            ...(input.email ? { email: input.email } : {}),
            funcao: input.funcao,
            identity_type: 'employee_signer',
            profile_id: tstProfile.profile_id,
            site_id: siteId(),
          },
        });
        return res.body;
      };

      const activePerson = await createTestUser({
        nome: 'Pessoa Ativa Lista',
        cpfSeed: 20261241,
        funcao: 'Supervisor',
      });
      const leftPerson = await createTestUser({
        nome: 'Pessoa Removida Pendente',
        cpfSeed: 20261242,
        funcao: 'Soldador',
      });
      const erasedPerson = await createTestUser({
        nome: 'Pessoa Já Anonimizada',
        cpfSeed: 20261243,
        funcao: 'Ajudante',
      });

      await inTenant(() => users().softDelete(leftPerson.id));
      await inTenant(() => users().softDelete(erasedPerson.id));
      await inTenant(() =>
        kit.getService(UsersService).gdprErasure(erasedPerson.id),
      );

      // Usuário sem permissão can_manage_users não acessa a listagem.
      await kit.actors.worker.get('/users/removed', {
        expect: 403,
        kind: 'deny',
      });

      const listResponse = await kit.actors.admin.get<RemovedPage>(
        '/users/removed',
        { expect: 200 },
      );
      const idsReturned = listResponse.body.data.map((u) => u.id);
      expect(idsReturned).toContain(leftPerson.id);
      expect(idsReturned).not.toContain(activePerson.id);
      expect(idsReturned).not.toContain(erasedPerson.id);

      const leftRow = listResponse.body.data.find(
        (u) => u.id === leftPerson.id,
      );
      expect(leftRow).toMatchObject({
        id: leftPerson.id,
        nome: 'Pessoa Removida Pendente',
        funcao: 'Soldador',
      });
      expect(leftRow?.site).toMatchObject({ id: siteId() });
      expect(leftRow?.deleted_at).toBeTruthy();
      expect(leftRow).not.toHaveProperty('cpf');
      expect(leftRow).not.toHaveProperty('email');

      // Isolamento multi-tenant: Empresa B não vê quem saiu da Empresa A.
      const tenantBResponse = await kit.actors.adminB.get<RemovedPage>(
        '/users/removed',
        { expect: 200 },
      );
      expect(tenantBResponse.body.data.map((u) => u.id)).not.toContain(
        leftPerson.id,
      );

      // Sem step-up, a anonimização é recusada.
      await kit.actors.admin.patch(`/users/${leftPerson.id}/gdpr-erasure`, {
        expect: 403,
        kind: 'deny',
      });

      const enrollment = await kit.actors.admin.post<{
        manualEntryKey?: string;
      }>('/auth/mfa/enroll', {
        expect: [200, 201],
        kind: 'setup',
        body: {},
      });
      const secret = String(enrollment.body.manualEntryKey ?? '');
      expect(secret).toBeTruthy();
      await kit.actors.admin.post('/auth/mfa/activate', {
        expect: [200, 201],
        kind: 'transition',
        body: { code: generateTotpCode({ secret }) },
      });
      const stepUp = await kit.actors.admin.post<{ stepUpToken?: string }>(
        '/auth/step-up/verify',
        {
          expect: [200, 201],
          kind: 'transition',
          body: {
            reason: 'user_gdpr_erasure',
            code: generateTotpCode({
              secret,
              time: new Date(Date.now() + 30_000),
            }),
          },
        },
      );
      await kit.actors.admin.patch(`/users/${leftPerson.id}/gdpr-erasure`, {
        expect: [200, 204],
        kind: 'transition',
        headers: { 'x-step-up-token': String(stepUp.body.stepUpToken ?? '') },
      });

      const afterErasure = await kit.actors.admin.get<RemovedPage>(
        '/users/removed',
        { expect: 200 },
      );
      expect(afterErasure.body.data.map((u) => u.id)).not.toContain(
        leftPerson.id,
      );
    });
  });

  it('não registra erro de banco durante os fluxos', () => {
    kit.expectNoQueryErrors();
  });
});
