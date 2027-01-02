import * as ExcelJS from 'exceljs';
import { In, Repository } from 'typeorm';
import { excelExportQuery } from '../../../test/helpers/excel-export-query';
import { NotFoundException } from '@nestjs/common';
import { MedicalExamsService } from './medical-exams.service';
import { MedicalExam } from './entities/medical-exam.entity';
import { UpdateMedicalExamDto } from './dto/update-medical-exam.dto';
import { CreateMedicalExamDto } from './dto/create-medical-exam.dto';
import type { TenantService } from '../../shared/tenant/tenant.service';
import type { PrivilegedDbService } from '../../shared/database/privileged-db.service';
import { hashMedicalExamResult } from './medical-exam-security.util';
import { DocumentUser } from '../users/entities/user.entity';
import { DocumentRetainedName } from '../../shared/entities/document-retained-name.entity';
import { ERASED_PERSON_NAME } from '../users/document-people';

const COMPANY_ID = 'company-1';
const EXAM_ID = 'exam-uuid-1';

function getDateKey(value: Date | string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString().slice(0, 10);
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map((part) => Number(part));
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function makeExam(overrides: Partial<MedicalExam> = {}): MedicalExam {
  return {
    id: EXAM_ID,
    company_id: COMPANY_ID,
    tipo_exame: 'periodico',
    resultado: 'apto',
    data_realizacao: new Date('2026-01-10'),
    data_vencimento: new Date('2027-01-10'),
    created_at: new Date(),
    updated_at: new Date(),
    deletedAt: null,
    ...overrides,
  } as MedicalExam;
}

const makeExamUser = (nome: string): MedicalExam['user'] =>
  ({ nome }) as MedicalExam['user'];

const getFirstCreateArg = (
  createMock: jest.Mock,
): Partial<MedicalExam> & { company_id?: string } => {
  const firstCall = createMock.mock.calls[0] as
    [Partial<MedicalExam>] | undefined;

  if (!firstCall) {
    throw new Error('repository.create não foi chamado.');
  }

  return firstCall[0];
};

function makeQueryBuilder(results: MedicalExam[] = []) {
  const todayKey =
    getDateKey(new Date()) ?? new Date().toISOString().slice(0, 10);
  const expiringSoonKey = addDaysToDateKey(todayKey, 30);

  return {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    setParameter: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue({
      total: String(results.length),
      expired: String(
        results.filter((r) => {
          const key = getDateKey(r.data_vencimento);
          return key !== null && key < todayKey;
        }).length,
      ),
      expiringSoon: String(
        results.filter((r) => {
          const key = getDateKey(r.data_vencimento);
          return key !== null && key >= todayKey && key <= expiringSoonKey;
        }).length,
      ),
      valid: String(
        results.filter((r) => {
          const key = getDateKey(r.data_vencimento);
          return key !== null && key > expiringSoonKey;
        }).length,
      ),
    }),
    getManyAndCount: jest.fn().mockResolvedValue([results, results.length]),
    getMany: jest.fn().mockResolvedValue(results),
    getOne: jest.fn().mockResolvedValue(results[0]),
  };
}

describe('MedicalExamsService', () => {
  const originalEnv = { ...process.env };
  let service: MedicalExamsService;
  let repository: {
    findOne: jest.Mock;
    find: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
    remove: jest.Mock;
    softDelete: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let usersRepository: { findOne: jest.Mock };
  let tenantService: Pick<TenantService, 'getTenantId'>;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      FIELD_ENCRYPTION_ENABLED: 'true',
      FIELD_ENCRYPTION_KEY:
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      FIELD_ENCRYPTION_HASH_KEY: 'medical-exam-test-hash-key-32chars!',
    };
    repository = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn((input) => Promise.resolve(input as MedicalExam)),
      create: jest.fn((input) => ({ ...input }) as MedicalExam),
      remove: jest.fn().mockResolvedValue(undefined),
      softDelete: jest.fn().mockResolvedValue(undefined),
      createQueryBuilder: jest.fn(() => makeQueryBuilder()),
    };
    usersRepository = {
      findOne: jest.fn().mockResolvedValue({ id: 'user-in-company' }),
    };
    (repository as unknown as { manager: unknown }).manager = {
      getRepository: jest.fn(() => usersRepository),
    };
    tenantService = { getTenantId: jest.fn(() => COMPANY_ID) };

    service = new MedicalExamsService(
      repository as unknown as Repository<MedicalExam>,
      tenantService as TenantService,
    );
  });

  afterEach(() => jest.clearAllMocks());

  afterAll(() => {
    process.env = originalEnv;
  });

  // ─── create ──────────────────────────────────────────────────────────────────

  it('cria exame medico com company_id do tenant', async () => {
    const dto: CreateMedicalExamDto = {
      tipo_exame: 'admissional',
      resultado: 'apto',
      data_realizacao: '2026-03-01',
      user_id: '11111111-1111-1111-1111-111111111111',
    };
    await service.create(dto);
    const createdArg = getFirstCreateArg(repository.create);
    expect(createdArg.company_id).toBe(COMPANY_ID);
    expect(repository.save).toHaveBeenCalled();
  });

  it('rejeita company_id forjado no payload de criação', async () => {
    await expect(
      service.create({
        tipo_exame: 'admissional',
        resultado: 'apto',
        data_realizacao: '2026-03-01',
        user_id: '11111111-1111-1111-1111-111111111111',
        company_id: 'tenant-forjado',
      } as never),
    ).rejects.toThrow('company_id não é permitido no payload');

    expect(repository.create).not.toHaveBeenCalled();
  });

  it('rejeita company_id forjado no payload de atualização', async () => {
    const dto = Object.assign(new UpdateMedicalExamDto(), {
      company_id: 'tenant-forjado',
    });

    await expect(service.update(EXAM_ID, dto)).rejects.toThrow(
      'company_id não é permitido no payload',
    );
    expect(repository.findOne).not.toHaveBeenCalled();
  });

  it('rejeita usuário de outro tenant mesmo com acesso company-wide', async () => {
    const foreignUserId = '22222222-2222-4222-8222-222222222222';
    usersRepository.findOne.mockResolvedValueOnce(null);

    await expect(
      service.create({
        tipo_exame: 'admissional',
        resultado: 'apto',
        data_realizacao: '2026-03-01',
        user_id: foreignUserId,
      }),
    ).rejects.toThrow(NotFoundException);

    expect(usersRepository.findOne).toHaveBeenCalledWith({
      where: { id: foreignUserId, company_id: COMPANY_ID },
      select: { id: true },
    });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('rejeita usuário de outro tenant ao atualizar exame', async () => {
    const foreignUserId = '22222222-2222-4222-8222-222222222222';
    repository.findOne.mockResolvedValueOnce(makeExam());
    usersRepository.findOne.mockResolvedValueOnce(null);

    await expect(
      service.update(EXAM_ID, { user_id: foreignUserId }),
    ).rejects.toThrow(NotFoundException);

    expect(usersRepository.findOne).toHaveBeenCalledWith({
      where: { id: foreignUserId, company_id: COMPANY_ID },
      select: { id: true },
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('recusa auditor de outra empresa ao criar e ao atualizar', async () => {
    const foreignAuditorId = '33333333-3333-4333-8333-333333333333';
    usersRepository.findOne
      .mockResolvedValueOnce({ id: 'user-in-company' })
      .mockResolvedValue(null);

    await expect(
      service.create({
        tipo_exame: 'admissional',
        resultado: 'apto',
        data_realizacao: '2026-03-01',
        user_id: '22222222-2222-4222-8222-222222222222',
        auditado_por_id: foreignAuditorId,
      }),
    ).rejects.toThrow(NotFoundException);

    repository.findOne.mockResolvedValueOnce(makeExam());
    await expect(
      service.update(EXAM_ID, { auditado_por_id: foreignAuditorId }),
    ).rejects.toThrow(NotFoundException);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('atualiza o exame cujo auditor já saiu da empresa', async () => {
    const auditorId = '33333333-3333-4333-8333-333333333333';
    repository.findOne.mockResolvedValue(
      makeExam({ auditado_por_id: auditorId }),
    );
    usersRepository.findOne.mockResolvedValue(null);

    await service.update(EXAM_ID, {
      tipo_exame: 'demissional',
      auditado_por_id: auditorId,
    });

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({ tipo_exame: 'demissional' }),
    );
  });

  it('criptografa campos sensíveis médicos em repouso e retorna decriptado na resposta', async () => {
    const dto: CreateMedicalExamDto = {
      tipo_exame: 'periodico',
      resultado: 'apto',
      data_realizacao: '2026-03-01',
      user_id: '11111111-1111-1111-1111-111111111111',
      medico_responsavel: 'Dr. Alice',
      crm_medico: 'CRM-12345',
      observacoes: 'Apto sem restrições',
    };

    repository.save.mockImplementationOnce((payload: MedicalExam) =>
      Promise.resolve({
        ...payload,
        id: EXAM_ID,
        company_id: COMPANY_ID,
        created_at: new Date(),
        updated_at: new Date(),
      }),
    );

    const result = await service.create(dto);

    const createdArg = getFirstCreateArg(repository.create);
    expect(createdArg.medico_responsavel).toMatch(/^enc:v1:/);
    expect(createdArg.crm_medico).toMatch(/^enc:v1:/);
    expect(createdArg.observacoes).toMatch(/^enc:v1:/);

    expect(result.medico_responsavel).toBe('Dr. Alice');
    expect(result.crm_medico).toBe('CRM-12345');
    expect(result.observacoes).toBe('Apto sem restrições');
  });

  // ─── findOne ─────────────────────────────────────────────────────────────────

  it('retorna exame existente pelo ID', async () => {
    const exam = makeExam();
    repository.findOne.mockResolvedValue(exam);
    await expect(service.findOne(EXAM_ID)).resolves.toEqual(exam);
  });

  it('filtra resultado pelo HMAC determinístico, não pelo ciphertext', async () => {
    const qb = makeQueryBuilder();
    repository.createQueryBuilder.mockReturnValue(qb);

    await service.findPaginated({ resultado: 'apto' });

    expect(qb.andWhere).toHaveBeenCalledWith(
      'exam.resultado_hash = :resultadoHash',
      { resultadoHash: hashMedicalExamResult(COMPANY_ID, 'apto') },
    );
  });

  it('lanca NotFoundException quando exame nao existe', async () => {
    repository.findOne.mockResolvedValue(null);
    await expect(service.findOne('inexistente')).rejects.toThrow(
      NotFoundException,
    );
  });

  // ─── update ──────────────────────────────────────────────────────────────────

  it('atualiza campos do exame medico', async () => {
    const exam = makeExam();
    repository.findOne.mockResolvedValue(exam);
    const dto: UpdateMedicalExamDto = {
      resultado: 'inapto',
    };
    const result = await service.update(EXAM_ID, dto);
    expect(result.resultado).toBe('inapto');
    expect(repository.save).toHaveBeenCalled();
  });

  // ─── remove ──────────────────────────────────────────────────────────────────

  it('remove exame medico pelo ID', async () => {
    const exam = makeExam();
    repository.findOne.mockResolvedValue(exam);
    await expect(service.remove(EXAM_ID)).resolves.toBeUndefined();
    expect(repository.softDelete).toHaveBeenCalledWith(exam.id);
  });

  // ─── findExpirySummary ───────────────────────────────────────────────────────

  it('calcula corretamente o resumo de vencimentos', async () => {
    const todayKey =
      getDateKey(new Date()) ?? new Date().toISOString().slice(0, 10);
    const vencido = makeExam({
      id: 'exam-1',
      data_vencimento: new Date(`${addDaysToDateKey(todayKey, -1)}T00:00:00Z`),
    });
    const vencendoEm20Dias = makeExam({
      id: 'exam-2',
      data_vencimento: new Date(`${addDaysToDateKey(todayKey, 20)}T00:00:00Z`),
    });
    const emDia = makeExam({
      id: 'exam-3',
      data_vencimento: new Date(`${addDaysToDateKey(todayKey, 90)}T00:00:00Z`),
    });
    const semVencimento = makeExam({
      id: 'exam-4',
      data_vencimento: null,
    });

    repository.createQueryBuilder.mockReturnValue(
      makeQueryBuilder([vencido, vencendoEm20Dias, emDia, semVencimento]),
    );

    const summary = await service.findExpirySummary();
    expect(summary.total).toBe(4);
    expect(summary.expired).toBe(1);
    expect(summary.expiringSoon).toBe(1);
    expect(summary.valid).toBe(1);
  });

  it('ignora exames soft-deletados no resumo', async () => {
    const qb = makeQueryBuilder([]);
    repository.createQueryBuilder.mockReturnValue(qb);

    await service.findExpirySummary();

    expect(qb.andWhere).toHaveBeenCalledWith('exam.deleted_at IS NULL');
  });

  it('retorna zeros quando nao ha exames', async () => {
    repository.createQueryBuilder.mockReturnValue(makeQueryBuilder([]));
    const summary = await service.findExpirySummary();
    expect(summary).toEqual({
      total: 0,
      expired: 0,
      expiringSoon: 0,
      valid: 0,
    });
  });

  // ─── dispatchExpiryNotifications ─────────────────────────────────────────────

  it('retorna contagem de exames com vencimento proximo', async () => {
    const qb = makeQueryBuilder([makeExam(), makeExam({ id: 'exam-2' })]);
    repository.createQueryBuilder.mockReturnValue(qb);

    const result = await service.dispatchExpiryNotifications(30);
    expect(result.dispatched).toBe(2);
    expect(result.timestamp).toBeInstanceOf(Date);
  });

  // ─── exportExcel ─────────────────────────────────────────────────────────────

  it('exporta planilha com dados dos exames', async () => {
    const todayKey =
      getDateKey(new Date()) ?? new Date().toISOString().slice(0, 10);
    const qb = excelExportQuery([
      makeExam({
        tipo_exame: 'periodico',
        resultado: 'apto',
        data_realizacao: new Date(
          `${addDaysToDateKey(todayKey, -10)}T00:00:00Z`,
        ),
        data_vencimento: new Date(
          `${addDaysToDateKey(todayKey, 60)}T00:00:00Z`,
        ),
        user: makeExamUser('Colaborador A'),
      }),
    ]);
    repository.createQueryBuilder.mockReturnValue(qb);

    const buffer = await service.exportExcel();
    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it('marca status como Vencido quando data_vencimento esta no passado', async () => {
    const qb = excelExportQuery([
      makeExam({
        data_vencimento: new Date(
          `${addDaysToDateKey(getDateKey(new Date()) ?? new Date().toISOString().slice(0, 10), -1)}T00:00:00Z`,
        ),
      }),
    ]);
    repository.createQueryBuilder.mockReturnValue(qb);

    // Deve gerar o buffer sem lançar exceção
    await expect(service.exportExcel()).resolves.toBeInstanceOf(Buffer);
  });

  // ─── Anexo V NR-7 e restauração de nomes ─────────────────────────────────────

  it('persiste e atualiza exposicao_anexo_v no exame médico', async () => {
    const dto: CreateMedicalExamDto = {
      tipo_exame: 'periodico',
      resultado: 'apto',
      data_realizacao: '2026-03-01',
      user_id: '11111111-1111-1111-1111-111111111111',
      exposicao_anexo_v: 'substancia_quimica_cancerigena',
    };
    const created = await service.create(dto);
    expect(getFirstCreateArg(repository.create).exposicao_anexo_v).toBe(
      'substancia_quimica_cancerigena',
    );
    expect(created.exposicao_anexo_v).toBe('substancia_quimica_cancerigena');

    repository.findOne.mockResolvedValue(
      makeExam({ exposicao_anexo_v: 'nenhuma' }),
    );
    const updated = await service.update(EXAM_ID, {
      exposicao_anexo_v: 'radiacao_ionizante',
    });
    expect(updated.exposicao_anexo_v).toBe('radiacao_ionizante');
  });

  it('restaura nomes retidos em findOne, findPaginated, findAll, findByCursor, findAllForExport e exportExcel', async () => {
    const retainedFind = jest.fn().mockResolvedValue([
      {
        document_id: EXAM_ID,
        user_id: 'erased-user-1',
        nome: 'Trabalhador Excluído Preservado',
      },
    ]);
    (repository as unknown as { manager: unknown }).manager = {
      getRepository: jest.fn((entity: unknown) =>
        entity === DocumentRetainedName
          ? { find: retainedFind }
          : usersRepository,
      ),
    };

    const erasedUser = Object.assign(new DocumentUser(), {
      id: 'erased-user-1',
      nome: ERASED_PERSON_NAME,
    });

    const examForRead = () =>
      makeExam({
        user_id: 'erased-user-1',
        exposicao_anexo_v: 'radiacao_ionizante',
        user: Object.assign(new DocumentUser(), {
          id: 'erased-user-1',
          nome: ERASED_PERSON_NAME,
        }),
      });

    repository.findOne.mockResolvedValueOnce(examForRead());
    const single = await service.findOne(EXAM_ID);
    expect(single.user?.nome).toBe('Trabalhador Excluído Preservado');
    expect(retainedFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          module: In([
            'medical_exam',
            'medical_exam_radiation',
            'medical_exam_carcinogen',
          ]),
          document_id: In([EXAM_ID]),
          user_id: In(['erased-user-1']),
        },
      }),
    );

    repository.createQueryBuilder.mockReturnValue(
      makeQueryBuilder([examForRead()]),
    );
    const paged = await service.findPaginated();
    expect(paged.data[0].user?.nome).toBe('Trabalhador Excluído Preservado');

    repository.createQueryBuilder.mockReturnValue(
      makeQueryBuilder([examForRead()]),
    );
    const listAll = await service.findAll();
    expect(listAll.data[0].user?.nome).toBe('Trabalhador Excluído Preservado');

    repository.createQueryBuilder.mockReturnValue(
      makeQueryBuilder([examForRead()]),
    );
    const cursorPage = await service.findByCursor();
    expect(cursorPage.data[0].user?.nome).toBe(
      'Trabalhador Excluído Preservado',
    );

    const exportQb = makeQueryBuilder([
      makeExam({
        user_id: 'erased-user-1',
        exposicao_anexo_v: 'substancia_quimica_cancerigena',
        user: erasedUser,
      }),
    ]);
    repository.createQueryBuilder.mockReturnValue(exportQb);
    const exportRows = await service.findAllForExport();
    expect(exportRows[0].user?.nome).toBe('Trabalhador Excluído Preservado');
    expect(exportQb.select).toHaveBeenCalledWith(
      expect.arrayContaining(['exam.exposicao_anexo_v']),
    );

    const excelQb = excelExportQuery([
      makeExam({
        user_id: 'erased-user-1',
        exposicao_anexo_v: 'radiacao_ionizante',
        user: Object.assign(new DocumentUser(), {
          id: 'erased-user-1',
          nome: ERASED_PERSON_NAME,
        }),
      }),
    ]);
    repository.createQueryBuilder.mockReturnValue(excelQb);
    const excelBuffer = await service.exportExcel();
    const workbook = new ExcelJS.Workbook();
    const arrayBuffer = excelBuffer.buffer.slice(
      excelBuffer.byteOffset,
      excelBuffer.byteOffset + excelBuffer.byteLength,
    );
    await workbook.xlsx.load(arrayBuffer as ExcelJS.Buffer);
    const worksheet = workbook.getWorksheet('Exames');
    expect(worksheet).toBeDefined();
    const rowsAsText = JSON.stringify(
      worksheet?.getSheetValues().filter(Boolean),
    );
    expect(rowsAsText).toContain('Trabalhador Excluído Preservado');
    expect(rowsAsText).toContain('Exposição Anexo V (NR-7)');
    expect(rowsAsText).toContain('Radiação ionizante (guarda de 30 anos)');
  });

  it('recomputa os módulos retidos na conexão privilegiada ao editar exposição de trabalhador já anonimizado e aborta se falhar', async () => {
    const queryMock = jest.fn().mockResolvedValue({ rows: [], rowCount: 2 });
    const withRequiredPrivilegedClient = jest.fn(
      async (
        _op: string,
        fn: (client: { query: jest.Mock }) => Promise<void>,
      ) => {
        await fn({ query: queryMock });
      },
    );
    const privilegedDb = {
      withRequiredPrivilegedClient,
    } as unknown as PrivilegedDbService;

    const txSave = jest.fn((input: MedicalExam) => Promise.resolve(input));
    const txManager = {
      getRepository: jest.fn((entity: unknown) =>
        entity === MedicalExam ? { save: txSave } : usersRepository,
      ),
    };
    const transaction = jest.fn(
      (cb: (mgr: typeof txManager) => Promise<MedicalExam>) => cb(txManager),
    );
    (repository as unknown as { manager: unknown }).manager = {
      getRepository: jest.fn(() => usersRepository),
      transaction,
    };

    usersRepository.findOne.mockResolvedValue({
      id: 'erased-user-1',
      nome: ERASED_PERSON_NAME,
    });

    const svc = new MedicalExamsService(
      repository as unknown as Repository<MedicalExam>,
      tenantService as TenantService,
      undefined,
      privilegedDb,
    );

    repository.findOne.mockResolvedValue(
      makeExam({
        id: EXAM_ID,
        user_id: 'erased-user-1',
        exposicao_anexo_v: 'nenhuma',
      }),
    );

    const elevated = await svc.update(EXAM_ID, {
      exposicao_anexo_v: 'substancia_quimica_cancerigena',
    });
    expect(elevated.exposicao_anexo_v).toBe('substancia_quimica_cancerigena');
    expect(withRequiredPrivilegedClient).toHaveBeenCalledWith(
      'recompute_medical_exam_retained_names',
      expect.any(Function),
    );
    expect(queryMock).toHaveBeenCalledWith('BEGIN');
    expect(queryMock).toHaveBeenCalledWith(
      "SET LOCAL app.is_super_admin = 'true'",
    );
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE document_retained_names'),
      expect.arrayContaining([
        COMPANY_ID,
        'erased-user-1',
        EXAM_ID,
        'substancia_quimica_cancerigena',
      ]),
    );
    expect(queryMock).toHaveBeenCalledWith('COMMIT');

    // Corrige de volta para nenhuma
    queryMock.mockClear();
    withRequiredPrivilegedClient.mockClear();
    repository.findOne.mockResolvedValue(
      makeExam({
        id: EXAM_ID,
        user_id: 'erased-user-1',
        exposicao_anexo_v: 'substancia_quimica_cancerigena',
      }),
    );
    const reverted = await svc.update(EXAM_ID, {
      exposicao_anexo_v: 'nenhuma',
    });
    expect(reverted.exposicao_anexo_v).toBe('nenhuma');
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE document_retained_names'),
      expect.arrayContaining([COMPANY_ID, 'erased-user-1', EXAM_ID, 'nenhuma']),
    );

    // Se a etapa privilegiada falhar, a edição falha
    withRequiredPrivilegedClient.mockRejectedValueOnce(
      new Error('Conexão privilegiada indisponível'),
    );
    repository.findOne.mockResolvedValue(
      makeExam({
        id: EXAM_ID,
        user_id: 'erased-user-1',
        exposicao_anexo_v: 'nenhuma',
      }),
    );
    await expect(
      svc.update(EXAM_ID, { exposicao_anexo_v: 'radiacao_ionizante' }),
    ).rejects.toThrow('Conexão privilegiada indisponível');
  });
});
