import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { getMetadataArgsStorage, QueryFailedError, Repository } from 'typeorm';
import { AuditAction } from '../audit-trail/enums/audit-action.enum';
import type { AuditService } from '../audit-trail/audit.service';
import type { DocumentStorageService } from '../../shared/services/document-storage.service';
import { markAuthorizedStorageReference } from '../../shared/storage/storage-object-reference';
import { TenantService } from '../../shared/tenant/tenant.service';
import type { DocumentGovernanceService } from '../document-registry/document-governance.service';
import type { DocumentRegistryService } from '../document-registry/document-registry.service';
import type { SignaturesService } from '../signatures/signatures.service';
import { Site } from '../sites/entities/site.entity';
import { User } from '../users/entities/user.entity';
import { CatsService } from './cats.service';
import {
  encryptedJsonTransformer,
  encryptedTextTransformer,
} from '../../shared/security/encrypted-column.transformer';
import type { CreateCatDto } from './dto/create-cat.dto';
import { UpdateCatDto } from './dto/update-cat.dto';
import { Cat } from './entities/cat.entity';
import * as documentNumberRetry from '../../shared/utils/document-number-retry.util';
import { StaleEntityVersionException } from '../../shared/database/row-version.util';

const COMPANY_ID = 'company-1';
const CAT_ID = '11111111-2222-3333-4444-555555555555';

function makeCat(overrides: Partial<Cat> = {}): Cat {
  return {
    id: CAT_ID,
    numero: 'CAT-20260319-0001',
    company_id: COMPANY_ID,
    site_id: 'site-1',
    data_ocorrencia: new Date('2026-03-19T10:00:00Z'),
    tipo: 'tipico',
    gravidade: 'moderada',
    descricao: 'Queda sem afastamento',
    status: 'aberta',
    attachments: [],
    created_at: new Date('2026-03-19T10:00:00Z'),
    updated_at: new Date('2026-03-19T10:00:00Z'),
    ...overrides,
  } as Cat;
}

describe('CatsService', () => {
  let service: CatsService;
  let catsRepository: {
    create: jest.Mock;
    createQueryBuilder: jest.Mock;
    findOne: jest.Mock;
    save: jest.Mock;
    count: jest.Mock;
  };
  let queryBuilder: {
    withDeleted: jest.Mock;
    setQueryRunner: jest.Mock;
    leftJoinAndSelect: jest.Mock;
    leftJoin: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    orderBy: jest.Mock;
    skip: jest.Mock;
    take: jest.Mock;
    getManyAndCount: jest.Mock;
    select: jest.Mock;
    addSelect: jest.Mock;
    groupBy: jest.Mock;
    getRawMany: jest.Mock;
    getCount: jest.Mock;
  };
  let usersRepository: { exist: jest.Mock; findOne: jest.Mock };
  let sitesRepository: { exist: jest.Mock };
  /** Linha devolvida pela consulta com lock em cada teste. */
  let _lockedCatRow: Record<string, unknown> | null = null;
  /** Linha devolvida pela leitura com lock de `row_version` (o guard do F20). */
  let _rowVersionLockRead: Record<string, unknown> | null = { id: 'cat-1' };
  let lastInnerCatRepository:
    { findOne: jest.Mock; save: jest.Mock } | undefined;
  let attachmentLockQueryBuilder: Record<string, jest.Mock>;
  let tenantService: Pick<TenantService, 'getContext' | 'getTenantId' | 'run'>;
  let documentStorageService: Pick<
    DocumentStorageService,
    | 'generateDocumentKey'
    | 'referenceForExistingObject'
    | 'uploadFile'
    | 'uploadFileWithCapability'
    | 'getSignedUrl'
    | 'deleteFile'
  >;
  let documentGovernanceService: Pick<
    DocumentGovernanceService,
    'registerFinalDocument'
  >;
  let documentRegistryService: Pick<DocumentRegistryService, 'findByDocument'>;
  let signaturesService: jest.Mocked<
    Pick<SignaturesService, 'hasActiveSignatures'>
  >;
  let auditService: Pick<AuditService, 'log'>;

  it('declara transformers nas narrativas e anexos criptografados', () => {
    const columns = getMetadataArgsStorage().columns.filter(
      (column) => column.target === Cat,
    );

    for (const propertyName of [
      'descricao',
      'local_ocorrencia',
      'acao_imediata',
      'investigacao_detalhes',
      'causa_raiz',
      'plano_acao_fechamento',
      'licoes_aprendidas',
      'pdf_original_name',
    ]) {
      expect(
        columns.find((column) => column.propertyName === propertyName)?.options
          .transformer,
      ).toBe(encryptedTextTransformer);
    }

    for (const propertyName of ['pessoas_envolvidas', 'attachments']) {
      expect(
        columns.find((column) => column.propertyName === propertyName)?.options
          .transformer,
      ).toBe(encryptedJsonTransformer);
    }
  });

  beforeEach(() => {
    queryBuilder = {
      withDeleted: jest.fn().mockReturnThis(),
      setQueryRunner: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
      getCount: jest.fn().mockResolvedValue(0),
    };
    catsRepository = {
      create: jest.fn((input: Partial<Cat>) => ({ ...input }) as Cat),
      createQueryBuilder: jest.fn(() => queryBuilder),
      findOne: jest.fn(),
      save: jest.fn((input: Cat) => Promise.resolve(input)),
      count: jest.fn().mockResolvedValue(0),
    };
    // A consulta com lock usa o TypeORM para aplicar os transformers da entity
    // antes de ler attachments já criptografados.
    _lockedCatRow = null;
    _rowVersionLockRead = { id: CAT_ID };
    lastInnerCatRepository = undefined;
    attachmentLockQueryBuilder = {
      setLock: jest.fn().mockReturnThis(),
      setOnLocked: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn(() => Promise.resolve(_lockedCatRow as Cat | null)),
    };
    (
      catsRepository as unknown as {
        manager: { transaction: jest.Mock; connection: unknown };
      }
    ).manager = {
      transaction: jest.fn((fn: (m: unknown) => unknown) => {
        const innerRepository = {
          createQueryBuilder: jest.fn(() => attachmentLockQueryBuilder),
          // Leitura com lock do guard de `row_version` (F20).
          findOne: jest.fn(() => Promise.resolve(_rowVersionLockRead)),
          save: jest.fn(
            (data: Cat): Promise<Cat> =>
              catsRepository.save(data) as Promise<Cat>,
          ),
        };
        lastInnerCatRepository = innerRepository;
        const innerManager = {
          getRepository: jest.fn().mockReturnValue(innerRepository),
        };
        return fn(innerManager);
      }),
      connection: {
        createQueryRunner: jest.fn().mockReturnValue({
          connect: jest.fn().mockResolvedValue(undefined),
          release: jest.fn().mockResolvedValue(undefined),
        }),
      },
    };
    usersRepository = {
      exist: jest.fn().mockResolvedValue(true),
      findOne: jest.fn().mockResolvedValue({ id: 'worker-1' }),
    };
    sitesRepository = {
      exist: jest.fn().mockResolvedValue(true),
    };
    tenantService = {
      getContext: jest.fn(() => undefined),
      getTenantId: jest.fn(() => COMPANY_ID),
      run: jest.fn((_context, callback) => callback()) as TenantService['run'],
    };
    documentStorageService = {
      referenceForExistingObject: jest.fn((key: string, owner, purpose) => ({
        tenantId: COMPANY_ID,
        key,
        owner,
        purpose,
      })),
      generateDocumentKey: jest
        .fn()
        .mockReturnValue(
          'documents/company-1/cats/sites/site-1/cat-1/cat-final.pdf',
        ),
      uploadFile: jest.fn().mockResolvedValue(undefined),
      uploadFileWithCapability: jest.fn((reference) =>
        Promise.resolve(markAuthorizedStorageReference(reference)),
      ),
      getSignedUrl: jest
        .fn()
        .mockResolvedValue('https://storage.example.test/cat-final.pdf'),
      deleteFile: jest.fn().mockResolvedValue(undefined),
    };
    documentGovernanceService = {
      registerFinalDocument: jest.fn().mockResolvedValue({
        hash: 'hash-cat-pdf',
        registryEntry: {
          id: 'registry-1',
          document_code: 'CAT-2026-11111111',
        },
      }),
    };
    documentRegistryService = {
      findByDocument: jest.fn().mockResolvedValue(null),
    };
    signaturesService = {
      hasActiveSignatures: jest.fn().mockResolvedValue(false),
    };
    auditService = {
      log: jest.fn().mockResolvedValue(undefined),
    };

    service = new CatsService(
      catsRepository as unknown as Repository<Cat>,
      usersRepository as unknown as Repository<User>,
      sitesRepository as unknown as Repository<Site>,
      tenantService as TenantService,
      documentStorageService as DocumentStorageService,
      documentGovernanceService as DocumentGovernanceService,
      documentRegistryService as DocumentRegistryService,
      auditService as AuditService,
      {
        issueToken: jest.fn().mockResolvedValue('token-mock'),
      } as unknown as import('../../shared/services/public-validation-grant.service').PublicValidationGrantService,
      signaturesService as never,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  const useSiteScopedTenant = (siteIds = ['site-1']): void => {
    (tenantService.getContext as jest.Mock).mockReturnValue({
      companyId: COMPANY_ID,
      userId: 'viewer-1',
      isSuperAdmin: false,
      siteScope: 'single',
      siteIds,
    });
  };

  it('bloqueia create quando o site nao pertence a empresa atual', async () => {
    sitesRepository.exist.mockResolvedValue(false);

    const dto: CreateCatDto = {
      numero: 'CAT-20260319-0007',
      data_ocorrencia: '2026-03-19T10:00:00.000Z',
      descricao: 'Descricao da CAT',
      site_id: 'site-outra-empresa',
    };

    await expect(service.create(dto, 'user-1')).rejects.toThrow(
      new BadRequestException(
        'Obra/setor informado não pertence à empresa atual.',
      ),
    );
    expect(catsRepository.save).not.toHaveBeenCalled();
  });

  it('bloqueia create em obra fora do escopo do usuario', async () => {
    useSiteScopedTenant(['site-1']);

    await expect(
      service.create(
        {
          numero: 'CAT-20260319-0008',
          data_ocorrencia: '2026-03-19T10:00:00.000Z',
          descricao: 'Descricao da CAT',
          site_id: 'site-2',
        },
        'user-1',
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(sitesRepository.exist).not.toHaveBeenCalled();
    expect(catsRepository.save).not.toHaveBeenCalled();
  });

  describe('numeração e unicidade valem para a empresa inteira (F21)', () => {
    const siteUser = {
      companyId: COMPANY_ID,
      isSuperAdmin: false,
      userId: 'tst-obra-1',
      siteId: 'site-1',
      siteIds: ['site-1'],
      siteScope: 'single' as const,
    };
    const dto: CreateCatDto = {
      data_ocorrencia: '2026-03-19T10:00:00.000Z',
      descricao: 'Descricao da CAT',
      site_id: 'site-1',
    };
    let store: TenantService;

    beforeEach(() => {
      store = new TenantService();
      tenantService.run = store.run.bind(store) as TenantService['run'];
      tenantService.getContext = () => store.getContext();
    });

    // RLS por obra: a CAT de outra obra só é contada com visão da empresa.
    const countSeenWithCompanyView = (count: number) =>
      jest.fn(() =>
        Promise.resolve(store.getContext()?.siteScope === 'all' ? count : 0),
      );

    it('numera contando as outras obras, sem ampliar o escopo da gravação', async () => {
      catsRepository.createQueryBuilder.mockReturnValueOnce({
        withDeleted: jest.fn().mockReturnThis(),
        setQueryRunner: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getCount: countSeenWithCompanyView(4),
      });
      (queryBuilder as unknown as { getCount: jest.Mock }).getCount = jest
        .fn()
        .mockResolvedValue(0);
      let contextAtSave: unknown;
      catsRepository.save.mockImplementationOnce((input: Cat) => {
        contextAtSave = store.getContext();
        return Promise.resolve(input);
      });
      jest
        .useFakeTimers()
        .setSystemTime(new Date('2026-03-19T10:00:00.000Z').getTime());

      try {
        const cat = await store.run(siteUser, () =>
          service.create(dto, 'user-1'),
        );

        expect(cat.numero).toBe('CAT-20260319-0005');
        expect(contextAtSave).toBe(siteUser);
      } finally {
        jest.useRealTimers();
      }
    });

    it('recusa com a mensagem própria um número já usado em outra obra', async () => {
      (queryBuilder as unknown as { getCount: jest.Mock }).getCount =
        countSeenWithCompanyView(1);

      await expect(
        store.run(siteUser, () =>
          service.create({ ...dto, numero: 'CAT-20260319-0001' }, 'user-1'),
        ),
      ).rejects.toThrow('Já existe uma CAT com este número.');
      expect(catsRepository.save).not.toHaveBeenCalled();
    });
  });

  describe('colisão do número da CAT', () => {
    let waitBeforeRetry: jest.SpyInstance;

    beforeEach(() => {
      waitBeforeRetry = jest
        .spyOn(documentNumberRetry, 'waitBeforeDocumentNumberRetry')
        .mockResolvedValue(undefined);
    });

    afterEach(() => {
      waitBeforeRetry.mockRestore();
    });

    const dto: CreateCatDto = {
      data_ocorrencia: '2026-03-19T10:00:00.000Z',
      descricao: 'Descricao da CAT',
    };
    const uniqueViolation = (constraint: string) =>
      new QueryFailedError(
        'INSERT',
        [],
        Object.assign(new Error('duplicate key value'), {
          code: '23505',
          constraint,
        }),
      );

    it('recalcula o número gerado quando outra criação o ocupou', async () => {
      catsRepository.save.mockRejectedValueOnce(
        uniqueViolation('UQ_cats_company_numero_active'),
      );

      await service.create(dto, 'user-1');

      expect(catsRepository.save).toHaveBeenCalledTimes(2);
    });

    it('devolve conflito depois de esgotar as tentativas', async () => {
      catsRepository.save.mockRejectedValue(
        uniqueViolation('UQ_cats_company_numero_active'),
      );

      await expect(service.create(dto, 'user-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(catsRepository.save).toHaveBeenCalledTimes(
        documentNumberRetry.DOCUMENT_NUMBER_MAX_ATTEMPTS,
      );
      expect(waitBeforeRetry).toHaveBeenCalledTimes(
        documentNumberRetry.DOCUMENT_NUMBER_MAX_ATTEMPTS - 1,
      );
    });

    it('não repete nem troca o erro quando o número é do usuário', async () => {
      const error = uniqueViolation('UQ_cats_company_numero_active');
      catsRepository.save.mockRejectedValue(error);

      await expect(
        service.create({ ...dto, numero: 'CAT-X' }, 'user-1'),
      ).rejects.toBe(error);
      expect(catsRepository.save).toHaveBeenCalledTimes(1);
    });

    it('não repete quando a violação é de outra restrição', async () => {
      const error = uniqueViolation('PK_cats');
      catsRepository.save.mockRejectedValue(error);

      await expect(service.create(dto, 'user-1')).rejects.toBe(error);
      expect(catsRepository.save).toHaveBeenCalledTimes(1);
    });
  });

  it('numera a CAT contando também as excluídas logicamente', async () => {
    // Imita o filtro que o TypeORM aplica às entidades com `@DeleteDateColumn`:
    // a CAT excluída só entra na contagem quando a consulta usa `withDeleted()`.
    let incluiExcluidas = false;
    const generationQb = {
      withDeleted: jest.fn(),
      setQueryRunner: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn(() => Promise.resolve(incluiExcluidas ? 3 : 2)),
    };
    generationQb.withDeleted.mockImplementation(() => {
      incluiExcluidas = true;
      return generationQb;
    });
    catsRepository.createQueryBuilder.mockReturnValueOnce(generationQb);
    (queryBuilder as unknown as { getCount: jest.Mock }).getCount = jest
      .fn()
      .mockResolvedValue(0);
    jest
      .useFakeTimers()
      .setSystemTime(new Date('2026-03-19T10:00:00.000Z').getTime());

    try {
      const cat = await service.create(
        {
          data_ocorrencia: '2026-03-19T10:00:00.000Z',
          descricao: 'Descricao da CAT',
        },
        'user-1',
      );

      expect(cat.numero).toBe('CAT-20260319-0004');
    } finally {
      jest.useRealTimers();
    }
  });

  it('restringe listagem e resumo ao escopo de obra do usuario', async () => {
    useSiteScopedTenant(['site-1']);

    await service.findPaginated({ page: 1, limit: 20 });
    await service.getSummary();

    const [countOptions] = catsRepository.count.mock.calls[0] as [
      { where: { company_id: string; site_id: unknown } },
    ];

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'cat.site_id IN (:...currentSiteIds)',
      { currentSiteIds: ['site-1'] },
    );
    expect(countOptions.where.company_id).toBe(COMPANY_ID);
    expect(countOptions.where.site_id).toBeDefined();
  });

  it('junta da empresa apenas id, razão social e CNPJ na listagem', async () => {
    useSiteScopedTenant(['site-1']);

    await service.findPaginated({ page: 1, limit: 20 });

    expect(queryBuilder.leftJoinAndSelect).not.toHaveBeenCalledWith(
      'cat.company',
      'company',
    );
    expect(queryBuilder.leftJoin).toHaveBeenCalledWith(
      'cat.company',
      'company',
    );
    expect(queryBuilder.addSelect).toHaveBeenCalledWith([
      'company.id',
      'company.razao_social',
      'company.cnpj',
    ]);
  });

  it('intersecta o filtro de obra informado com empresa e escopo autorizados', async () => {
    useSiteScopedTenant(['site-1']);

    await service.findPaginated({ page: 1, limit: 20, site_id: 'site-2' });

    expect(queryBuilder.where).toHaveBeenCalledWith(
      'cat.company_id = :companyId',
      { companyId: COMPANY_ID },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'cat.site_id = :siteId',
      { siteId: 'site-2' },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'cat.site_id IN (:...currentSiteIds)',
      { currentSiteIds: ['site-1'] },
    );
  });

  describe('update — conferência de row_version (F20)', () => {
    const dto: UpdateCatDto = { descricao: 'Nova descrição' };

    it('trava a linha (FOR UPDATE, só id e row_version) e só então grava', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat({ row_version: 4 }));
      _rowVersionLockRead = { id: CAT_ID, row_version: 4 };

      await service.update(CAT_ID, dto, 'user-1');

      expect(lastInnerCatRepository?.findOne).toHaveBeenCalledWith({
        where: { id: CAT_ID },
        select: { id: true, row_version: true },
        lock: { mode: 'pessimistic_write' },
        loadEagerRelations: false,
      });
      expect(catsRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ descricao: 'Nova descrição' }),
      );
      expect(auditService.log).toHaveBeenCalledTimes(1);
    });

    it('409 e nada gravado nem auditado quando um attachPdf/fechamento confirmou depois da leitura', async () => {
      // Regressão do F20: sem a conferência, o `save` reverteria `pdf_file_key`
      // e `status` para os valores lidos.
      catsRepository.findOne.mockResolvedValue(makeCat({ row_version: 4 }));
      _rowVersionLockRead = { id: CAT_ID, row_version: 5 };

      await expect(
        service.update(CAT_ID, dto, 'user-1'),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);

      expect(catsRepository.save).not.toHaveBeenCalled();
      expect(auditService.log).not.toHaveBeenCalled();
    });

    it('CAT excluída nesse meio-tempo também é conflito', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat({ row_version: 4 }));
      _rowVersionLockRead = null;

      await expect(
        service.update(CAT_ID, dto, 'user-1'),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
    });

    it('um payload com row_version não engana a conferência (a versão é capturada antes)', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat({ row_version: 4 }));
      _rowVersionLockRead = { id: CAT_ID, row_version: 5 };

      await expect(
        service.update(
          CAT_ID,
          { ...dto, row_version: 5 } as unknown as UpdateCatDto,
          'user-1',
        ),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
    });

    it('CAT fechada continua sendo recusada antes de qualquer lock', async () => {
      catsRepository.findOne.mockResolvedValue(
        makeCat({ status: 'fechada', row_version: 4 }),
      );

      await expect(service.update(CAT_ID, dto, 'user-1')).rejects.toThrow(
        BadRequestException,
      );

      expect(lastInnerCatRepository).toBeUndefined();
    });

    it('bloqueia atualização quando já existe um PDF final governado', async () => {
      catsRepository.findOne.mockResolvedValue(
        makeCat({ pdf_file_key: 'documents/cat/final.pdf', row_version: 4 }),
      );
      _rowVersionLockRead = { id: CAT_ID, row_version: 4 };

      await expect(
        service.update(CAT_ID, dto, 'user-1'),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(lastInnerCatRepository).toBeUndefined();
      expect(catsRepository.save).not.toHaveBeenCalled();
    });

    it.each([
      { name: 'update', run: () => service.update(CAT_ID, dto, 'user-1') },
      {
        name: 'investigação',
        run: () =>
          service.startInvestigation(
            CAT_ID,
            { investigacao_detalhes: 'Análise' },
            'user-1',
          ),
      },
      {
        name: 'fechamento',
        run: () =>
          service.close(CAT_ID, { plano_acao_fechamento: 'Ação' }, 'user-1'),
      },
    ])('bloqueia $name após assinatura ativa', async ({ run }) => {
      catsRepository.findOne.mockResolvedValue(makeCat({ row_version: 4 }));
      _rowVersionLockRead = { id: CAT_ID, row_version: 4 };
      signaturesService.hasActiveSignatures.mockResolvedValue(true);

      await expect(run()).rejects.toBeInstanceOf(ConflictException);
      expect(catsRepository.save).not.toHaveBeenCalled();
      expect(auditService.log).not.toHaveBeenCalled();
    });
  });

  describe('mutações após assinatura ativa', () => {
    it.each(['inclusão', 'remoção'] as const)(
      'bloqueia %s de anexo após assinatura sem alterar storage',
      async (operation) => {
        const attachment = {
          id: 'attachment-1',
          file_name: 'evidence.pdf',
          file_key: 'cats/company-1/evidence.pdf',
          file_type: 'application/pdf',
          category: 'geral' as const,
          uploaded_at: new Date('2026-03-19T10:00:00Z'),
          uploaded_by_id: 'user-1',
        };
        const cat = makeCat({ attachments: [attachment] });
        catsRepository.findOne.mockResolvedValue(cat);
        _lockedCatRow = cat as unknown as Record<string, unknown>;
        signaturesService.hasActiveSignatures.mockResolvedValue(true);
        const mutation =
          operation === 'inclusão'
            ? service.addAttachment(
                CAT_ID,
                {
                  fileBuffer: Buffer.from('synthetic'),
                  originalName: 'evidence.pdf',
                  mimeType: 'application/pdf',
                },
                'user-1',
              )
            : service.removeAttachment(CAT_ID, attachment.id, 'user-1');

        await expect(mutation).rejects.toBeInstanceOf(ConflictException);
        expect(
          documentStorageService.uploadFileWithCapability,
        ).not.toHaveBeenCalled();
        expect(catsRepository.save).not.toHaveBeenCalled();
        expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
      },
    );
  });

  describe.each([
    {
      name: 'startInvestigation',
      run: (service: CatsService) =>
        service.startInvestigation(
          CAT_ID,
          { investigacao_detalhes: 'Investigação iniciada' },
          'user-1',
        ),
    },
    {
      name: 'close',
      run: (service: CatsService) =>
        service.close(
          CAT_ID,
          { plano_acao_fechamento: 'Plano de ação' },
          'user-1',
        ),
    },
  ])('$name — conferência de row_version', ({ run }) => {
    it('trava a linha e confere a versão antes de gravar', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat({ row_version: 4 }));
      _rowVersionLockRead = { id: CAT_ID, row_version: 4 };

      await run(service);

      expect(lastInnerCatRepository?.findOne).toHaveBeenCalledWith({
        where: { id: CAT_ID },
        select: { id: true, row_version: true },
        lock: { mode: 'pessimistic_write' },
        loadEagerRelations: false,
      });
      expect(catsRepository.save).toHaveBeenCalledTimes(1);
      expect(auditService.log).toHaveBeenCalledTimes(1);
    });

    it('409 e nada gravado nem auditado quando outra operação confirmou depois da leitura', async () => {
      // Sem a conferência, o save reverteria o status/anexos que a outra
      // operação gravou (inclusive reabrindo uma CAT recém-fechada).
      catsRepository.findOne.mockResolvedValue(makeCat({ row_version: 4 }));
      _rowVersionLockRead = { id: CAT_ID, row_version: 5 };

      await expect(run(service)).rejects.toBeInstanceOf(
        StaleEntityVersionException,
      );

      expect(catsRepository.save).not.toHaveBeenCalled();
      expect(auditService.log).not.toHaveBeenCalled();
    });

    it('CAT excluída nesse meio-tempo também é conflito', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat({ row_version: 4 }));
      _rowVersionLockRead = null;

      await expect(run(service)).rejects.toBeInstanceOf(
        StaleEntityVersionException,
      );
      expect(catsRepository.save).not.toHaveBeenCalled();
    });
  });

  it('bloqueia update quando o colaborador nao pertence a empresa atual', async () => {
    catsRepository.findOne.mockResolvedValue(makeCat());
    usersRepository.findOne.mockResolvedValue(null);

    const dto: UpdateCatDto = {
      worker_id: 'worker-outra-empresa',
    };

    await expect(service.update(CAT_ID, dto, 'user-1')).rejects.toThrow(
      'Referência não encontrada.',
    );
    expect(catsRepository.save).not.toHaveBeenCalled();
  });

  it('rejeita company_id forjado no payload de atualização', async () => {
    const dto = Object.assign(new UpdateCatDto(), {
      company_id: 'tenant-forjado',
    });

    await expect(service.update(CAT_ID, dto, 'user-1')).rejects.toThrow(
      'company_id não é permitido no payload',
    );
    expect(catsRepository.findOne).not.toHaveBeenCalled();
  });

  it('bloqueia create quando o colaborador nao pertence a empresa atual', async () => {
    useSiteScopedTenant(['site-1']);
    usersRepository.findOne.mockResolvedValue(null);

    await expect(
      service.create(
        {
          numero: 'CAT-20260319-0101',
          data_ocorrencia: '2026-03-19T10:00:00.000Z',
          descricao: 'Descricao da CAT',
          site_id: 'site-1',
          worker_id: 'worker-outra-empresa',
        },
        'user-1',
      ),
    ).rejects.toThrow('Referência não encontrada.');
    expect(catsRepository.save).not.toHaveBeenCalled();
  });

  it('limpa o arquivo do storage quando o save do anexo falha', async () => {
    const cat = makeCat();
    catsRepository.findOne.mockResolvedValue(cat);
    // Linha devolvida pela consulta com lock de anexos.
    _lockedCatRow = cat as unknown as Record<string, unknown>;
    catsRepository.save.mockRejectedValueOnce(new Error('db-failure'));

    await expect(
      service.addAttachment(
        CAT_ID,
        {
          fileBuffer: Buffer.from('conteudo-cat'),
          originalName: 'evidencia-cat.pdf',
          mimeType: 'application/pdf',
        },
        'user-1',
      ),
    ).rejects.toThrow('db-failure');

    expect(
      documentStorageService.uploadFileWithCapability,
    ).toHaveBeenCalledTimes(1);
    expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    expect(auditService.log).not.toHaveBeenCalled();
  });

  describe('anexos de CAT fechada ou com PDF final', () => {
    const input = {
      fileBuffer: Buffer.from('conteudo-cat'),
      originalName: 'evidencia-cat.pdf',
      mimeType: 'application/pdf',
    };
    const frozen: Array<[string, Partial<Cat>]> = [
      ['fechada', { status: 'fechada' }],
      ['com PDF final', { pdf_file_key: 'documents/cat/final.pdf' }],
    ];

    it.each(frozen)(
      'não inclui anexo nem envia arquivo em CAT %s',
      async (_label, state) => {
        catsRepository.findOne.mockResolvedValue(makeCat(state));

        await expect(
          service.addAttachment(CAT_ID, input, 'user-1'),
        ).rejects.toThrow(BadRequestException);

        expect(
          documentStorageService.uploadFileWithCapability,
        ).not.toHaveBeenCalled();
        expect(catsRepository.save).not.toHaveBeenCalled();
      },
    );

    it('descarta o upload se a CAT for fechada antes da gravação', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat());
      _lockedCatRow = makeCat({ status: 'fechada' }) as unknown as Record<
        string,
        unknown
      >;

      await expect(
        service.addAttachment(CAT_ID, input, 'user-1'),
      ).rejects.toThrow(BadRequestException);

      expect(catsRepository.save).not.toHaveBeenCalled();
      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });

    it.each(frozen)(
      'não remove anexo nem apaga o arquivo em CAT %s',
      async (_label, state) => {
        const attachment = {
          id: 'attachment-1',
          file_name: 'evidencia-cat.pdf',
          file_key: 'cats/company-1/2026/03/file.pdf',
          file_type: 'application/pdf',
          category: 'geral' as const,
          uploaded_at: new Date('2026-03-19T10:00:00Z'),
          uploaded_by_id: 'user-1',
        };
        const cat = makeCat({ ...state, attachments: [attachment] });
        catsRepository.findOne.mockResolvedValue(cat);
        _lockedCatRow = cat as unknown as Record<string, unknown>;

        await expect(
          service.removeAttachment(CAT_ID, attachment.id, 'user-1'),
        ).rejects.toThrow(BadRequestException);

        expect(catsRepository.save).not.toHaveBeenCalled();
        expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
      },
    );
  });

  it('remove o arquivo do storage ao excluir anexo da CAT', async () => {
    const attachment = {
      id: 'attachment-1',
      file_name: 'evidencia-cat.pdf',
      file_key: 'cats/company-1/2026/03/file.pdf',
      file_type: 'application/pdf',
      category: 'geral' as const,
      uploaded_at: new Date('2026-03-19T10:00:00Z'),
      uploaded_by_id: 'user-1',
    };
    const cat = makeCat({ attachments: [attachment] });
    catsRepository.findOne.mockResolvedValue(cat);
    // A remoção também roda sob lock; a entity chega ao callback já hidratada.
    _lockedCatRow = cat as unknown as Record<string, unknown>;

    await service.removeAttachment(CAT_ID, attachment.id, 'user-1');

    expect(attachmentLockQueryBuilder.setLock).toHaveBeenCalledWith(
      'for_no_key_update',
    );
    expect(attachmentLockQueryBuilder.setOnLocked).toHaveBeenCalledWith(
      'nowait',
    );
    expect(catsRepository.save).toHaveBeenCalledTimes(1);
    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({ key: attachment.file_key }),
    );
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.UPDATE,
        entity: 'CAT',
        entityId: CAT_ID,
        companyId: COMPANY_ID,
        changes: expect.objectContaining({
          event: 'cat_attachment_removed',
          storageCleanup: 'requested',
        }) as unknown,
      }),
      { manager: expect.anything() as unknown },
    );
  });

  it('gera acesso ao anexo e registra auditoria de leitura', async () => {
    const attachment = {
      id: 'attachment-1',
      file_name: 'evidencia-cat.pdf',
      file_key: 'cats/company-1/2026/03/file.pdf',
      file_type: 'application/pdf',
      category: 'investigacao' as const,
      uploaded_at: new Date('2026-03-19T10:00:00Z'),
      uploaded_by_id: 'user-1',
    };
    catsRepository.findOne.mockResolvedValue(
      makeCat({
        attachments: [attachment],
      }),
    );

    const result = await service.getAttachmentAccess(
      CAT_ID,
      attachment.id,
      'viewer-1',
    );

    expect(result).toEqual({
      attachmentId: attachment.id,
      fileName: attachment.file_name,
      fileType: attachment.file_type,
      url: 'https://storage.example.test/cat-final.pdf',
    });
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.READ,
        entity: 'CAT',
        entityId: CAT_ID,
        companyId: COMPANY_ID,
      }),
    );
  });

  it('falha quando o anexo solicitado nao existe', async () => {
    catsRepository.findOne.mockResolvedValue(makeCat());

    await expect(
      service.getAttachmentAccess(CAT_ID, 'attachment-inexistente', 'viewer-1'),
    ).rejects.toThrow(
      new NotFoundException('Anexo não encontrado para esta CAT.'),
    );
  });

  it('retorna contrato explicito quando a CAT ainda nao possui PDF final governado', async () => {
    catsRepository.findOne.mockResolvedValue(
      makeCat({
        pdf_file_key: undefined,
      }),
    );

    await expect(service.getPdfAccess(CAT_ID)).resolves.toEqual({
      catId: CAT_ID,
      hasFinalPdf: false,
      availability: 'not_emitted',
      message:
        'A CAT ainda não possui PDF final emitido. Gere o documento final governado para habilitar download e envio oficial.',
      degraded: false,
      fileKey: null,
      folderPath: null,
      originalName: null,
      fileHash: null,
      documentCode: 'CAT-2026-11111111',
      url: null,
    });
  });

  it('nao localiza PDF de CAT fora do escopo de obra do usuario', async () => {
    useSiteScopedTenant(['site-1']);
    catsRepository.findOne.mockResolvedValue(null);

    await expect(service.getPdfAccess(CAT_ID)).rejects.toThrow(
      NotFoundException,
    );
    const [findOptions] = catsRepository.findOne.mock.calls[0] as [
      { where: { company_id: string; site_id: unknown } },
    ];

    expect(findOptions.where.company_id).toBe(COMPANY_ID);
    expect(findOptions.where.site_id).toBeDefined();
  });

  it('anexa PDF final governado quando a CAT esta fechada', async () => {
    catsRepository.findOne.mockResolvedValue(
      makeCat({
        status: 'fechada',
      }),
    );

    const file = {
      originalname: 'cat-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('pdf'),
    } as Express.Multer.File;

    const result = await service.attachPdf(CAT_ID, file, 'user-1');

    expect(documentStorageService.generateDocumentKey).toHaveBeenCalledWith(
      COMPANY_ID,
      'cats',
      CAT_ID,
      'cat-final.pdf',
      { folderSegments: ['sites', 'site-1'] },
    );
    expect(documentGovernanceService.registerFinalDocument).toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        catId: CAT_ID,
        hasFinalPdf: true,
        availability: 'ready',
        fileHash: 'hash-cat-pdf',
      }),
    );
  });

  it('recusa substituir PDF registrado antes de tocar no storage', async () => {
    catsRepository.findOne.mockResolvedValue(
      makeCat({ status: 'fechada', pdf_file_key: undefined }),
    );
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValueOnce(
      { id: 'registry-1', file_key: 'documents/company-1/cats/cat-final.pdf' },
    );
    const file = {
      originalname: 'cat-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('pdf-replacement'),
    } as Express.Multer.File;

    await expect(service.attachPdf(CAT_ID, file, 'user-1')).rejects.toThrow(
      'CAT já possui PDF final governado',
    );

    expect(
      documentStorageService.uploadFileWithCapability,
    ).not.toHaveBeenCalled();
    expect(
      documentGovernanceService.registerFinalDocument,
    ).not.toHaveBeenCalled();
  });

  it('bloqueia emissao de PDF final para CAT que ainda nao foi fechada', async () => {
    catsRepository.findOne.mockResolvedValue(
      makeCat({
        status: 'investigacao',
      }),
    );

    const file = {
      originalname: 'cat-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('pdf'),
    } as Express.Multer.File;

    await expect(service.attachPdf(CAT_ID, file, 'user-1')).rejects.toThrow(
      new BadRequestException(
        'A CAT precisa estar fechada antes da emissão do PDF final governado.',
      ),
    );
  });

  describe('auditoria gravada na mesma transação da mutação', () => {
    const captureTransactionManager = () => {
      const transaction = (
        catsRepository as unknown as { manager: { transaction: jest.Mock } }
      ).manager.transaction;
      const original = transaction.getMockImplementation() as (
        callback: (manager: unknown) => Promise<unknown>,
      ) => Promise<unknown>;
      const captured: { manager?: unknown } = {};
      transaction.mockImplementationOnce(
        (callback: (manager: unknown) => Promise<unknown>) =>
          original((manager) => {
            captured.manager = manager;
            return callback(manager);
          }),
      );
      return captured;
    };

    const auditCalls = () =>
      (auditService.log as jest.Mock).mock.calls as Array<
        [unknown, { manager?: unknown } | undefined]
      >;

    const expectAuditUsedManager = (captured: { manager?: unknown }) => {
      expect(auditCalls()).toHaveLength(1);
      expect(captured.manager).toBeDefined();
      expect(auditCalls()[0]?.[1]?.manager).toBe(captured.manager);
    };

    const failNextAudit = () =>
      (auditService.log as jest.Mock).mockRejectedValueOnce(
        new Error('audit insert failed'),
      );

    const pdfFile = {
      originalname: 'cat-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('pdf'),
    } as Express.Multer.File;

    const attachmentFixture = () => ({
      id: 'attachment-1',
      file_name: 'evidencia-cat.pdf',
      file_key: 'cats/company-1/2026/03/file.pdf',
      file_type: 'application/pdf',
      category: 'geral' as const,
      uploaded_at: new Date('2026-03-19T10:00:00Z'),
      uploaded_by_id: 'user-1',
    });

    it('create audita com o manager da transação', async () => {
      useSiteScopedTenant(['site-1']);
      (queryBuilder as unknown as { getCount: jest.Mock }).getCount = jest
        .fn()
        .mockResolvedValue(0);
      const captured = captureTransactionManager();

      await service.create(
        {
          numero: 'CAT-20260319-0100',
          data_ocorrencia: '2026-03-19T10:00:00.000Z',
          descricao: 'Descricao da CAT',
          site_id: 'site-1',
        },
        'user-1',
      );

      expectAuditUsedManager(captured);
    });

    it('startInvestigation audita com o manager da transação', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat());
      const captured = captureTransactionManager();

      await service.startInvestigation(
        CAT_ID,
        { investigacao_detalhes: 'Investigação iniciada' },
        'user-1',
      );

      expectAuditUsedManager(captured);
    });

    it('close audita com o manager da transação e propaga a falha da auditoria', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat());
      const captured = captureTransactionManager();

      await service.close(
        CAT_ID,
        { plano_acao_fechamento: 'Plano de ação' },
        'user-1',
      );
      expectAuditUsedManager(captured);

      catsRepository.findOne.mockResolvedValue(makeCat());
      failNextAudit();
      await expect(
        service.close(
          CAT_ID,
          { plano_acao_fechamento: 'Plano de ação' },
          'user-1',
        ),
      ).rejects.toThrow('audit insert failed');
    });

    it('update audita com o manager da transação', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat({ row_version: 4 }));
      _rowVersionLockRead = { id: CAT_ID, row_version: 4 };
      const captured = captureTransactionManager();

      await service.update(CAT_ID, { descricao: 'Nova descrição' }, 'user-1');

      expectAuditUsedManager(captured);
    });

    it('addAttachment audita na transação e remove o arquivo quando a auditoria falha', async () => {
      const cat = makeCat();
      catsRepository.findOne.mockResolvedValue(cat);
      _lockedCatRow = cat as unknown as Record<string, unknown>;
      const input = {
        fileBuffer: Buffer.from('conteudo-cat'),
        originalName: 'evidencia-cat.pdf',
        mimeType: 'application/pdf',
      };
      const captured = captureTransactionManager();

      await service.addAttachment(CAT_ID, input, 'user-1');
      expectAuditUsedManager(captured);
      expect(documentStorageService.deleteFile).not.toHaveBeenCalled();

      jest.clearAllMocks();
      _lockedCatRow = makeCat() as unknown as Record<string, unknown>;
      failNextAudit();
      await expect(
        service.addAttachment(CAT_ID, input, 'user-1'),
      ).rejects.toThrow('audit insert failed');
      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });

    it('removeAttachment preserva o arquivo no storage quando a auditoria falha', async () => {
      const attachment = attachmentFixture();
      const cat = makeCat({ attachments: [attachment] });
      catsRepository.findOne.mockResolvedValue(cat);
      _lockedCatRow = cat as unknown as Record<string, unknown>;
      failNextAudit();

      await expect(
        service.removeAttachment(CAT_ID, attachment.id, 'user-1'),
      ).rejects.toThrow('audit insert failed');

      expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
    });

    it('attachPdf audita dentro da transação do registro governado', async () => {
      catsRepository.findOne.mockResolvedValue(makeCat({ status: 'fechada' }));
      const registryManager = {
        getRepository: jest.fn(() => ({ update: jest.fn() })),
      };
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementationOnce(
        async (input: {
          persistEntityMetadata: (
            manager: unknown,
            hash: string,
          ) => Promise<void>;
        }) => {
          await input.persistEntityMetadata(registryManager, 'hash-cat-pdf');
          return {
            hash: 'hash-cat-pdf',
            registryEntry: {
              id: 'registry-1',
              document_code: 'CAT-2026-11111111',
            },
          };
        },
      );

      await service.attachPdf(CAT_ID, pdfFile, 'user-1');

      expect(auditCalls()).toHaveLength(1);
      expect(auditCalls()[0]?.[1]?.manager).toBe(registryManager);
      expect(auditCalls()[0]?.[0]).toMatchObject({
        changes: { event: 'cat_final_pdf_emitted', fileHash: 'hash-cat-pdf' },
      });
    });
  });

  describe('preservação de obra removida do catálogo', () => {
    it('update() mantém a obra removida já vinculada à CAT sem revalidar o catálogo', async () => {
      catsRepository.findOne.mockResolvedValue(
        makeCat({ site_id: 'site-removed', row_version: 4 }),
      );
      _rowVersionLockRead = { id: CAT_ID, row_version: 4 };

      const updated = await service.update(
        CAT_ID,
        { site_id: 'site-removed', descricao: 'Descrição revisada' },
        'user-1',
      );

      expect(updated.site_id).toBe('site-removed');
      expect(sitesRepository.exist).not.toHaveBeenCalled();
    });

    it('update() rejeita com 400 ao tentar mover a CAT para obra removida do catálogo', async () => {
      catsRepository.findOne.mockResolvedValue(
        makeCat({ site_id: 'site-1', row_version: 4 }),
      );
      _rowVersionLockRead = { id: CAT_ID, row_version: 4 };
      sitesRepository.exist.mockResolvedValueOnce(false);
      (sitesRepository as unknown as { findOne?: jest.Mock }).findOne = jest
        .fn()
        .mockResolvedValueOnce({
          id: 'site-removed',
          company_id: COMPANY_ID,
          deleted_at: new Date('2026-01-01T00:00:00.000Z'),
        });

      await expect(
        service.update(CAT_ID, { site_id: 'site-removed' }, 'user-1'),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
