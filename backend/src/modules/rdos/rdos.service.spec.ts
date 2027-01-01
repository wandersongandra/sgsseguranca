import { QueryFailedError, Repository } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RdosService } from './rdos.service';
import * as documentNumberRetry from '../../shared/utils/document-number-retry.util';
import { Rdo } from './entities/rdo.entity';
import { StaleEntityVersionException } from '../../shared/database/row-version.util';
import { CreateRdoDto } from './dto/create-rdo.dto';
import { UpdateRdoDto } from './dto/update-rdo.dto';
import { TenantService } from '../../shared/tenant/tenant.service';
import type { MailService } from '../../infra/mail/mail.service';
import type { DocumentStorageService } from '../../shared/services/document-storage.service';
import { markAuthorizedStorageReference } from '../../shared/storage/storage-object-reference';
import type { StorageObjectReference } from '../../shared/storage/storage-object-reference';
import type { DocumentGovernanceService } from '../document-registry/document-governance.service';
import type { DocumentRegistryService } from '../document-registry/document-registry.service';
import type { DocumentBundleService } from '../../shared/services/document-bundle.service';
import { Site } from '../sites/entities/site.entity';
import { User } from '../users/entities/user.entity';
import type { RdoAuditService } from './rdo-audit.service';
import type { ForensicTrailService } from '../forensic-trail/forensic-trail.service';
import { FORENSIC_EVENT_TYPES } from '../forensic-trail/forensic-trail.constants';
import type { AppendForensicTrailEventInput } from '../forensic-trail/forensic-trail.service';
import type { SignatureTimestampService } from '../../shared/services/signature-timestamp.service';
import type { DocumentVideosService } from '../document-videos/document-videos.service';

const COMPANY_ID = 'company-1';
const RDO_ID = '11111111-2222-3333-4444-555555555555';
const RDO_ACTIVITY_PHOTO_REF_PREFIX = 'gst:rdo-activity-photo:';

function buildActivityPhotoReference(
  fileKey: string,
  originalName = 'foto.jpg',
) {
  return `${RDO_ACTIVITY_PHOTO_REF_PREFIX}${Buffer.from(
    JSON.stringify({
      v: 1,
      kind: 'governed-storage',
      scope: 'activity',
      fileKey,
      originalName,
      mimeType: 'image/jpeg',
      uploadedAt: '2026-03-16T10:00:00.000Z',
      sizeBytes: 2048,
    }),
    'utf8',
  ).toString('base64url')}`;
}

function makeRdo(overrides: Partial<Rdo> = {}): Rdo {
  return {
    id: RDO_ID,
    numero: 'RDO-202603-001',
    data: new Date('2026-03-16'),
    status: 'rascunho',
    company_id: COMPANY_ID,
    houve_acidente: false,
    houve_paralisacao: false,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  } as Rdo;
}

const getFirstCreateArg = (
  createMock: jest.Mock,
): Partial<Rdo> & { company_id?: string } => {
  const firstCall = createMock.mock.calls[0] as [Partial<Rdo>] | undefined;

  if (!firstCall) {
    throw new Error('repository.create não foi chamado.');
  }

  return firstCall[0];
};

describe('RdosService', () => {
  let service: RdosService;
  let _lockedRdoRow: Record<string, unknown> | null = null;
  /** Linha devolvida pela leitura com lock de `row_version` (o guard do F20). */
  let _rowVersionLockRead: Record<string, unknown> | null = { id: 'rdo-1' };
  /** Erro que o `save` do repositório transacional deve lançar (create). */
  let _transactionSaveError: Error | null = null;
  let lastTransactionRepo:
    | {
        save: jest.Mock;
        findOne: jest.Mock;
        update: jest.Mock;
        softDelete: jest.Mock;
      }
    | undefined;
  let repository: {
    findOne: jest.Mock;
    find: jest.Mock;
    save: jest.Mock;
    count: jest.Mock;
    create: jest.Mock;
    remove: jest.Mock;
    softDelete: jest.Mock;
    createQueryBuilder: jest.Mock;
    manager: {
      getRepository: jest.Mock;
      transaction: jest.Mock;
      connection: { createQueryRunner: jest.Mock };
    };
  };
  let tenantService: Pick<TenantService, 'getTenantId' | 'getContext' | 'run'>;
  let mailService: Pick<
    MailService,
    'sendMail' | 'sendMailSimple' | 'sendStoredDocument'
  >;
  let mailQueue: { add: jest.Mock };
  let documentStorageService: Pick<
    DocumentStorageService,
    | 'uploadFile'
    | 'uploadFileWithCapability'
    | 'createReference'
    | 'resolveExistingReference'
    | 'referenceForExistingObject'
    | 'getSignedUrl'
    | 'downloadFileBuffer'
    | 'deleteFile'
    | 'generateDocumentKey'
  >;
  let documentGovernanceService: Pick<
    DocumentGovernanceService,
    | 'getFinalDocumentCode'
    | 'syncFinalDocumentMetadata'
    | 'registerFinalDocument'
    | 'listFinalDocuments'
    | 'getModuleWeeklyBundle'
    | 'removeFinalDocumentReference'
  >;
  let documentRegistryService: Pick<DocumentRegistryService, 'findByDocument'>;
  let documentBundleService: Pick<
    DocumentBundleService,
    'buildWeeklyPdfBundle'
  >;
  let rdoAuditService: Pick<
    RdoAuditService,
    | 'recordCancellation'
    | 'recordEvent'
    | 'getEventsForRdo'
    | 'recordStatusChange'
    | 'recordPdfGenerated'
    | 'recordSignature'
  >;
  let forensicTrailService: Pick<ForensicTrailService, 'append'>;
  let signatureTimestampService: Pick<
    SignatureTimestampService,
    'issueFromHash'
  >;
  let documentVideosService: Pick<
    DocumentVideosService,
    'listByDocument' | 'uploadForDocument' | 'getAccess' | 'removeFromDocument'
  >;
  let publicValidationGrantService: { issueToken: jest.Mock };
  let siteScopedRepository: { findOne: jest.Mock };
  let userScopedRepository: { exist: jest.Mock };

  beforeEach(() => {
    _lockedRdoRow = null;
    _rowVersionLockRead = { id: RDO_ID };
    _transactionSaveError = null;
    lastTransactionRepo = undefined;
    const defaultQb = {
      withDeleted: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      setQueryRunner: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ max: null }),
      getRawMany: jest.fn().mockResolvedValue([]),
      getCount: jest.fn().mockResolvedValue(0),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      getMany: jest.fn().mockResolvedValue([]),
    };
    repository = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn((input) => Promise.resolve(input as Rdo)),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((input) => ({ ...input }) as Rdo),
      remove: jest.fn().mockResolvedValue(undefined),
      softDelete: jest.fn().mockResolvedValue(undefined),
      createQueryBuilder: jest.fn().mockReturnValue(defaultQb),
      manager: {
        getRepository: jest.fn((entity) => {
          if (entity === Site) {
            return siteScopedRepository;
          }

          if (entity === User) {
            return userScopedRepository;
          }

          throw new Error(`Repository não mapeado no teste: ${String(entity)}`);
        }),
        transaction: jest.fn((fn: (m: unknown) => unknown) => {
          const lockedRow = _lockedRdoRow;
          const innerRepo = {
            create: jest.fn((data: unknown) => data as Rdo),
            save: jest.fn((data: unknown) =>
              _transactionSaveError
                ? Promise.reject(_transactionSaveError)
                : Promise.resolve({
                    id: RDO_ID,
                    company_id: COMPANY_ID,
                    ...(data as object),
                  } as Rdo),
            ),
            update: jest.fn().mockResolvedValue(undefined),
            softDelete: jest.fn().mockResolvedValue(undefined),
            findOne: jest.fn(() => Promise.resolve(_rowVersionLockRead)),
          };
          lastTransactionRepo = innerRepo;
          const innerManager = {
            query: jest.fn().mockResolvedValue(lockedRow ? [lockedRow] : []),
            getRepository: jest.fn((entity: unknown) => {
              if (entity === Rdo) return innerRepo;
              if (entity === Site) return siteScopedRepository;
              if (entity === User) return userScopedRepository;
              throw new Error(
                `Repository transacional não mapeado no teste: ${String(entity)}`,
              );
            }),
          };
          return fn(innerManager);
        }),
        connection: {
          createQueryRunner: jest.fn().mockReturnValue({
            connect: jest.fn().mockResolvedValue(undefined),
            release: jest.fn().mockResolvedValue(undefined),
          }),
        },
      },
    };
    siteScopedRepository = {
      findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
    };
    userScopedRepository = {
      exist: jest.fn().mockResolvedValue(true),
    };
    tenantService = {
      getTenantId: jest.fn(() => COMPANY_ID),
      getContext: jest.fn(() => ({
        companyId: COMPANY_ID,
        siteId: undefined,
        siteScope: 'all',
        isSuperAdmin: false,
      })),
      run: jest.fn((_context, callback) => callback()) as TenantService['run'],
    };
    mailService = {
      sendMail: jest.fn().mockResolvedValue(undefined),
      sendMailSimple: jest.fn().mockResolvedValue(undefined),
      sendStoredDocument: jest.fn().mockResolvedValue({
        success: true,
        message: 'Documento final governado enviado.',
        deliveryMode: 'sent',
        artifactType: 'governed_final_pdf',
        isOfficial: true,
        fallbackUsed: false,
      }),
    };
    mailQueue = {
      add: jest.fn().mockResolvedValue(undefined),
    };
    documentStorageService = {
      createReference: jest.fn(
        (reference: StorageObjectReference) => reference,
      ),
      referenceForExistingObject: jest.fn((key: string, owner, purpose) => ({
        tenantId: COMPANY_ID,
        key,
        owner,
        purpose,
      })),
      uploadFile: jest.fn().mockResolvedValue(undefined),
      uploadFileWithCapability: jest.fn((reference: StorageObjectReference) =>
        Promise.resolve(markAuthorizedStorageReference(reference)),
      ),
      resolveExistingReference: jest.fn((reference: StorageObjectReference) =>
        Promise.resolve(markAuthorizedStorageReference(reference)),
      ),
      getSignedUrl: jest.fn().mockResolvedValue('https://storage.test/rdo.pdf'),
      downloadFileBuffer: jest.fn().mockResolvedValue(Buffer.from('%PDF-rdo')),
      deleteFile: jest.fn().mockResolvedValue(undefined),
      generateDocumentKey: jest
        .fn()
        .mockReturnValue(
          'documents/company-1/rdos/11111111-2222-3333-4444-555555555555/rdo.pdf',
        ),
    };
    documentGovernanceService = {
      getFinalDocumentCode: jest.fn().mockResolvedValue(null),
      syncFinalDocumentMetadata: jest
        .fn()
        .mockResolvedValue({ id: 'registry-1' }),
      registerFinalDocument: jest.fn().mockResolvedValue({
        hash: 'hash-rdo',
        registryEntry: { id: 'registry-1' },
      }),
      listFinalDocuments: jest.fn().mockResolvedValue([]),
      getModuleWeeklyBundle: jest.fn().mockResolvedValue({
        buffer: Buffer.from('%PDF-bundle'),
        fileName: 'rdo-bundle.pdf',
      }),
      removeFinalDocumentReference: jest.fn().mockResolvedValue(undefined),
    };
    documentRegistryService = {
      findByDocument: jest.fn().mockResolvedValue(null),
    };
    documentBundleService = {
      buildWeeklyPdfBundle: jest.fn(),
    };
    rdoAuditService = {
      recordCancellation: jest.fn().mockResolvedValue(undefined),
      recordEvent: jest.fn().mockResolvedValue(undefined),
      getEventsForRdo: jest.fn().mockResolvedValue([
        {
          id: 'event-1',
          event_type: 'SIGNED',
          user_id: 'user-1',
          created_at: new Date('2026-03-16T12:00:00Z'),
          details: { signatureType: 'responsavel' },
        },
      ]),
      recordStatusChange: jest.fn().mockResolvedValue(undefined),
      recordPdfGenerated: jest.fn().mockResolvedValue(undefined),
      recordSignature: jest.fn().mockResolvedValue(undefined),
    };
    forensicTrailService = {
      append: jest.fn().mockResolvedValue(undefined),
    };
    signatureTimestampService = {
      issueFromHash: jest.fn((signatureHash: string, issuedAt?: string) => ({
        signature_hash: signatureHash,
        timestamp_token: `token.${signatureHash}`,
        timestamp_authority: 'internal-hmac-v1',
        timestamp_issued_at: issuedAt || '2026-03-16T12:00:00.000Z',
        timestamp_token_version: 'v1',
        signature_key_id: 'legacy-v1',
      })),
    };
    documentVideosService = {
      listByDocument: jest.fn(() => Promise.resolve([])),
      uploadForDocument: jest.fn(),
      getAccess: jest.fn(),
      removeFromDocument: jest.fn(),
    };

    publicValidationGrantService = {
      issueToken: jest.fn().mockResolvedValue('token-mock'),
    };

    service = new RdosService(
      repository as unknown as Repository<Rdo>,
      tenantService as TenantService,
      mailService as MailService,
      mailQueue as unknown as import('bullmq').Queue,
      documentStorageService as DocumentStorageService,
      documentGovernanceService as DocumentGovernanceService,
      documentRegistryService as DocumentRegistryService,
      documentBundleService as unknown as DocumentBundleService,
      rdoAuditService as RdoAuditService,
      forensicTrailService as ForensicTrailService,
      signatureTimestampService as SignatureTimestampService,
      documentVideosService as DocumentVideosService,
      publicValidationGrantService as unknown as import('../../shared/services/public-validation-grant.service').PublicValidationGrantService,
    );
  });

  afterEach(() => jest.clearAllMocks());

  // ─── create ──────────────────────────────────────────────────────────────────

  it('cria RDO com numero gerado automaticamente', async () => {
    repository.createQueryBuilder.mockReturnValueOnce({
      withDeleted: jest.fn().mockReturnThis(),
      setQueryRunner: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([{ numero: 'RDO-202603-002' }]),
    });
    const dto: CreateRdoDto = {
      data: '2026-03-16',
      status: 'rascunho',
    };
    const result = await service.create(dto);
    expect(result.numero).toMatch(/^RDO-\d{6}-0003$/);
    expect(lastTransactionRepo?.save).toHaveBeenCalled();
  });

  it('usa o código ISO da data documental na validação pública', async () => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(
        makeRdo({ data: new Date('2027-01-01T00:00:00.000Z') }),
      );

    await expect(service.getValidationContext(RDO_ID)).resolves.toMatchObject({
      documentCode: 'RDO-2026-53-11111111',
    });
  });

  it('mantém a coluna DATE de segunda-feira na semana ISO correta', async () => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(
        makeRdo({ data: new Date('2027-01-04T00:00:00.000Z') }),
      );

    await expect(service.getValidationContext(RDO_ID)).resolves.toMatchObject({
      documentCode: 'RDO-2027-01-11111111',
    });
  });

  it('preserva o código documental RDO já gravado no registry', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(makeRdo());
    jest
      .mocked(documentGovernanceService.getFinalDocumentCode)
      .mockResolvedValueOnce('RDO-LEGACY-DO-NOT-REWRITE');

    await expect(service.getValidationContext(RDO_ID)).resolves.toMatchObject({
      documentCode: 'RDO-LEGACY-DO-NOT-REWRITE',
    });
  });

  it('recalcula o número com pausas e devolve conflito só depois de esgotar as tentativas', async () => {
    const waitBeforeRetry = jest
      .spyOn(documentNumberRetry, 'waitBeforeDocumentNumberRetry')
      .mockResolvedValue(undefined);
    _transactionSaveError = new QueryFailedError('INSERT', [], {
      code: '23505',
      constraint: 'UQ_rdos_company_numero',
    } as never);

    try {
      await expect(
        service.create({
          data: '2026-03-16',
        }),
      ).rejects.toThrow(
        'Não foi possível gerar um número único para o RDO agora. Tente novamente.',
      );
      expect(waitBeforeRetry).toHaveBeenCalledTimes(
        documentNumberRetry.DOCUMENT_NUMBER_MAX_ATTEMPTS - 1,
      );
    } finally {
      waitBeforeRetry.mockRestore();
    }
  });

  it('usa company_id do tenant quando o DTO nao fornece', async () => {
    repository.count.mockResolvedValue(0);
    const dto: CreateRdoDto = { data: '2026-03-16' };
    await service.create(dto);
    const createdArg = getFirstCreateArg(repository.create);
    expect(createdArg.company_id).toBe(COMPANY_ID);
  });

  it('rejeita company_id recebido no create antes de persistir', async () => {
    await expect(
      service.create({
        data: '2026-03-16',
        company_id: COMPANY_ID,
      } as never),
    ).rejects.toMatchObject({ status: 400 });

    expect(repository.create).not.toHaveBeenCalled();
  });

  it('rejeita create quando o site nao pertence a empresa atual', async () => {
    siteScopedRepository.findOne.mockResolvedValue(null);

    await expect(
      service.create({
        data: '2026-03-16',
        site_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  describe('obra do RDO conforme o escopo do usuário', () => {
    const FIRST_SITE = 'aaaaaaaa-0000-4000-8000-000000000001';
    const SECOND_SITE = 'aaaaaaaa-0000-4000-8000-000000000002';
    const asSiteUser = () =>
      (tenantService.getContext as jest.Mock).mockReturnValue({
        companyId: COMPANY_ID,
        userId: 'tst-1',
        siteId: FIRST_SITE,
        siteIds: [FIRST_SITE, SECOND_SITE],
        siteScope: 'single',
        isSuperAdmin: false,
      });

    it.each([
      ['omitida', undefined],
      ['nula', null],
    ])(
      'preenche a obra do usuário restrito quando ela vem %s',
      async (_label, siteId) => {
        asSiteUser();

        await service.create({
          data: '2026-03-16',
          site_id: siteId as unknown as string,
        });

        expect(getFirstCreateArg(repository.create).site_id).toBe(FIRST_SITE);
      },
    );

    it('mantém outra obra autorizada escolhida pelo usuário', async () => {
      asSiteUser();

      await service.create({ data: '2026-03-16', site_id: SECOND_SITE });

      expect(getFirstCreateArg(repository.create).site_id).toBe(SECOND_SITE);
    });

    it('recusa obra fora do escopo do usuário, sem gravar', async () => {
      asSiteUser();

      await expect(
        service.create({
          data: '2026-03-16',
          site_id: 'aaaaaaaa-0000-4000-8000-000000000009',
        }),
      ).rejects.toThrow('Obra fora do escopo do usuário atual.');
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('recusa levar o RDO para uma obra fora do escopo na edição', async () => {
      asSiteUser();
      repository.findOne.mockResolvedValue(
        makeRdo({ site_id: FIRST_SITE } as Partial<Rdo>),
      );

      await expect(
        service.update('rdo-1', {
          site_id: 'aaaaaaaa-0000-4000-8000-000000000009',
        }),
      ).rejects.toThrow('Obra fora do escopo do usuário atual.');
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('não inventa obra para quem tem acesso à empresa inteira', async () => {
      await service.create({ data: '2026-03-16' });

      expect(getFirstCreateArg(repository.create).site_id).toBeUndefined();
    });
  });

  it('bloqueia create com status diferente de rascunho', async () => {
    await expect(
      service.create({
        data: '2026-03-16',
        status: 'aprovado',
      }),
    ).rejects.toThrow(
      'O status do RDO é controlado pelo fluxo formal de tramitação.',
    );
  });

  // ─── findPaginated ───────────────────────────────────────────────────────────

  it('rejeita filtro paginado com status inválido', async () => {
    await expect(
      service.findPaginated({ status: 'encerrado' as never }),
    ).rejects.toThrow('Status de filtro do RDO inválido.');
  });

  it('rejeita filtro paginado com data inicial inválida', async () => {
    await expect(
      service.findPaginated({ data_inicio: '2026-02-30' }),
    ).rejects.toThrow(
      'A data inicial do filtro deve ser uma data válida no formato YYYY-MM-DD.',
    );
  });

  it('rejeita filtro paginado com intervalo invertido', async () => {
    await expect(
      service.findPaginated({
        data_inicio: '2026-03-31',
        data_fim: '2026-03-01',
      }),
    ).rejects.toThrow('O período informado para consulta de RDO é inválido.');
  });

  it('pagina RDOs usando consulta estreita de ids e carrega relacoes sob demanda', async () => {
    const first = makeRdo({ id: 'rdo-1', numero: 'RDO-001' });
    const second = makeRdo({ id: 'rdo-2', numero: 'RDO-002' });
    const qb = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawMany: jest
        .fn()
        .mockResolvedValue([{ id: second.id }, { id: first.id }]),
      getCount: jest.fn().mockResolvedValue(2),
    };
    repository.createQueryBuilder.mockReturnValue(qb);
    repository.find.mockResolvedValue([first, second]);

    const result = await service.findPaginated({ page: 1, limit: 2 });

    expect(result.total).toBe(2);
    expect(result.data.map((item) => item.id)).toEqual([second.id, first.id]);
    // Regressão GDPR: RDOs soft-deletados não podem contar no total nem
    // criar buracos na página. É o primeiro clause do applyFindPaginatedFilters,
    // então entra via .where().
    expect(qb.where).toHaveBeenCalledWith('rdo.deleted_at IS NULL', {});
    expect(repository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        relations: ['site', 'responsavel'],
      }),
    );
    expect(qb.getRawMany).toHaveBeenCalled();
    expect(qb.getCount).toHaveBeenCalled();
  });

  it('aplica busca server-side por numero, obra e responsavel', async () => {
    const qb = {
      select: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([{ id: RDO_ID }]),
      getCount: jest.fn().mockResolvedValue(1),
    };
    repository.createQueryBuilder.mockReturnValue(qb);
    repository.find.mockResolvedValue([makeRdo()]);

    await service.findPaginated({ search: 'Central' });

    expect(qb.leftJoin).toHaveBeenCalledWith('rdo.site', 'site');
    expect(qb.leftJoin).toHaveBeenCalledWith('rdo.responsavel', 'responsavel');
    expect(qb.andWhere).toHaveBeenCalledWith(
      "(rdo.numero ILIKE :search ESCAPE '\\\\' OR site.nome ILIKE :search ESCAPE '\\\\' OR responsavel.nome ILIKE :search ESCAPE '\\\\')",
      expect.objectContaining({ search: '%Central%' }),
    );
  });

  it('rejeita search malformado em vez de cair em 500', async () => {
    const qb = {
      select: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([{ id: RDO_ID }]),
      getCount: jest.fn().mockResolvedValue(1),
    };
    repository.createQueryBuilder.mockReturnValue(qb);

    await expect(
      service.findPaginated({
        search: ['forged'] as unknown as string,
      }),
    ).rejects.toThrow();

    expect(qb.getRawMany).not.toHaveBeenCalled();
    expect(qb.getCount).not.toHaveBeenCalled();
  });

  // ─── findOne ─────────────────────────────────────────────────────────────────

  it('retorna RDO existente pelo ID', async () => {
    const rdo = makeRdo();
    repository.findOne.mockResolvedValue(rdo);
    await expect(service.findOne(RDO_ID)).resolves.toEqual(rdo);
  });

  it('lanca NotFoundException quando RDO nao existe', async () => {
    repository.findOne.mockResolvedValue(null);
    await expect(service.findOne('inexistente')).rejects.toThrow(
      NotFoundException,
    );
  });

  // ─── update ──────────────────────────────────────────────────────────────────

  it('atualiza campos do RDO', async () => {
    const rdo = makeRdo();
    repository.findOne.mockResolvedValue(rdo);
    const dto: UpdateRdoDto = {
      observacoes: 'Atualizado',
    };
    const result = await service.update(RDO_ID, dto);
    expect(result.observacoes).toBe('Atualizado');
    // A gravação agora é transacional (sob lock), não um `save` solto.
    expect(lastTransactionRepo?.save).toHaveBeenCalled();
  });

  describe('update — conferência de row_version (F20)', () => {
    it('trava a linha (FOR UPDATE, só id e row_version) antes de gravar', async () => {
      repository.findOne.mockResolvedValue(makeRdo({ row_version: 4 }));
      _rowVersionLockRead = { id: RDO_ID, row_version: 4 };

      await service.update(RDO_ID, { observacoes: 'Atualizado' });

      expect(lastTransactionRepo?.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: RDO_ID },
          select: { id: true, row_version: true },
          lock: { mode: 'pessimistic_write' },
        }),
      );
      expect(lastTransactionRepo?.save).toHaveBeenCalledTimes(1);
    });

    it('409 e nada gravado quando outra requisição alterou o RDO depois da leitura', async () => {
      // Lido na versão 4; quando esta edição vai gravar, a linha já está na 5
      // (por exemplo, um upload de PDF/assinatura confirmado nesse meio-tempo).
      repository.findOne.mockResolvedValue(makeRdo({ row_version: 4 }));
      _rowVersionLockRead = { id: RDO_ID, row_version: 5 };

      await expect(
        service.update(RDO_ID, { observacoes: 'Atualizado' }),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);

      expect(lastTransactionRepo?.save).not.toHaveBeenCalled();
      expect(rdoAuditService.recordEvent).not.toHaveBeenCalled();
    });

    it('RDO excluído nesse meio-tempo também é conflito', async () => {
      repository.findOne.mockResolvedValue(makeRdo({ row_version: 4 }));
      _rowVersionLockRead = null;

      await expect(
        service.update(RDO_ID, { observacoes: 'Atualizado' }),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
    });

    it('um payload com row_version não engana a conferência (a versão é capturada antes)', async () => {
      repository.findOne.mockResolvedValue(makeRdo({ row_version: 4 }));
      _rowVersionLockRead = { id: RDO_ID, row_version: 5 };

      await expect(
        service.update(RDO_ID, {
          observacoes: 'Atualizado',
          row_version: 5,
        } as unknown as UpdateRdoDto),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
    });
  });

  describe.each([
    {
      name: 'updateStatus',
      rdo: () => makeRdo({ status: 'rascunho', row_version: 4 }),
      run: (service: RdosService) => service.updateStatus(RDO_ID, 'enviado'),
      sideEffects: () => [rdoAuditService.recordStatusChange],
    },
    {
      name: 'cancel',
      rdo: () => makeRdo({ status: 'enviado', row_version: 4 }),
      run: (service: RdosService) => service.cancel(RDO_ID, 'Motivo'),
      sideEffects: () => [
        forensicTrailService.append,
        rdoAuditService.recordCancellation,
      ],
    },
    {
      name: 'sign',
      rdo: () => makeRdo({ status: 'enviado', row_version: 4 }),
      run: (service: RdosService) =>
        service.sign(RDO_ID, {
          tipo: 'responsavel',
          nome: 'João Silva',
          cpf: '12345678900',
        }),
      sideEffects: () => [
        forensicTrailService.append,
        rdoAuditService.recordSignature,
      ],
    },
  ])('$name — conferência de row_version', ({ rdo, run, sideEffects }) => {
    it('trava a linha e confere a versão antes de gravar', async () => {
      repository.findOne.mockResolvedValue(rdo());
      _rowVersionLockRead = { id: RDO_ID, row_version: 4 };

      await run(service);

      expect(lastTransactionRepo?.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: RDO_ID },
          select: { id: true, row_version: true },
          lock: { mode: 'pessimistic_write' },
        }),
      );
      expect(lastTransactionRepo?.save).toHaveBeenCalledTimes(1);
    });

    it('409 e nada gravado nem registrado quando outra operação confirmou depois da leitura', async () => {
      // Ex.: uma edição que invalidou as assinaturas, ou a assinatura do outro
      // papel, confirmada entre a leitura e esta gravação.
      repository.findOne.mockResolvedValue(rdo());
      _rowVersionLockRead = { id: RDO_ID, row_version: 5 };

      await expect(run(service)).rejects.toBeInstanceOf(
        StaleEntityVersionException,
      );

      expect(lastTransactionRepo?.save).not.toHaveBeenCalled();
      for (const effect of sideEffects()) {
        expect(effect).not.toHaveBeenCalled();
      }
    });

    it('RDO excluído nesse meio-tempo também é conflito', async () => {
      repository.findOne.mockResolvedValue(rdo());
      _rowVersionLockRead = null;

      await expect(run(service)).rejects.toBeInstanceOf(
        StaleEntityVersionException,
      );
      expect(lastTransactionRepo?.save).not.toHaveBeenCalled();
    });
  });

  describe('evento de auditoria gravado na mesma transação da mutação', () => {
    const failAudit = (method: keyof typeof rdoAuditService) =>
      (rdoAuditService[method] as jest.Mock).mockRejectedValueOnce(
        new Error('audit insert failed'),
      );

    const lastAuditOptions = (method: keyof typeof rdoAuditService) => {
      const calls = (rdoAuditService[method] as jest.Mock).mock
        .calls as unknown[][];
      return calls[calls.length - 1]?.at(-1) as { manager?: unknown };
    };

    it('create audita na transação e não responde sucesso se a auditoria falhar', async () => {
      await service.create({ data: '2026-03-16' });
      expect(lastAuditOptions('recordEvent').manager).toBeDefined();

      failAudit('recordEvent');
      await expect(service.create({ data: '2026-03-16' })).rejects.toThrow(
        'audit insert failed',
      );
    });

    it('update propaga a falha da auditoria', async () => {
      repository.findOne.mockResolvedValue(makeRdo());
      failAudit('recordEvent');

      await expect(
        service.update(RDO_ID, { observacoes: 'Atualizado' }),
      ).rejects.toThrow('audit insert failed');
    });

    it('updateStatus propaga a falha da auditoria', async () => {
      repository.findOne.mockResolvedValue(makeRdo({ status: 'rascunho' }));
      failAudit('recordStatusChange');

      await expect(service.updateStatus(RDO_ID, 'enviado')).rejects.toThrow(
        'audit insert failed',
      );
    });

    it('cancel propaga a falha da auditoria', async () => {
      repository.findOne.mockResolvedValue(makeRdo({ status: 'enviado' }));
      failAudit('recordCancellation');

      await expect(service.cancel(RDO_ID, 'Motivo')).rejects.toThrow(
        'audit insert failed',
      );
    });

    it('sign propaga a falha da auditoria', async () => {
      repository.findOne.mockResolvedValue(makeRdo({ status: 'enviado' }));
      failAudit('recordSignature');

      await expect(
        service.sign(RDO_ID, {
          tipo: 'responsavel',
          nome: 'João Silva',
          cpf: '12345678900',
        }),
      ).rejects.toThrow('audit insert failed');
    });

    it('anexar foto remove o arquivo enviado quando a auditoria falha', async () => {
      const rdoData = makeRdo({
        status: 'enviado',
        servicos_executados: [
          { descricao: 'Concretagem', percentual_concluido: 50, fotos: [] },
        ],
      });
      repository.findOne.mockResolvedValue(rdoData);
      _lockedRdoRow = rdoData as unknown as Record<string, unknown>;
      failAudit('recordEvent');

      await expect(
        service.attachActivityPhoto(
          RDO_ID,
          0,
          Buffer.from('fake-image'),
          'atividade.jpg',
          'image/jpeg',
        ),
      ).rejects.toThrow('audit insert failed');

      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });

    it('remover foto preserva o arquivo no storage quando a auditoria falha', async () => {
      const rdoData = makeRdo({
        status: 'enviado',
        servicos_executados: [
          {
            descricao: 'Concretagem',
            percentual_concluido: 50,
            fotos: [
              buildActivityPhotoReference(
                'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg',
              ),
            ],
          },
        ],
      });
      repository.findOne.mockResolvedValue(rdoData);
      _lockedRdoRow = rdoData as unknown as Record<string, unknown>;
      failAudit('recordEvent');

      await expect(service.removeActivityPhoto(RDO_ID, 0, 0)).rejects.toThrow(
        'audit insert failed',
      );

      expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
    });

    it('savePdf audita dentro da transação do registro governado', async () => {
      repository.findOne.mockResolvedValue(
        makeRdo({
          status: 'aprovado',
          assinatura_responsavel: '{"nome":"Resp"}',
          assinatura_engenheiro: '{"nome":"Eng"}',
        }),
      );
      const registryManager = { id: 'registry-transaction-manager' };
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementationOnce(
        async (input: {
          persistEntityMetadata: (manager: unknown) => Promise<void>;
        }) => {
          await input.persistEntityMetadata({
            getRepository: () => ({
              update: jest.fn().mockResolvedValue({ affected: 1 }),
              findOne: jest.fn().mockResolvedValue({ id: RDO_ID }),
            }),
            ...registryManager,
          });
          return { hash: 'h', registryEntry: { id: 'r' } };
        },
      );

      await service.savePdf(RDO_ID, {
        originalname: 'rdo.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('%PDF-rdo'),
      } as Express.Multer.File);

      expect(lastAuditOptions('recordPdfGenerated').manager).toMatchObject(
        registryManager,
      );
    });
  });

  describe('savePdf — conferência de row_version', () => {
    const approvedRdo = () =>
      makeRdo({
        status: 'aprovado',
        row_version: 4,
        assinatura_responsavel: '{"nome":"Resp"}',
        assinatura_engenheiro: '{"nome":"Eng"}',
      });
    const pdf = {
      originalname: 'rdo.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-rdo'),
    } as Express.Multer.File;

    /** Executa o `persistEntityMetadata` com um manager cuja linha está na versão dada. */
    const governanceRuns = (lockedRowVersion: number | null, affected = 1) => {
      const update = jest.fn().mockResolvedValue({ affected });
      const findOne = jest.fn().mockResolvedValue(
        lockedRowVersion === null
          ? null
          : {
              id: RDO_ID,
              row_version: lockedRowVersion,
            },
      );
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementationOnce(
        async (input: {
          persistEntityMetadata: (manager: unknown) => Promise<void>;
        }) => {
          await input.persistEntityMetadata({
            getRepository: () => ({ update, findOne }),
          });
          return { hash: 'h', registryEntry: { id: 'r' } };
        },
      );
      return { update, findOne };
    };

    it('trava a linha e confere a versão antes de vincular o PDF', async () => {
      repository.findOne.mockResolvedValue(approvedRdo());
      const { update, findOne } = governanceRuns(4);

      await service.savePdf(RDO_ID, pdf);

      expect(findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: RDO_ID },
          select: { id: true, row_version: true },
          lock: { mode: 'pessimistic_write' },
        }),
      );
      expect(update).toHaveBeenCalledTimes(1);
      expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
    });

    it('409, nada vinculado e arquivo enviado removido quando o RDO mudou depois da leitura', async () => {
      // Ex.: uma edição que invalidou as assinaturas, um cancelamento ou outro
      // savePdf confirmado entre a leitura e o registro governado.
      repository.findOne.mockResolvedValue(approvedRdo());
      const { update } = governanceRuns(5);

      await expect(service.savePdf(RDO_ID, pdf)).rejects.toBeInstanceOf(
        StaleEntityVersionException,
      );

      expect(update).not.toHaveBeenCalled();
      expect(rdoAuditService.recordPdfGenerated).not.toHaveBeenCalled();
      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });

    it('RDO excluído nesse meio-tempo também é conflito', async () => {
      repository.findOne.mockResolvedValue(approvedRdo());
      const { update } = governanceRuns(null);

      await expect(service.savePdf(RDO_ID, pdf)).rejects.toBeInstanceOf(
        StaleEntityVersionException,
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('409 e limpa o storage quando o update condicional detecta PDF concorrente (affected = 0)', async () => {
      repository.findOne.mockResolvedValue(approvedRdo());
      const { update } = governanceRuns(4, 0);

      await expect(service.savePdf(RDO_ID, pdf)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(update).toHaveBeenCalledTimes(1);
      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });
  });

  it('rejeita update quando o responsavel nao pertence a empresa atual', async () => {
    const rdo = makeRdo({ responsavel_id: 'resp-atual' });
    repository.findOne.mockResolvedValue(rdo);
    userScopedRepository.exist.mockResolvedValue(false);

    await expect(
      service.update(RDO_ID, {
        responsavel_id: 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff',
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('bloqueia troca de company_id pelo endpoint generico', async () => {
    repository.findOne.mockResolvedValue(makeRdo());

    await expect(
      service.update(RDO_ID, {
        company_id: 'company-2',
      } as unknown as UpdateRdoDto),
    ).rejects.toThrow(
      'O company_id do RDO não pode ser alterado pelo endpoint genérico.',
    );
  });

  it('exige motivo quando o RDO registra paralisação', async () => {
    repository.findOne.mockResolvedValue(makeRdo());

    await expect(
      service.update(RDO_ID, {
        houve_paralisacao: true,
        motivo_paralisacao: '   ',
      }),
    ).rejects.toThrow(
      'Informe o motivo da paralisação quando o RDO registrar paralisação.',
    );
  });

  it('remove arquivos órfãos quando fotos de atividade saem do payload no update', async () => {
    const oldPhotoRef = buildActivityPhotoReference(
      'documents/company-1/rdo-activity-photos/rdo-1/old-photo.jpg',
      'old-photo.jpg',
    );
    repository.findOne.mockResolvedValue(
      makeRdo({
        servicos_executados: [
          {
            descricao: 'Concretagem',
            percentual_concluido: 50,
            fotos: [oldPhotoRef],
          },
        ],
      }),
    );

    await service.update(RDO_ID, {
      servicos_executados: [
        {
          descricao: 'Concretagem',
          percentual_concluido: 80,
          fotos: [],
        },
      ],
    });

    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/rdo-activity-photos/rdo-1/old-photo.jpg',
      }),
    );
  });

  // ─── updateStatus ────────────────────────────────────────────────────────────

  it('transiciona status de rascunho para enviado', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ status: 'rascunho' }));
    const result = await service.updateStatus(RDO_ID, 'enviado');
    expect(result.status).toBe('enviado');
    expect(rdoAuditService.recordStatusChange).toHaveBeenCalledWith(
      RDO_ID,
      'rascunho',
      'enviado',
      { manager: expect.anything() as unknown },
    );
  });

  it('transiciona status para cancelado através do cancelamento explícito', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ status: 'enviado' }));
    const result = await service.cancel(RDO_ID, 'Erro de preenchimento');
    expect(result.status).toBe('cancelado');
    const cancelTrailCalls = (forensicTrailService.append as jest.Mock).mock
      .calls as Array<[AppendForensicTrailEventInput, { manager?: unknown }]>;
    const firstCancelTrailCall = cancelTrailCalls[0];
    if (!firstCancelTrailCall) {
      throw new Error('Expected forensic cancellation trail call');
    }
    const [cancelTrailInput, cancelTrailOptions] = firstCancelTrailCall;
    const cancelTrailMetadata = cancelTrailInput.metadata as Record<
      string,
      unknown
    >;
    expect(cancelTrailInput.eventType).toBe(
      FORENSIC_EVENT_TYPES.DOCUMENT_CANCELED,
    );
    expect(cancelTrailInput.module).toBe('rdo');
    expect(cancelTrailInput.entityId).toBe(RDO_ID);
    expect(cancelTrailInput.companyId).toBe(COMPANY_ID);
    expect(cancelTrailMetadata.previousStatus).toBe('enviado');
    expect(cancelTrailMetadata.currentStatus).toBe('cancelado');
    expect(cancelTrailMetadata.reason).toBe('Erro de preenchimento');
    expect(cancelTrailOptions.manager).toBeDefined();
    expect(rdoAuditService.recordCancellation).toHaveBeenCalledWith(
      RDO_ID,
      'Erro de preenchimento',
      'enviado',
      { manager: expect.anything() as unknown },
    );
  });

  it('bloqueia cancelamento quando o RDO ja possui PDF final governado', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ status: 'aprovado' }));
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue({
      id: 'registry-1',
      file_key: 'documents/rdo.pdf',
    });

    await expect(service.cancel(RDO_ID, 'Tentativa tardia')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('exige assinaturas antes de aprovar o RDO', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ status: 'enviado' }));
    await expect(service.updateStatus(RDO_ID, 'aprovado')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('aprova RDO enviado quando as duas assinaturas estão presentes', async () => {
    // Regressão: a aprovação validava o status "aprovado" no próprio RDO
    // (via assertRdoReadyForFinalDocument), tornando a transição impossível.
    repository.findOne.mockResolvedValue(
      makeRdo({
        status: 'enviado',
        assinatura_responsavel: JSON.stringify({ nome: 'Resp Teste' }),
        assinatura_engenheiro: JSON.stringify({ nome: 'Eng Teste' }),
      }),
    );
    const result = await service.updateStatus(RDO_ID, 'aprovado');
    expect(result.status).toBe('aprovado');
    expect(rdoAuditService.recordStatusChange).toHaveBeenCalledWith(
      RDO_ID,
      'enviado',
      'aprovado',
      { manager: expect.anything() as unknown },
    );
  });

  it('bloqueia transicao de status invalida', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ status: 'aprovado' }));
    await expect(service.updateStatus(RDO_ID, 'rascunho')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('bloqueia transicao direta de rascunho para aprovado', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ status: 'rascunho' }));
    await expect(service.updateStatus(RDO_ID, 'aprovado')).rejects.toThrow(
      BadRequestException,
    );
  });

  // ─── getAuditTrail ──────────────────────────────────────────────────────────

  it('retorna a trilha de auditoria do RDO', async () => {
    repository.findOne.mockResolvedValue(makeRdo());
    const result = await service.getAuditTrail(RDO_ID);
    expect(result).toEqual([
      {
        id: 'event-1',
        eventType: 'SIGNED',
        eventLabel: 'Assinado',
        userId: 'user-1',
        createdAt: new Date('2026-03-16T12:00:00Z'),
        details: { signatureType: 'responsavel' },
      },
    ]);
    expect(rdoAuditService.getEventsForRdo).toHaveBeenCalledWith(RDO_ID);
  });

  // ─── activity photos ────────────────────────────────────────────────────────

  it('anexa foto governada a uma atividade do RDO', async () => {
    const rdoData = makeRdo({
      status: 'enviado',
      servicos_executados: [
        { descricao: 'Concretagem', percentual_concluido: 50, fotos: [] },
      ],
    });
    repository.findOne.mockResolvedValue(rdoData);
    _lockedRdoRow = rdoData as unknown as Record<string, unknown>;

    const result = await service.attachActivityPhoto(
      RDO_ID,
      0,
      Buffer.from('fake-image'),
      'atividade.jpg',
      'image/jpeg',
    );

    expect(result.activityIndex).toBe(0);
    expect(result.photoIndex).toBe(0);
    expect(result.photoReference).toContain(RDO_ACTIVITY_PHOTO_REF_PREFIX);
    expect(documentStorageService.uploadFileWithCapability).toHaveBeenCalled();
    expect(rdoAuditService.recordEvent).toHaveBeenCalledWith(
      RDO_ID,
      'ACTIVITY_PHOTO_UPLOADED',
      expect.objectContaining({
        activityIndex: 0,
        photoIndex: 0,
        signaturesReset: false,
      }),
      { manager: expect.anything() as unknown },
    );
  });

  it('bloqueia foto se o RDO for assinado antes do lock de gravação', async () => {
    repository.findOne.mockResolvedValue(
      makeRdo({
        status: 'enviado',
        servicos_executados: [
          { descricao: 'Concretagem', percentual_concluido: 50, fotos: [] },
        ],
      }),
    );
    _lockedRdoRow = makeRdo({
      status: 'enviado',
      servicos_executados: [
        { descricao: 'Concretagem', percentual_concluido: 50, fotos: [] },
      ],
      assinatura_responsavel:
        '{"nome":"Resp","cpf":"123","signed_at":"2026-03-16T12:00:00.000Z"}',
    }) as unknown as Record<string, unknown>;

    await expect(
      service.attachActivityPhoto(
        RDO_ID,
        0,
        Buffer.from('synthetic-image'),
        'atividade.jpg',
        'image/jpeg',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(documentStorageService.uploadFileWithCapability).toHaveBeenCalled();
    expect(documentStorageService.deleteFile).toHaveBeenCalled();
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('retorna acesso assinado para foto governada da atividade', async () => {
    repository.findOne.mockResolvedValue(
      makeRdo({
        servicos_executados: [
          {
            descricao: 'Concretagem',
            percentual_concluido: 50,
            fotos: [
              buildActivityPhotoReference(
                'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg',
              ),
            ],
          },
        ],
      }),
    );

    const result = await service.getActivityPhotoAccess(RDO_ID, 0, 0);

    expect(result.fileKey).toBe(
      'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg',
    );
    expect(result.url).toBe('https://storage.test/rdo.pdf');
  });

  it('remove foto governada da atividade e limpa o storage', async () => {
    const rdoData = makeRdo({
      status: 'enviado',
      servicos_executados: [
        {
          descricao: 'Concretagem',
          percentual_concluido: 50,
          fotos: [
            buildActivityPhotoReference(
              'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg',
            ),
          ],
        },
      ],
    });
    repository.findOne.mockResolvedValue(rdoData);
    _lockedRdoRow = rdoData as unknown as Record<string, unknown>;

    const result = await service.removeActivityPhoto(RDO_ID, 0, 0);

    expect(result.removed).toBe(true);
    expect(result.removedFileKey).toBe(
      'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg',
    );
    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg',
      }),
    );
    expect(rdoAuditService.recordEvent).toHaveBeenCalledWith(
      RDO_ID,
      'ACTIVITY_PHOTO_REMOVED',
      expect.objectContaining({
        activityIndex: 0,
        photoIndex: 0,
      }),
      { manager: expect.anything() as unknown },
    );
  });

  it('bloqueia remoção de foto se o RDO for assinado antes do lock', async () => {
    const photo = buildActivityPhotoReference(
      'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg',
    );
    repository.findOne.mockResolvedValue(
      makeRdo({
        status: 'enviado',
        servicos_executados: [
          {
            descricao: 'Concretagem',
            percentual_concluido: 50,
            fotos: [photo],
          },
        ],
      }),
    );
    _lockedRdoRow = makeRdo({
      status: 'enviado',
      servicos_executados: [
        { descricao: 'Concretagem', percentual_concluido: 50, fotos: [photo] },
      ],
      assinatura_responsavel:
        '{"nome":"Resp","cpf":"123","signed_at":"2026-03-16T12:00:00.000Z"}',
    }) as unknown as Record<string, unknown>;

    await expect(
      service.removeActivityPhoto(RDO_ID, 0, 0),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(repository.save).not.toHaveBeenCalled();
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it('bloqueia remoção de foto de atividade com PDF final registrado', async () => {
    repository.findOne.mockResolvedValue(
      makeRdo({
        status: 'enviado',
        pdf_file_key: 'documents/company-1/rdos/rdo-final.pdf',
        servicos_executados: [
          {
            descricao: 'Concretagem',
            percentual_concluido: 50,
            fotos: [
              buildActivityPhotoReference(
                'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg',
              ),
            ],
          },
        ],
      }),
    );
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue({
      id: 'registry-1',
    });

    await expect(
      service.removeActivityPhoto(RDO_ID, 0, 0),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.save).not.toHaveBeenCalled();
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  // ─── sign ────────────────────────────────────────────────────────────────────

  it('registra assinatura do responsavel', async () => {
    const rdo = makeRdo({ status: 'enviado' });
    repository.findOne.mockResolvedValue(rdo);
    const result = await service.sign(RDO_ID, {
      tipo: 'responsavel',
      nome: 'João Silva',
      cpf: '12345678900',
    });
    expect(result.assinatura_responsavel).toBeDefined();
    const parsed = JSON.parse(result.assinatura_responsavel!) as {
      nome: string;
      cpf: string;
      signed_at: string;
      signature_mode: string;
      verification_mode: string;
      document_hash: string;
      signature_hash: string;
      timestamp_token: string;
      timestamp_authority: string;
    };
    expect(parsed.nome).toBe('João Silva');
    expect(parsed.cpf).toBe('12345678900');
    expect(parsed.signature_mode).toBe('operational_ack');
    expect(parsed.verification_mode).toBe('operational_ack');
    expect(parsed.document_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(parsed.signature_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(parsed.timestamp_token).toContain(parsed.signature_hash);
    expect(parsed.timestamp_authority).toBe('internal-hmac-v1');
    expect(parsed.signed_at).toBeDefined();
    const signatureTrailCalls = (forensicTrailService.append as jest.Mock).mock
      .calls as Array<[AppendForensicTrailEventInput, { manager?: unknown }]>;
    const firstSignatureTrailCall = signatureTrailCalls[0];
    if (!firstSignatureTrailCall) {
      throw new Error('Expected forensic signature trail call');
    }
    const [signatureTrailInput, signatureTrailOptions] =
      firstSignatureTrailCall;
    const signatureTrailMetadata = signatureTrailInput.metadata as Record<
      string,
      unknown
    >;
    expect(signatureTrailInput.eventType).toBe(
      FORENSIC_EVENT_TYPES.SIGNATURE_RECORDED,
    );
    expect(signatureTrailInput.module).toBe('rdo');
    expect(signatureTrailInput.entityId).toBe(RDO_ID);
    expect(signatureTrailInput.companyId).toBe(COMPANY_ID);
    expect(signatureTrailMetadata.signatureType).toBe('responsavel');
    expect(signatureTrailMetadata.verificationMode).toBe('operational_ack');
    expect(signatureTrailMetadata.signatureMode).toBe('operational_ack');
    expect(signatureTrailMetadata.signerName).toBe('João Silva');
    expect(signatureTrailMetadata.signerCpfSuffix).toBe('8900');
    expect(signatureTrailMetadata.signatureHash).toBe(parsed.signature_hash);
    expect(signatureTrailOptions.manager).toBeDefined();
    expect(rdoAuditService.recordSignature).toHaveBeenCalledWith(
      RDO_ID,
      'responsavel',
      'João Silva',
      { manager: expect.anything() as unknown },
    );
  });

  it('registra assinatura do engenheiro', async () => {
    const rdo = makeRdo({ status: 'enviado' });
    repository.findOne.mockResolvedValue(rdo);
    const result = await service.sign(RDO_ID, {
      tipo: 'engenheiro',
      nome: 'Ana Engenheira',
      cpf: '98765432100',
    });
    expect(result.assinatura_engenheiro).toBeDefined();
    const parsed = JSON.parse(result.assinatura_engenheiro!) as {
      nome: string;
      signature_mode: string;
      verification_mode: string;
      signature_hash: string;
    };
    expect(parsed.nome).toBe('Ana Engenheira');
    expect(parsed.signature_mode).toBe('operational_ack');
    expect(parsed.verification_mode).toBe('operational_ack');
    expect(parsed.signature_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(rdoAuditService.recordSignature).toHaveBeenCalledWith(
      RDO_ID,
      'engenheiro',
      'Ana Engenheira',
      { manager: expect.anything() as unknown },
    );
  });

  it('bloqueia assinatura enquanto o RDO ainda esta em rascunho', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ status: 'rascunho' }));

    await expect(
      service.sign(RDO_ID, {
        tipo: 'responsavel',
        nome: 'João Silva',
        cpf: '12345678900',
      }),
    ).rejects.toThrow('Envie o RDO para revisão antes de coletar assinaturas.');
  });

  // ─── markPdfSaved ────────────────────────────────────────────────────────────

  it('despromove explicitamente o endpoint legado save-pdf', async () => {
    const rdo = makeRdo({
      status: 'aprovado',
      assinatura_responsavel: '{"nome":"Resp"}',
      assinatura_engenheiro: '{"nome":"Eng"}',
    });
    repository.findOne.mockResolvedValue(rdo);

    await expect(
      service.markPdfSaved(RDO_ID, {
        filename: 'rdo-2026.pdf',
      }),
    ).rejects.toThrow('POST /rdos/:id/generate-final-pdf');
    expect(rdoAuditService.recordEvent).toHaveBeenCalledWith(
      RDO_ID,
      'LEGACY_SAVE_PDF_ATTEMPT',
      expect.objectContaining({
        endpoint: 'POST /rdos/:id/save-pdf',
        deprecated: true,
      }),
    );
  });

  it('bloqueia alteracao quando o RDO ja possui PDF final governado', async () => {
    repository.findOne.mockResolvedValue(makeRdo());
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue({
      id: 'registry-1',
    });
    const dto: UpdateRdoDto = { observacoes: 'Nao deveria editar' };

    await expect(service.update(RDO_ID, dto)).rejects.toThrow(
      BadRequestException,
    );
  });

  // ─── getPdfAccess ────────────────────────────────────────────────────────────

  it('retorna contrato explícito quando o PDF final ainda não foi emitido', async () => {
    repository.findOne.mockResolvedValue(makeRdo());
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue(
      null,
    );

    await expect(service.getPdfAccess(RDO_ID)).resolves.toEqual({
      entityId: RDO_ID,
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'O PDF final do RDO ainda não foi emitido.',
      fileKey: null,
      folderPath: null,
      originalName: null,
      url: null,
    });
  });

  it('retorna disponibilidade degradada quando a URL assinada falha', async () => {
    repository.findOne.mockResolvedValue(makeRdo());
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue({
      file_key: 'documents/rdo.pdf',
      folder_path: 'rdos/company-1/2026/week-12',
      original_name: 'rdo.pdf',
    });
    (documentStorageService.getSignedUrl as jest.Mock).mockRejectedValue(
      new Error('signed-url unavailable'),
    );

    await expect(service.getPdfAccess(RDO_ID)).resolves.toEqual({
      entityId: RDO_ID,
      hasFinalPdf: true,
      availability: 'registered_without_signed_url',
      message:
        'O PDF final do RDO foi emitido, mas a URL segura não está disponível agora.',
      fileKey: 'documents/rdo.pdf',
      folderPath: 'rdos/company-1/2026/week-12',
      originalName: 'rdo.pdf',
      url: null,
    });
  });

  it('fornece o PDF oficial do RDO como buffer quando o download governado e possivel', async () => {
    repository.findOne.mockResolvedValue(makeRdo());
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue({
      file_key:
        'documents/company-1/rdos/11111111-2222-3333-4444-555555555555/rdo.pdf',
      folder_path: 'rdos/company-1/2026/week-12',
      original_name: 'RDO-RDO-202603-001.pdf',
    });

    await expect(service.downloadPdf(RDO_ID)).resolves.toEqual({
      buffer: Buffer.from('%PDF-rdo'),
      fileName: 'RDO-RDO-202603-001.pdf',
    });

    expect(documentStorageService.downloadFileBuffer).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/rdos/11111111-2222-3333-4444-555555555555/rdo.pdf',
      }),
    );
  });

  // ─── sendEmail ───────────────────────────────────────────────────────────────

  it('envia e-mail oficial com PDF final governado para cada destinatario', async () => {
    const rdo = makeRdo({
      numero: 'RDO-202603-001',
      pdf_file_key: 'documents/rdo.pdf',
    });
    repository.findOne.mockResolvedValue(rdo);
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValueOnce(
      {
        file_key: 'documents/rdo.pdf',
        original_name: 'rdo.pdf',
        folder_path: 'rdos/company-1/week-12',
      },
    );

    const result = await service.sendEmail(RDO_ID, [
      'gestor@empresa.com',
      'eng@empresa.com',
    ]);

    expect(mailQueue.add).toHaveBeenCalledTimes(2);
    expect(mailQueue.add).toHaveBeenNthCalledWith(
      1,
      'send-document',
      expect.objectContaining({
        documentId: RDO_ID,
        documentType: 'RDO',
        email: 'gestor@empresa.com',
        companyId: COMPANY_ID,
      }),
      expect.anything(),
    );
    expect(mailService.sendStoredDocument).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      success: true,
      deliveryMode: 'queued',
      artifactType: 'governed_final_pdf',
      isOfficial: true,
      fallbackUsed: false,
      recipients: 2,
      documentType: 'RDO',
      documentId: RDO_ID,
    });
  });

  it('recorre ao envio síncrono quando a fila de e-mail está indisponível', async () => {
    const rdo = makeRdo({
      numero: 'RDO-202603-001',
      pdf_file_key: 'documents/rdo.pdf',
    });
    repository.findOne.mockResolvedValue(rdo);
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValueOnce(
      {
        file_key: 'documents/rdo.pdf',
        original_name: 'rdo.pdf',
        folder_path: 'rdos/company-1/week-12',
      },
    );
    mailQueue.add.mockRejectedValueOnce(new Error('fila indisponível'));

    const result = await service.sendEmail(RDO_ID, ['gestor@empresa.com']);

    expect(mailQueue.add).toHaveBeenCalledTimes(1);
    expect(mailService.sendStoredDocument).toHaveBeenCalledWith(
      RDO_ID,
      'RDO',
      'gestor@empresa.com',
      COMPANY_ID,
    );
    expect(result).toMatchObject({
      deliveryMode: 'sent',
      recipients: 1,
    });
  });

  it('nao envia e-mail quando lista de destinatarios esta vazia', async () => {
    repository.findOne.mockResolvedValue(makeRdo());
    await service.sendEmail(RDO_ID, []);
    expect(mailService.sendMail).not.toHaveBeenCalled();
  });

  it('bloqueia envio de email quando o RDO ainda nao possui PDF final governado', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ pdf_file_key: null }));
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue(
      null,
    );

    await expect(
      service.sendEmail(RDO_ID, ['gestor@empresa.com']),
    ).rejects.toThrow(
      'Emita o PDF final governado antes de enviar este RDO por e-mail.',
    );

    expect(mailService.sendStoredDocument).not.toHaveBeenCalled();
    expect(mailQueue.add).not.toHaveBeenCalled();
  });

  // ─── listFiles ───────────────────────────────────────────────────────────────

  it('lista arquivos governados pelo document registry', async () => {
    (
      documentGovernanceService.listFinalDocuments as jest.Mock
    ).mockResolvedValue([
      {
        entityId: RDO_ID,
        id: RDO_ID,
        title: 'RDO-202603-001',
        date: new Date('2026-03-16'),
        companyId: COMPANY_ID,
        fileKey: 'documents/rdo.pdf',
        folderPath: 'rdos/company-1/2026/week-12',
        originalName: 'rdo.pdf',
        module: 'rdo',
      },
    ]);
    const result = await service.listFiles();
    expect(documentGovernanceService.listFinalDocuments).toHaveBeenCalledWith(
      'rdo',
      {},
    );
    expect(result).toHaveLength(1);
  });

  it('retorna overview analitico consolidado do tenant atual', async () => {
    const qb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({
        totalRdos: 12,
        rascunho: 5,
        enviado: 4,
        aprovado: 3,
        cancelado: 2,
      }),
    };
    repository.createQueryBuilder.mockReturnValue(qb);

    await expect(service.getAnalyticsOverview()).resolves.toEqual({
      totalRdos: 12,
      rascunho: 5,
      enviado: 4,
      aprovado: 3,
      cancelado: 2,
    });
  });

  // ─── remove ──────────────────────────────────────────────────────────────────

  it('remove o RDO pelo ID', async () => {
    const rdo = makeRdo();
    repository.findOne.mockResolvedValue(rdo);
    await expect(service.remove(RDO_ID)).resolves.toBeUndefined();
    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).toHaveBeenCalled();
    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY_ID,
        module: 'rdo',
        entityId: RDO_ID,
        trailEventType: FORENSIC_EVENT_TYPES.FINAL_DOCUMENT_REMOVED,
        trailMetadata: {
          removalMode: 'hard_remove',
        },
      }),
    );
    expect(lastTransactionRepo?.softDelete).toHaveBeenCalledWith(rdo.id);
    expect(repository.softDelete).not.toHaveBeenCalled();
    expect(forensicTrailService.append).toHaveBeenCalledWith(
      expect.objectContaining<AppendForensicTrailEventInput>({
        eventType: FORENSIC_EVENT_TYPES.DOCUMENT_HARD_REMOVED,
        module: 'rdo',
        entityId: RDO_ID,
        companyId: COMPANY_ID,
      }),
      { manager: expect.anything() as unknown },
    );
    expect(rdoAuditService.recordEvent).not.toHaveBeenCalledWith(
      RDO_ID,
      'REMOVED',
    );
  });

  it('remove fotos governadas das atividades ao excluir o RDO', async () => {
    const photoKey = 'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg';
    repository.findOne.mockResolvedValue(
      makeRdo({
        servicos_executados: [
          {
            descricao: 'Concretagem',
            percentual_concluido: 50,
            fotos: [buildActivityPhotoReference(photoKey)],
          },
        ],
      }),
    );

    await service.remove(RDO_ID);

    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({ key: photoKey }),
    );
  });

  describe('remove — atomicidade e storage depois do commit', () => {
    const photoKey = 'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg';
    const pdfKey = 'documents/company-1/rdos/rdo-1/rdo.pdf';

    const rdoWithPdfAndPhoto = (overrides: Partial<Rdo> = {}) =>
      makeRdo({
        status: 'enviado',
        row_version: 4,
        pdf_file_key: pdfKey,
        servicos_executados: [
          {
            descricao: 'Concretagem',
            percentual_concluido: 50,
            fotos: [buildActivityPhotoReference(photoKey)],
          },
        ],
        ...overrides,
      });

    /** A governança devolve a chave do PDF removido, como faz com registry. */
    const governanceReportsPdf = () =>
      (
        documentGovernanceService.removeFinalDocumentReference as jest.Mock
      ).mockImplementationOnce(
        async (input: {
          removeEntityState?: (manager: unknown) => Promise<void>;
          cleanupStoredFile?: (fileKey: string) => Promise<void>;
          transactionManager?: unknown;
        }) => {
          await input.removeEntityState?.(input.transactionManager);
          await input.cleanupStoredFile?.(pdfKey);
        },
      );

    it('trava a linha e confere a versão antes de remover', async () => {
      repository.findOne.mockResolvedValue(rdoWithPdfAndPhoto());
      _rowVersionLockRead = { id: RDO_ID, row_version: 4 };

      await service.remove(RDO_ID);

      expect(lastTransactionRepo?.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: RDO_ID },
          select: { id: true, row_version: true },
          lock: { mode: 'pessimistic_write' },
        }),
      );
    });

    it('usa a transação da remoção na governança do documento final', async () => {
      repository.findOne.mockResolvedValue(rdoWithPdfAndPhoto());
      _rowVersionLockRead = { id: RDO_ID, row_version: 4 };

      await service.remove(RDO_ID);

      expect(
        documentGovernanceService.removeFinalDocumentReference,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          transactionManager: expect.anything() as unknown,
        }),
      );
    });

    it('409 e nada removido nem apagado do storage quando o RDO mudou depois da leitura', async () => {
      // Ex.: uma aprovação confirmada entre a leitura (status "enviado") e a
      // remoção; sem a conferência, um RDO aprovado seria removido.
      repository.findOne.mockResolvedValue(rdoWithPdfAndPhoto());
      _rowVersionLockRead = { id: RDO_ID, row_version: 5 };

      await expect(service.remove(RDO_ID)).rejects.toBeInstanceOf(
        StaleEntityVersionException,
      );

      expect(
        documentGovernanceService.removeFinalDocumentReference,
      ).not.toHaveBeenCalled();
      expect(lastTransactionRepo?.softDelete).not.toHaveBeenCalled();
      expect(forensicTrailService.append).not.toHaveBeenCalled();
      expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
    });

    it('não remove o RDO nem apaga arquivos quando o evento forense falha', async () => {
      repository.findOne.mockResolvedValue(rdoWithPdfAndPhoto());
      _rowVersionLockRead = { id: RDO_ID, row_version: 4 };
      governanceReportsPdf();
      (forensicTrailService.append as jest.Mock).mockRejectedValueOnce(
        new Error('forensic append failed'),
      );

      await expect(service.remove(RDO_ID)).rejects.toThrow(
        'forensic append failed',
      );

      expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
    });

    it('apaga o PDF final e as fotos do storage só depois do commit', async () => {
      repository.findOne.mockResolvedValue(rdoWithPdfAndPhoto());
      _rowVersionLockRead = { id: RDO_ID, row_version: 4 };
      governanceReportsPdf();

      await service.remove(RDO_ID);

      const deleteCalls = (documentStorageService.deleteFile as jest.Mock).mock
        .calls as unknown[][];
      const deletedKeys = deleteCalls.map(
        (call) => (call[0] as { key: string }).key,
      );
      expect(deletedKeys).toEqual(expect.arrayContaining([pdfKey, photoKey]));
      expect(deletedKeys).toHaveLength(2);
    });

    it('a remoção continua quando a limpeza do PDF no storage falha', async () => {
      repository.findOne.mockResolvedValue(rdoWithPdfAndPhoto());
      _rowVersionLockRead = { id: RDO_ID, row_version: 4 };
      governanceReportsPdf();
      (documentStorageService.deleteFile as jest.Mock).mockRejectedValueOnce(
        new Error('storage unavailable'),
      );

      await expect(service.remove(RDO_ID)).resolves.toBeUndefined();
    });
  });

  it('bloqueia remocao fisica de RDO aprovado', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ status: 'aprovado' }));
    await expect(service.remove(RDO_ID)).rejects.toThrow(
      'RDOs aprovados ou cancelados não podem ser excluídos fisicamente',
    );
  });

  it('bloqueia remocao fisica de RDO cancelado', async () => {
    repository.findOne.mockResolvedValue(makeRdo({ status: 'cancelado' }));

    await expect(service.remove(RDO_ID)).rejects.toThrow(
      'RDOs aprovados ou cancelados não podem ser excluídos fisicamente',
    );
    expect(repository.manager.transaction).not.toHaveBeenCalled();
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it('lanca NotFoundException ao remover RDO inexistente', async () => {
    repository.findOne.mockResolvedValue(null);
    await expect(service.remove('inexistente')).rejects.toThrow(
      NotFoundException,
    );
  });

  // ─── generateNumero (via create) ─────────────────────────────────────────────

  it('numera considerando as outras obras, sem ampliar o escopo da gravação (F21)', async () => {
    const store = new TenantService();
    const siteUser = {
      companyId: COMPANY_ID,
      isSuperAdmin: false,
      userId: 'tst-obra-b',
      siteId: 'obra-b',
      siteScope: 'single' as const,
    };
    tenantService.run = store.run.bind(store) as TenantService['run'];
    tenantService.getContext = () => store.getContext();
    // RLS por obra: o RDO de outra obra só é lido com visão da empresa inteira.
    repository.createQueryBuilder.mockReturnValueOnce({
      withDeleted: jest.fn().mockReturnThis(),
      setQueryRunner: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(() =>
        Promise.resolve(
          store.getContext()?.siteScope === 'all'
            ? [{ numero: 'RDO-202603-0005' }]
            : [],
        ),
      ),
    });
    const contextsAtWrite: unknown[] = [];
    (rdoAuditService.recordEvent as jest.Mock).mockImplementation(() => {
      contextsAtWrite.push(store.getContext());
      return Promise.resolve();
    });
    jest
      .useFakeTimers()
      .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());

    try {
      const result = await store.run(siteUser, () =>
        service.create({ data: '2026-03-20' }),
      );

      expect(result.numero).toBe('RDO-202603-0006');
      expect(contextsAtWrite).toEqual([siteUser]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('não reutiliza o número de um RDO excluído logicamente', async () => {
    // Imita o filtro que o TypeORM aplica às entidades com `@DeleteDateColumn`:
    // a linha excluída só aparece quando a consulta usa `withDeleted()`.
    let incluiExcluidos = false;
    const qb = {
      withDeleted: jest.fn(),
      setQueryRunner: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn(() =>
        Promise.resolve([
          { numero: 'RDO-202603-0001' },
          ...(incluiExcluidos ? [{ numero: 'RDO-202603-0002' }] : []),
        ]),
      ),
    };
    qb.withDeleted.mockImplementation(() => {
      incluiExcluidos = true;
      return qb;
    });
    repository.createQueryBuilder.mockReturnValueOnce(qb);
    jest
      .useFakeTimers()
      .setSystemTime(new Date('2026-03-20T12:00:00.000Z').getTime());

    try {
      const result = await service.create({ data: '2026-03-20' });

      expect(result.numero).toBe('RDO-202603-0003');
    } finally {
      jest.useRealTimers();
    }
  });

  it('gera numero sequencial por mes (nao por total da empresa)', async () => {
    repository.createQueryBuilder.mockReturnValueOnce({
      withDeleted: jest.fn().mockReturnThis(),
      setQueryRunner: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([{ numero: 'RDO-202603-005' }]),
    });
    const dto: CreateRdoDto = {
      data: '2026-03-16',
    };
    const result = await service.create(dto);
    expect(result.numero).toMatch(/^RDO-\d{6}-0006$/);
  });

  it('inicia sequencia em 001 quando nao ha RDOs no mes', async () => {
    // default mock already returns getRawMany: [] — no override needed
    const dto: CreateRdoDto = {
      data: '2026-04-01',
    };
    const result = await service.create(dto);
    expect(result.numero).toMatch(/^RDO-\d{6}-0001$/);
  });

  // ─── update (status bypass protection) ───────────────────────────────────────

  it('bloqueia alteracao de status pelo endpoint generico de update', async () => {
    repository.findOne.mockResolvedValue(makeRdo());
    const dto: UpdateRdoDto = { status: 'aprovado' };
    await expect(service.update(RDO_ID, dto)).rejects.toThrow(
      'Use PATCH /rdos/:id/status para alterar o status do RDO.',
    );
    expect(repository.save).not.toHaveBeenCalled();
  });

  // ─── sign (PDF lock) ──────────────────────────────────────────────────────────

  it('bloqueia assinatura quando o RDO ja possui PDF final governado', async () => {
    repository.findOne.mockResolvedValue(makeRdo());
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue({
      id: 'registry-1',
      file_key: 'documents/rdo.pdf',
    });

    await expect(
      service.sign(RDO_ID, {
        tipo: 'responsavel',
        nome: 'João',
        cpf: '12345678900',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(repository.save).not.toHaveBeenCalled();
  });

  // ─── assinatura e lifecycle ──────────────────────────────────────────────────

  it('bloqueia alteração de conteúdo depois de assinado', async () => {
    const rdo = makeRdo({
      status: 'aprovado',
      observacoes: 'Versão original',
      assinatura_responsavel:
        '{"nome":"Resp","cpf":"123","signed_at":"2026-03-16T12:00:00.000Z"}',
      assinatura_engenheiro:
        '{"nome":"Eng","cpf":"456","signed_at":"2026-03-16T12:30:00.000Z"}',
    });
    repository.findOne.mockResolvedValue(rdo);

    await expect(
      service.update(RDO_ID, { observacoes: 'Versão alterada' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(rdo.observacoes).toBe('Versão original');
    expect(repository.save).not.toHaveBeenCalled();
    expect(rdoAuditService.recordEvent).not.toHaveBeenCalledWith(
      RDO_ID,
      'SIGNATURES_RESET',
      expect.anything(),
      expect.anything(),
    );
  });

  it('bloqueia retorno para rascunho depois da primeira assinatura', async () => {
    repository.findOne.mockResolvedValue(
      makeRdo({
        status: 'enviado',
        assinatura_responsavel:
          '{"nome":"Resp","cpf":"123","signed_at":"2026-03-16T12:00:00.000Z"}',
        assinatura_engenheiro:
          '{"nome":"Eng","cpf":"456","signed_at":"2026-03-16T12:30:00.000Z"}',
      }),
    );

    await expect(
      service.updateStatus(RDO_ID, 'rascunho'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(repository.save).not.toHaveBeenCalled();
    expect(rdoAuditService.recordEvent).not.toHaveBeenCalledWith(
      RDO_ID,
      'SIGNATURES_RESET',
      expect.anything(),
      expect.anything(),
    );
  });

  it('bloqueia exclusão de RDO assinado ainda em revisão', async () => {
    repository.findOne.mockResolvedValue(
      makeRdo({
        status: 'enviado',
        assinatura_responsavel:
          '{"nome":"Resp","cpf":"123","signed_at":"2026-03-16T12:00:00.000Z"}',
      }),
    );

    await expect(service.remove(RDO_ID)).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).not.toHaveBeenCalled();
    expect(repository.softDelete).not.toHaveBeenCalled();
  });

  it.each(['aprovado', 'cancelado'] as const)(
    'bloqueia remoção de vídeo de RDO %s',
    async (status) => {
      repository.findOne.mockResolvedValue(makeRdo({ status }));

      await expect(
        service.removeVideoAttachment(RDO_ID, 'video-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(documentVideosService.removeFromDocument).not.toHaveBeenCalled();
    },
  );

  it('bloqueia remoção de vídeo de RDO assinado', async () => {
    repository.findOne.mockResolvedValue(
      makeRdo({ assinatura_responsavel: '{"nome":"Resp"}' }),
    );

    await expect(
      service.removeVideoAttachment(RDO_ID, 'video-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(documentVideosService.removeFromDocument).not.toHaveBeenCalled();
  });

  it('bloqueia remoção de vídeo de RDO com PDF final registrado', async () => {
    repository.findOne.mockResolvedValue(makeRdo());
    (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue({
      id: 'registry-1',
    });

    await expect(
      service.removeVideoAttachment(RDO_ID, 'video-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(documentVideosService.removeFromDocument).not.toHaveBeenCalled();
  });

  // ─── generateFinalPdf / generateDraftPdf ────────────────────────────────────

  describe('generateFinalPdf', () => {
    const previousFrontendUrl = process.env.FRONTEND_URL;

    beforeEach(() => {
      process.env.FRONTEND_URL = 'https://sgs.test.invalid';
    });

    afterEach(() => {
      if (previousFrontendUrl === undefined) {
        delete process.env.FRONTEND_URL;
      } else {
        process.env.FRONTEND_URL = previousFrontendUrl;
      }
    });

    const approvedSignedRdo = (overrides: Partial<Rdo> = {}) =>
      makeRdo({
        status: 'aprovado',
        row_version: 2,
        assinatura_responsavel: JSON.stringify({
          nome: 'Responsável Sintético',
          cpf: '123.456.789-09',
          signed_at: '2026-03-16T12:00:00.000Z',
        }),
        assinatura_engenheiro: JSON.stringify({
          nome: 'Engenheiro Sintético',
          cpf: '529.982.247-25',
          signed_at: '2026-03-16T12:15:00.000Z',
        }),
        ...overrides,
      });

    it('emite o PDF final no servidor, baixa foto antes do token e retorna generated: true', async () => {
      const photoKey = 'documents/company-1/rdo-activity-photos/rdo-1/foto.jpg';
      const photoRef = buildActivityPhotoReference(photoKey);
      const rdo = approvedSignedRdo({
        servicos_executados: [
          {
            descricao: 'Concretagem',
            percentual_concluido: 100,
            fotos: [photoRef],
          },
        ],
      });
      const callOrder: string[] = [];
      repository.findOne
        .mockResolvedValueOnce(rdo)
        .mockResolvedValueOnce(rdo)
        .mockResolvedValueOnce(rdo);
      (
        documentStorageService.downloadFileBuffer as jest.Mock
      ).mockImplementationOnce(() => {
        callOrder.push('download_photo');
        return Promise.resolve(
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO6Xg8kAAAAASUVORK5CYII=',
            'base64',
          ),
        );
      });
      publicValidationGrantService.issueToken.mockImplementationOnce(() => {
        callOrder.push('issue_token');
        return Promise.resolve('token-rdo-final');
      });
      (documentRegistryService.findByDocument as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          file_key: 'documents/company-1/rdos/rdo-1/final.pdf',
          folder_path: 'documents/company-1/rdos/rdo-1',
          original_name: 'final.pdf',
        });
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementationOnce(
        async (input: {
          persistEntityMetadata: (manager: unknown) => Promise<void>;
        }) => {
          await input.persistEntityMetadata({
            getRepository: () => ({
              update: jest.fn().mockResolvedValue({ affected: 1 }),
              findOne: jest
                .fn()
                .mockResolvedValue({ id: RDO_ID, row_version: 2 }),
            }),
          });
          return { hash: 'h', registryEntry: { id: 'r' } };
        },
      );

      const result = await service.generateFinalPdf(RDO_ID);

      expect(result.generated).toBe(true);
      expect(result.hasFinalPdf).toBe(true);
      expect(callOrder).toEqual(['download_photo', 'issue_token']);
      expect(publicValidationGrantService.issueToken).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: COMPANY_ID,
          portal: 'rdo_public_validation',
          documentId: RDO_ID,
        }),
      );
      expect(
        documentStorageService.uploadFileWithCapability,
      ).toHaveBeenCalled();
    });

    it('é idempotente quando pdf_file_key já existe (generated: false, sem emitir token)', async () => {
      repository.findOne.mockResolvedValue(
        approvedSignedRdo({
          pdf_file_key: 'documents/company-1/rdos/rdo-1/final.pdf',
        }),
      );
      (
        documentRegistryService.findByDocument as jest.Mock
      ).mockResolvedValueOnce({
        file_key: 'documents/company-1/rdos/rdo-1/final.pdf',
        folder_path: 'documents/company-1/rdos/rdo-1',
        original_name: 'final.pdf',
      });

      const result = await service.generateFinalPdf(RDO_ID);

      expect(result.generated).toBe(false);
      expect(result.hasFinalPdf).toBe(true);
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
    });

    it('é idempotente quando já existe entrada no document_registry mesmo sem pdf_file_key', async () => {
      repository.findOne.mockResolvedValue(approvedSignedRdo());
      (documentRegistryService.findByDocument as jest.Mock).mockResolvedValue({
        file_key: 'documents/company-1/rdos/rdo-1/final.pdf',
        folder_path: 'documents/company-1/rdos/rdo-1',
        original_name: 'final.pdf',
      });

      const result = await service.generateFinalPdf(RDO_ID);

      expect(result.generated).toBe(false);
      expect(result.hasFinalPdf).toBe(true);
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });

    it('retorna generated: false em corrida concorrente quando outra chamada concluiu a emissão', async () => {
      const initial = approvedSignedRdo();
      const finished = approvedSignedRdo({
        pdf_file_key: 'documents/company-1/rdos/rdo-1/final.pdf',
      });
      repository.findOne
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(finished)
        .mockResolvedValueOnce(finished);
      (documentRegistryService.findByDocument as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          file_key: 'documents/company-1/rdos/rdo-1/final.pdf',
          folder_path: 'documents/company-1/rdos/rdo-1',
          original_name: 'final.pdf',
        });
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockRejectedValueOnce(
        new ConflictException('O RDO já possui PDF final anexado.'),
      );

      const result = await service.generateFinalPdf(RDO_ID);

      expect(result.generated).toBe(false);
      expect(result.hasFinalPdf).toBe(true);
      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });

    it('retorna 503 antes de emitir o token quando uma foto da atividade está indisponível', async () => {
      const photoRef = buildActivityPhotoReference(
        'documents/company-1/rdo-activity-photos/rdo-1/missing.jpg',
      );
      repository.findOne.mockResolvedValue(
        approvedSignedRdo({
          servicos_executados: [
            {
              descricao: 'Concretagem',
              percentual_concluido: 100,
              fotos: [photoRef],
            },
          ],
        }),
      );
      (
        documentStorageService.downloadFileBuffer as jest.Mock
      ).mockRejectedValueOnce(new Error('NoSuchKey'));

      await expect(service.generateFinalPdf(RDO_ID)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });

    it('retorna 503 quando a emissão do token de validação falha', async () => {
      repository.findOne.mockResolvedValue(approvedSignedRdo());
      publicValidationGrantService.issueToken.mockRejectedValueOnce(
        new Error('grant unavailable'),
      );

      await expect(service.generateFinalPdf(RDO_ID)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
    });

    it('recusa emissão (400) quando RDO não está aprovado ou sem ambas assinaturas', async () => {
      repository.findOne.mockResolvedValue(makeRdo({ status: 'enviado' }));

      await expect(service.generateFinalPdf(RDO_ID)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });
  });

  describe('generateDraftPdf', () => {
    it('gera prévia em rascunho sem emitir token nem registrar no storage', async () => {
      repository.findOne.mockResolvedValue(makeRdo({ status: 'rascunho' }));

      const result = await service.generateDraftPdf(RDO_ID);

      expect(result.buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(result.filename).toContain('.pdf');
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
      expect(
        documentGovernanceService.registerFinalDocument,
      ).not.toHaveBeenCalled();
    });

    it('recusa rascunho (409) quando já existe PDF final emitido', async () => {
      repository.findOne.mockResolvedValue(
        makeRdo({
          status: 'aprovado',
          pdf_file_key: 'documents/company-1/rdos/rdo-1/final.pdf',
        }),
      );

      await expect(service.generateDraftPdf(RDO_ID)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('recusa rascunho (400) para RDO aprovado ou cancelado', async () => {
      repository.findOne.mockResolvedValue(makeRdo({ status: 'aprovado' }));

      await expect(service.generateDraftPdf(RDO_ID)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  // ─── savePdf (cleanup on governance failure) ──────────────────────────────────

  it('remove arquivo do storage quando a governanca falha no savePdf', async () => {
    repository.findOne.mockResolvedValue(
      makeRdo({
        status: 'aprovado',
        assinatura_responsavel: '{"nome":"Resp"}',
        assinatura_engenheiro: '{"nome":"Eng"}',
      }),
    );
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockRejectedValue(new Error('governance failure'));

    const file = {
      originalname: 'rdo.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-rdo'),
    } as Express.Multer.File;

    await expect(service.savePdf(RDO_ID, file)).rejects.toThrow(
      'governance failure',
    );
    expect(documentStorageService.deleteFile).toHaveBeenCalled();
  });

  // ─── exportExcel ─────────────────────────────────────────────────────────────

  it('exporta planilha Excel com dados dos RDOs', async () => {
    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([
        makeRdo({
          mao_de_obra: [
            { funcao: 'Pedreiro', quantidade: 5, turno: 'manha', horas: 8 },
          ],
          equipamentos: [
            {
              nome: 'Trator',
              quantidade: 1,
              horas_trabalhadas: 6,
              horas_ociosas: 2,
            },
          ],
          clima_manha: 'ensolarado',
        }),
      ]),
    };
    repository.createQueryBuilder.mockReturnValue(qb);

    const buffer = await service.exportExcel();
    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it('retorna buffer vazio de Excel quando nao ha RDOs', async () => {
    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    repository.createQueryBuilder.mockReturnValue(qb);

    const buffer = await service.exportExcel();
    expect(buffer).toBeInstanceOf(Buffer);
  });
});
