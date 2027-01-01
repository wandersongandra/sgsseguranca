/* eslint-disable @typescript-eslint/unbound-method */
import { BadRequestException } from '@nestjs/common';
import { DataSource, EntityManager, FindOneOptions, Repository } from 'typeorm';
import { DocumentBundleService } from '../../shared/services/document-bundle.service';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { TenantService } from '../../shared/tenant/tenant.service';
import { DocumentRetainedName } from '../../shared/entities/document-retained-name.entity';
import { Apr, AprStatus } from '../aprs/entities/apr.entity';
import { AprApprovalStepStatus } from '../aprs/entities/apr-approval-step.entity';
import { Arr } from '../arrs/entities/arr.entity';
import { Audit } from '../audits/entities/audit.entity';
import { Cat } from '../cats/entities/cat.entity';
import { Checklist } from '../checklists/entities/checklist.entity';
import { Company } from '../companies/entities/company.entity';
import {
  DdsApprovalAction,
  DdsApprovalRecord,
} from '../dds/entities/dds-approval-record.entity';
import { Dds, DdsStatus } from '../dds/entities/dds.entity';
import { Did } from '../dids/entities/did.entity';
import { EpiAssignment } from '../epi-assignments/entities/epi-assignment.entity';
import { NonConformity } from '../nonconformities/entities/nonconformity.entity';
import {
  PhotographicReport,
  PhotographicReportStatus,
} from '../photographic-reports/entities/photographic-report.entity';
import { Pt, PtStatus } from '../pts/entities/pt.entity';
import { Rdo } from '../rdos/entities/rdo.entity';
import { Report } from '../reports/entities/report.entity';
import { Site } from '../sites/entities/site.entity';
import { Training } from '../trainings/entities/training.entity';
import { ERASED_PERSON_NAME } from '../users/document-people';
import { DocumentUser } from '../users/entities/user.entity';
import {
  DocumentRegistryEntry,
  DocumentRegistryStatus,
} from './entities/document-registry.entity';
import { DocumentRegistryVersionEntry } from './entities/document-registry-version.entity';
import { DocumentRegistryService } from './document-registry.service';

describe('DocumentRegistryService', () => {
  let service: DocumentRegistryService;
  let registryRepository: jest.Mocked<Repository<DocumentRegistryEntry>>;
  let versionRepository: jest.Mocked<Repository<DocumentRegistryVersionEntry>>;
  let tenantService: Pick<TenantService, 'getTenantId' | 'getContext' | 'run'>;
  let documentBundleService: Pick<
    DocumentBundleService,
    'buildWeeklyPdfBundle'
  >;
  let documentStorageService: Pick<
    DocumentStorageService,
    'getSignedUrl' | 'referenceForExistingObject'
  >;
  let queryBuilder: {
    where: jest.Mock;
    andWhere: jest.Mock;
    orderBy: jest.Mock;
    addOrderBy: jest.Mock;
    take: jest.Mock;
    getMany: jest.Mock;
    getOne: jest.Mock;
  };

  beforeEach(() => {
    queryBuilder = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
      getOne: jest.fn().mockResolvedValue(null),
    };

    registryRepository = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      findOne: jest.fn(),
      manager: {} as Repository<DocumentRegistryEntry>['manager'],
    } as unknown as jest.Mocked<Repository<DocumentRegistryEntry>>;

    versionRepository = {
      findOne: jest.fn(),
      create: jest.fn((data) => data as DocumentRegistryVersionEntry),
      save: jest.fn(),
    } as unknown as jest.Mocked<Repository<DocumentRegistryVersionEntry>>;

    tenantService = {
      getTenantId: jest.fn().mockReturnValue('company-1'),
      getContext: jest.fn().mockReturnValue({
        companyId: 'company-1',
        isSuperAdmin: false,
        siteScope: 'all',
      }),
      run: jest.fn((_context, callback) => callback()),
    };

    documentBundleService = {
      buildWeeklyPdfBundle: jest.fn(),
    };
    documentStorageService = {
      referenceForExistingObject: jest.fn((key: string, owner, purpose) => ({
        tenantId: 'company-1',
        key,
        owner,
        purpose,
      })),
      getSignedUrl: jest.fn().mockResolvedValue('/storage/download/token'),
    };

    service = new DocumentRegistryService(
      registryRepository,
      versionRepository,
      {} as DataSource,
      tenantService as TenantService,
      documentBundleService as DocumentBundleService,
      documentStorageService as DocumentStorageService,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('upsertWithManager', () => {
    it('preserves the stored code and ISO grouping when re-registering a document', async () => {
      const existing = Object.assign(new DocumentRegistryEntry(), {
        id: 'registry-1',
        company_id: 'company-1',
        module: 'rdo',
        document_type: 'pdf',
        entity_id: '12345678-2222-3333-4444-555555555555',
        title: 'RDO existente',
        document_date: new Date('2026-12-31T03:00:00.000Z'),
        iso_year: 2026,
        iso_week: 53,
        file_key: 'documents/old.pdf',
        folder_path: 'documents',
        original_name: 'old.pdf',
        mime_type: 'application/pdf',
        file_hash: null,
        document_code: 'RDO-2026-53-12345678',
        finalized_at: null,
        signed_at: null,
        created_by: null,
      });
      const saveRegistry = jest.fn((entry: DocumentRegistryEntry) =>
        Promise.resolve(entry),
      );
      const saveVersion = jest.fn((entry: DocumentRegistryVersionEntry) =>
        Promise.resolve(entry),
      );
      const registryRepo = {
        findOne: jest.fn().mockResolvedValue(existing),
        save: saveRegistry,
      };
      const versionRepo = {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn(
          (entry: Partial<DocumentRegistryVersionEntry>) =>
            entry as DocumentRegistryVersionEntry,
        ),
        save: saveVersion,
      };
      const manager = {
        getRepository: jest.fn((entity: unknown) =>
          entity === DocumentRegistryEntry ? registryRepo : versionRepo,
        ),
        query: jest.fn().mockResolvedValue([]),
      } as unknown as EntityManager;

      const saved = await service.upsertWithManager(manager, {
        companyId: 'company-1',
        module: 'rdo',
        entityId: existing.entity_id,
        title: 'RDO existente',
        documentDate: '2027-01-04',
        documentCode: 'RDO-2027-01-12345678',
        fileKey: 'documents/new.pdf',
        fileBuffer: Buffer.from('%PDF'),
      });

      expect(saved.document_code).toBe('RDO-2026-53-12345678');
      expect(saved.iso_year).toBe(2026);
      expect(saved.iso_week).toBe(53);
    });
  });

  it('aplica sempre o tenant autenticado na listagem governada', async () => {
    await service.list({
      companyId: 'company-1',
      year: 2026,
      week: 14,
      modules: ['dds'],
    });

    expect(registryRepository.createQueryBuilder).toHaveBeenCalledWith(
      'document',
    );
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'document.company_id = :companyId',
      { companyId: 'company-1' },
    );
    expect(queryBuilder.take).toHaveBeenCalledWith(500);
  });

  it('rejeita company_id divergente do tenant autenticado', async () => {
    await expect(
      service.list({
        companyId: 'company-2',
        year: 2026,
      }),
    ).rejects.toThrow(
      new BadRequestException('company_id divergente do tenant autenticado.'),
    );

    expect(registryRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('rejeita ano ou semana fora da faixa antes de consultar o banco', async () => {
    const invalidFilters = [
      { year: -99999999999 },
      { year: 1999 },
      { year: Number.NaN },
      { year: 2026.5 },
      { week: 0 },
      { week: 54 },
      { week: 1e20 },
    ];
    for (const filters of invalidFilters) {
      await expect(
        service.list({ companyId: 'company-1', ...filters }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }

    expect(registryRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('executa validação pública dentro do contexto explícito do tenant', async () => {
    await expect(
      service.validatePublicCode({
        code: ' DDS-2026-TEST ',
        companyId: 'company-1',
        expectedModule: 'dds',
      }),
    ).resolves.toMatchObject({
      valid: false,
      code: 'DDS-2026-TEST',
    });

    expect(tenantService.run).toHaveBeenCalledWith(
      {
        companyId: 'company-1',
        isSuperAdmin: false,
        siteScope: 'all',
      },
      expect.any(Function),
    );
    expect(queryBuilder.getOne).toHaveBeenCalled();
  });

  it('mantém compatibilidade para chamadas internas sem tenant usando companyId explícito', async () => {
    (tenantService.getTenantId as jest.Mock).mockReturnValue(undefined);

    await service.list({
      companyId: 'company-internal',
      year: 2026,
    });

    expect(queryBuilder.where).toHaveBeenCalledWith(
      'document.company_id = :companyId',
      { companyId: 'company-internal' },
    );
  });

  it('restringe listagem do registry ao caminho da obra para usuario operacional', async () => {
    (tenantService.getContext as jest.Mock).mockReturnValue({
      companyId: 'company-1',
      isSuperAdmin: false,
      userId: 'user-tst',
      siteId: 'site-1',
      siteScope: 'single',
    });

    await service.list({ year: 2026, week: 18 });

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      '(document.file_key LIKE :sitePath0 OR document.folder_path LIKE :sitePath0)',
      { sitePath0: '%/sites/site-1/%' },
    );
  });

  it('emite URL individual somente quando documento arquivado pertence ao escopo da obra', async () => {
    (tenantService.getContext as jest.Mock).mockReturnValue({
      companyId: 'company-1',
      isSuperAdmin: false,
      userId: 'user-tst',
      siteId: 'site-1',
      siteScope: 'single',
    });
    registryRepository.findOne.mockResolvedValue({
      id: 'registry-1',
      company_id: 'company-1',
      entity_id: 'dds-1',
      file_key: 'documents/company-1/dds/sites/site-1/dds-1/final.pdf',
      folder_path: 'documents/company-1/dds/sites/site-1/dds-1',
      original_name: 'dds-final.pdf',
    } as DocumentRegistryEntry);

    await expect(service.getPdfAccess('registry-1')).resolves.toMatchObject({
      entityId: 'dds-1',
      availability: 'ready',
      url: '/storage/download/token',
    });
    expect(documentStorageService.getSignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/dds/sites/site-1/dds-1/final.pdf',
      }),
    );
  });

  it('nega URL individual quando documento arquivado pertence a outra obra', async () => {
    (tenantService.getContext as jest.Mock).mockReturnValue({
      companyId: 'company-1',
      isSuperAdmin: false,
      userId: 'user-tst',
      siteId: 'site-1',
      siteScope: 'single',
    });
    registryRepository.findOne.mockResolvedValue({
      id: 'registry-2',
      company_id: 'company-1',
      entity_id: 'dds-2',
      file_key: 'documents/company-1/dds/sites/site-2/dds-2/final.pdf',
      folder_path: 'documents/company-1/dds/sites/site-2/dds-2',
      original_name: 'dds-final.pdf',
    } as DocumentRegistryEntry);

    await expect(service.getPdfAccess('registry-2')).resolves.toMatchObject({
      entityId: 'registry-2',
      hasFinalPdf: false,
      availability: 'not_emitted',
      url: null,
    });
    expect(documentStorageService.getSignedUrl).not.toHaveBeenCalled();
  });

  describe('validatePublicDocument', () => {
    function createDataSourceHarness(
      repos: Map<unknown, Record<string, jest.Mock>>,
    ) {
      const getRepo = jest.fn((entity: unknown) => {
        const repo = repos.get(entity);
        if (repo) return repo;
        return {
          findOne: jest.fn().mockResolvedValue(null),
          find: jest.fn().mockResolvedValue([]),
          createQueryBuilder: jest.fn(() => ({
            leftJoin: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(null),
            getRawOne: jest.fn().mockResolvedValue(null),
          })),
        };
      });
      const manager = {
        getRepository: getRepo,
      } as unknown as EntityManager;
      const dataSource = {
        getRepository: getRepo,
        manager,
        transaction: jest.fn(),
      } as unknown as DataSource;
      return { dataSource, manager };
    }

    function makeEntry(
      overrides: Partial<DocumentRegistryEntry>,
    ): DocumentRegistryEntry {
      return {
        id: 'reg-1',
        company_id: 'company-1',
        module: 'pt',
        entity_id: 'entity-1',
        document_type: 'pdf',
        title: 'Documento Teste',
        document_date: new Date('2026-04-01T12:00:00.000Z'),
        iso_year: 2026,
        iso_week: 14,
        file_key: 'documents/company-1/pt/entity-1/final.pdf',
        folder_path: 'documents/company-1/pt/entity-1',
        original_name: 'segredo-interno.pdf',
        mime_type: 'application/pdf',
        file_hash: 'f'.repeat(64),
        document_code: 'PT-2026-14-ABCD1234',
        status: DocumentRegistryStatus.ACTIVE,
        expires_at: null,
        finalized_at: new Date('2026-04-01T13:00:00.000Z'),
        signed_at: null,
        created_by: 'user-1',
        created_at: new Date('2026-04-01T12:55:00.000Z'),
        updated_at: new Date('2026-04-01T13:00:00.000Z'),
        ...overrides,
      } as DocumentRegistryEntry;
    }

    it('retorna valid_until para PT vencida e status Expirada sem gravar no banco', async () => {
      const saveSpy = jest.fn();
      const updateSpy = jest.fn();
      const pt = {
        id: 'pt-1',
        company_id: 'company-1',
        numero: 'PT-014',
        titulo: 'PT Espaço Confinado',
        data_hora_inicio: new Date('2025-01-10T08:00:00.000Z'),
        data_hora_fim: new Date('2025-01-10T18:00:00.000Z'),
        status: PtStatus.APROVADA,
        company: { razao_social: 'Empresa Alfa Ltda' },
        site: { nome: 'Obra Norte' },
        responsavel: { nome: 'João Supervisor' },
        aprovado_por: { nome: 'Eng. Maria' },
        aprovado_em: new Date('2025-01-10T07:50:00.000Z'),
        pdf_generated_at: new Date('2025-01-10T07:55:00.000Z'),
      };
      const { dataSource } = createDataSourceHarness(
        new Map([
          [
            Pt,
            {
              findOne: jest.fn().mockResolvedValue(pt),
              save: saveSpy,
              update: updateSpy,
            },
          ],
        ]),
      );
      const docService = new DocumentRegistryService(
        registryRepository,
        versionRepository,
        dataSource,
        tenantService as TenantService,
        documentBundleService as DocumentBundleService,
        documentStorageService as DocumentStorageService,
      );
      queryBuilder.getOne.mockResolvedValue(
        makeEntry({
          module: 'pt',
          entity_id: 'pt-1',
          document_code: 'PT-2026-014',
        }),
      );

      const res = await docService.validatePublicDocument({
        code: 'PT-2026-014',
        companyId: 'company-1',
      });

      expect(saveSpy).not.toHaveBeenCalled();
      expect(updateSpy).not.toHaveBeenCalled();
      expect(res).toEqual({
        valid: true,
        document: {
          type_label: 'Permissão de Trabalho (PT)',
          title: 'PT Espaço Confinado',
          code: 'PT-2026-014',
          company_name: 'Empresa Alfa Ltda',
          site_name: 'Obra Norte',
          document_date: '2025-01-10T08:00:00.000Z',
          emitted_at: '2025-01-10T07:55:00.000Z',
          valid_until: '2025-01-10T18:00:00.000Z',
          status_label: 'Expirada',
          superseded_by: null,
          cancelled: false,
          file_hash: 'f'.repeat(64),
          details: [{ label: 'Responsável', value: 'João Supervisor' }],
          approvals: [
            {
              title: 'Aprovação',
              name: 'Eng. Maria',
              at: '2025-01-10T07:50:00.000Z',
            },
          ],
        },
      });
      expect(JSON.stringify(res)).not.toContain('pt-1');
      expect(JSON.stringify(res)).not.toContain('segredo-interno.pdf');
    });

    it('marca PT cancelada como cancelled: true e status_label Cancelada', async () => {
      const { dataSource } = createDataSourceHarness(
        new Map([
          [
            Pt,
            {
              findOne: jest.fn().mockResolvedValue({
                id: 'pt-2',
                company_id: 'company-1',
                titulo: 'PT Cancelada',
                data_hora_inicio: new Date('2025-01-10T08:00:00.000Z'),
                data_hora_fim: new Date('2025-01-10T18:00:00.000Z'),
                status: PtStatus.CANCELADA,
                company: { razao_social: 'Empresa Alfa' },
                site: { nome: 'Obra Sul' },
              }),
            },
          ],
        ]),
      );
      const docService = new DocumentRegistryService(
        registryRepository,
        versionRepository,
        dataSource,
        tenantService as TenantService,
        documentBundleService as DocumentBundleService,
        documentStorageService as DocumentStorageService,
      );
      queryBuilder.getOne.mockResolvedValue(
        makeEntry({ module: 'pt', entity_id: 'pt-2', document_code: 'PT-2' }),
      );

      const res = await docService.validatePublicDocument({
        code: 'PT-2',
        companyId: 'company-1',
      });

      expect(res).toMatchObject({
        valid: true,
        document: {
          cancelled: true,
          status_label: 'Cancelada',
        },
      });
    });

    it('retorna type_label de PET e detalhes NR-33 quando espaco_confinado é true', async () => {
      const { dataSource } = createDataSourceHarness(
        new Map([
          [
            Pt,
            {
              findOne: jest.fn().mockResolvedValue({
                id: 'pt-pet-1',
                company_id: 'company-1',
                numero: 'PET-015',
                titulo: 'Manutenção interna no reator R-02',
                espaco_confinado: true,
                identificacao_espaco_confinado: 'Reator R-02 - Boca de visita',
                objetivo_entrada: 'Inspeção de solda interna',
                motivo_encerramento: 'Atividades concluídas',
                data_hora_inicio: new Date('2026-06-01T08:00:00.000Z'),
                data_hora_fim: new Date('2026-06-01T16:00:00.000Z'),
                status: PtStatus.ENCERRADA,
                company: { razao_social: 'Empresa Alfa Ltda' },
                site: { nome: 'Obra Norte' },
                responsavel: { nome: 'Carlos Supervisor' },
                aprovado_por: { nome: 'Eng. Marina' },
                aprovado_em: new Date('2026-06-01T07:50:00.000Z'),
              }),
            },
          ],
        ]),
      );
      const docService = new DocumentRegistryService(
        registryRepository,
        versionRepository,
        dataSource,
        tenantService as TenantService,
        documentBundleService as DocumentBundleService,
        documentStorageService as DocumentStorageService,
      );
      queryBuilder.getOne.mockResolvedValue(
        makeEntry({
          module: 'pt',
          entity_id: 'pt-pet-1',
          document_code: 'PET-2026-015',
        }),
      );

      const res = await docService.validatePublicDocument({
        code: 'PET-2026-015',
        companyId: 'company-1',
      });

      expect(res).toMatchObject({
        valid: true,
        document: {
          type_label: 'Permissão de Entrada e Trabalho (PET)',
          status_label: 'Encerrada',
        },
      });
      if ('document' in res && res.document) {
        expect(res.document.details).toEqual(
          expect.arrayContaining([
            {
              label: 'Espaço confinado',
              value: 'Reator R-02 - Boca de visita',
            },
            {
              label: 'Objetivo da entrada',
              value: 'Inspeção de solda interna',
            },
            {
              label: 'Motivo do encerramento',
              value: 'Atividades concluídas',
            },
          ]),
        );
      } else {
        throw new Error('Esperado documento válido na resposta da PET');
      }
    });

    it('retorna superseded_by legível e valid_until para APR superada somente quando a versão mais nova tem registro ACTIVE emitido', async () => {
      const supersedingQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            id: 'apr-v3-pendente',
            numero: 'APR-2026-014-v3',
            verification_code: 'APR-VER-V3',
            versao: 3,
            status: AprStatus.PENDENTE,
          },
          {
            id: 'apr-v2',
            numero: 'APR-2026-014-v2',
            verification_code: 'APR-VER-V2',
            versao: 2,
            status: AprStatus.APROVADA,
          },
        ]),
      };
      const registryFindOne: jest.Mock<
        Promise<DocumentRegistryEntry | null>,
        [FindOneOptions<DocumentRegistryEntry>]
      > = jest.fn((options) => {
        const where = Array.isArray(options.where)
          ? options.where[0]
          : options.where;
        return Promise.resolve(
          where?.entity_id === 'apr-v2'
            ? ({ document_code: 'APR-2026-14-V2DOC' } as DocumentRegistryEntry)
            : null,
        );
      });
      registryRepository.findOne = registryFindOne;
      const apr = {
        id: 'apr-v1',
        company_id: 'company-1',
        numero: 'APR-2026-014',
        titulo: 'APR Içamento',
        versao: 1,
        parent_apr_id: null,
        data_inicio: '2026-04-01',
        data_fim: '2026-12-31',
        status: AprStatus.APROVADA,
        company: { razao_social: 'Construtora Beta' },
        site: { nome: 'Canteiro Central' },
        elaborador: { nome: 'Téc. Pedro' },
        approval_steps: [
          {
            level_order: 1,
            title: 'SST',
            status: AprApprovalStepStatus.APPROVED,
            approver_user: { nome: 'Eng. Ana' },
            decided_at: new Date('2026-04-01T14:00:00.000Z'),
          },
        ],
        pdf_generated_at: new Date('2026-04-01T14:05:00.000Z'),
      };
      const { dataSource } = createDataSourceHarness(
        new Map([
          [
            Apr,
            {
              findOne: jest.fn().mockResolvedValue(apr),
              createQueryBuilder: jest.fn(() => supersedingQb),
            },
          ],
        ]),
      );
      const docService = new DocumentRegistryService(
        registryRepository,
        versionRepository,
        dataSource,
        tenantService as TenantService,
        documentBundleService as DocumentBundleService,
        documentStorageService as DocumentStorageService,
      );
      queryBuilder.getOne.mockResolvedValue(
        makeEntry({
          module: 'apr',
          entity_id: 'apr-v1',
          document_code: 'APR-2026-014-V1',
        }),
      );

      const res = await docService.validatePublicDocument({
        code: 'APR-2026-014-V1',
        companyId: 'company-1',
      });

      expect(res).toMatchObject({
        valid: true,
        document: {
          type_label: 'APR — Análise Preliminar de Riscos',
          title: 'APR Içamento',
          superseded_by: 'APR-2026-14-V2DOC, versão 2',
          cancelled: false,
          approvals: [
            {
              title: 'SST',
              name: 'Eng. Ana',
              at: '2026-04-01T14:00:00.000Z',
            },
          ],
        },
      });
      if (res.valid) {
        expect(res.document.valid_until).toMatch(/^2026-12-31T|^2027-01-01T/);
      }

      // Se nenhuma versão mais nova tem entrada ACTIVE no registry,
      // superseded_by permanece null (sem fallback para numero nem verification_code).
      registryFindOne.mockResolvedValue(null);
      const pendingOnlyRes = await docService.validatePublicDocument({
        code: 'APR-2026-014-V1',
        companyId: 'company-1',
      });
      expect(pendingOnlyRes).toMatchObject({
        valid: true,
        document: {
          superseded_by: null,
        },
      });
    });

    it('retorna Facilitador, Participantes e aprovações enxutas no DDS sem expor trilha técnica nem telemetria', async () => {
      const facilitador = Object.assign(new DocumentUser(), {
        id: 'u-fac',
        nome: ERASED_PERSON_NAME,
      });
      const approver = Object.assign(new DocumentUser(), {
        id: 'u-app',
        nome: 'Carla Gestora',
      });
      const dds = {
        id: 'dds-1',
        company_id: 'company-1',
        tema: 'Trabalho Seguro com Eletricidade',
        data: '2026-04-02',
        status: DdsStatus.AUDITADO,
        company: { razao_social: 'Construtora Gama' },
        site: { nome: 'Subestação Sul' },
        facilitador,
        pdf_generated_at: new Date('2026-04-02T11:00:00.000Z'),
      };
      const participantQb = {
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ participant_count: '12' }),
      };
      const { dataSource } = createDataSourceHarness(
        new Map<unknown, Record<string, jest.Mock>>([
          [
            Dds,
            {
              findOne: jest.fn().mockResolvedValue(dds),
              createQueryBuilder: jest.fn(() => participantQb),
            },
          ],
          [
            DdsApprovalRecord,
            {
              find: jest.fn().mockResolvedValue([
                {
                  cycle: 1,
                  level_order: 1,
                  title: 'Aprovação SST',
                  action: DdsApprovalAction.APPROVED,
                  actor: approver,
                  actor_user_id: 'u-app',
                  actor_signature_hash: 'secret-sig-hash',
                  event_hash: 'secret-event-hash',
                  event_at: new Date('2026-04-02T10:30:00.000Z'),
                },
              ]),
            },
          ],
        ]),
      );
      const docService = new DocumentRegistryService(
        registryRepository,
        versionRepository,
        dataSource,
        tenantService as TenantService,
        documentBundleService as DocumentBundleService,
        documentStorageService as DocumentStorageService,
      );
      queryBuilder.getOne.mockResolvedValue(
        makeEntry({
          module: 'dds',
          entity_id: 'dds-1',
          document_code: 'DDS-2026-14-ABCD1234',
        }),
      );

      const res = await docService.validatePublicDocument({
        code: 'DDS-2026-14-ABCD1234',
        companyId: 'company-1',
      });

      expect(res).toMatchObject({
        valid: true,
        document: {
          type_label: 'Diálogo Diário de Segurança (DDS)',
          title: 'Trabalho Seguro com Eletricidade',
          valid_until: null,
          details: [
            { label: 'Facilitador', value: ERASED_PERSON_NAME },
            { label: 'Participantes', value: '12' },
          ],
          approvals: [
            {
              title: 'Aprovação SST',
              name: 'Carla Gestora',
              at: '2026-04-02T10:30:00.000Z',
            },
          ],
        },
      });
      const serialized = JSON.stringify(res);
      expect(serialized).not.toContain('secret-sig-hash');
      expect(serialized).not.toContain('secret-event-hash');
      expect(serialized).not.toContain('u-fac');
      expect(serialized).not.toContain('u-app');
      expect(serialized).not.toContain('dds-1');
    });

    it('restaura nomes retidos por LGPD em Training/PT/APR/ARR e usa valid_until em Training', async () => {
      const erasedUser = Object.assign(new DocumentUser(), {
        id: 'u-trainee',
        nome: ERASED_PERSON_NAME,
      });
      const training = {
        id: 'trn-1',
        company_id: 'company-1',
        nome: 'NR-35 Trabalho em Altura',
        nr_codigo: 'NR-35',
        data_conclusao: new Date('2026-03-01T12:00:00.000Z'),
        data_vencimento: new Date('2028-03-01T12:00:00.000Z'),
        company: { razao_social: 'Empresa Delta' },
        user: erasedUser,
        pdf_generated_at: new Date('2026-03-01T13:00:00.000Z'),
      };
      const { dataSource } = createDataSourceHarness(
        new Map<unknown, Record<string, jest.Mock>>([
          [Training, { findOne: jest.fn().mockResolvedValue(training) }],
          [
            DocumentRetainedName,
            {
              find: jest.fn().mockResolvedValue([
                {
                  module: 'training',
                  document_id: 'trn-1',
                  user_id: 'u-trainee',
                  nome: 'Roberto Mantido',
                },
              ]),
            },
          ],
        ]),
      );
      const docService = new DocumentRegistryService(
        registryRepository,
        versionRepository,
        dataSource,
        tenantService as TenantService,
        documentBundleService as DocumentBundleService,
        documentStorageService as DocumentStorageService,
      );
      queryBuilder.getOne.mockResolvedValue(
        makeEntry({
          module: 'training',
          entity_id: 'trn-1',
          document_code: 'TRN-2026-0001',
        }),
      );

      const res = await docService.validatePublicDocument({
        code: 'TRN-2026-0001',
        companyId: 'company-1',
      });

      expect(res).toMatchObject({
        valid: true,
        document: {
          type_label: 'Treinamento',
          title: 'NR-35 Trabalho em Altura',
          valid_until: '2028-03-02T02:59:59.000Z',
        },
      });
      if (res.valid) {
        expect(res.document.details).toContainEqual({
          label: 'Trabalhador',
          value: 'Roberto Mantido',
        });
      }
    });

    it('calcula valid_until do treinamento como fim do dia em America/Sao_Paulo para string somente-data e objeto Date', async () => {
      for (const dataVencimento of [
        '2028-12-27',
        new Date('2028-12-27T03:00:00.000Z'),
        new Date('2028-12-27T00:00:00.000Z'),
      ]) {
        const training = {
          id: 'trn-valid-until',
          company_id: 'company-1',
          nome: 'NR-10 Básico',
          nr_codigo: 'NR-10',
          data_conclusao: new Date('2026-12-27T12:00:00.000Z'),
          data_vencimento: dataVencimento,
          company: { razao_social: 'Empresa Delta' },
        };
        const { dataSource } = createDataSourceHarness(
          new Map<unknown, Record<string, jest.Mock>>([
            [Training, { findOne: jest.fn().mockResolvedValue(training) }],
          ]),
        );
        const docService = new DocumentRegistryService(
          registryRepository,
          versionRepository,
          dataSource,
          tenantService as TenantService,
          documentBundleService as DocumentBundleService,
          documentStorageService as DocumentStorageService,
        );
        queryBuilder.getOne.mockResolvedValueOnce(
          makeEntry({
            module: 'training',
            entity_id: 'trn-valid-until',
            document_code: 'TRN-2026-DEC27',
          }),
        );

        const res = await docService.validatePublicDocument({
          code: 'TRN-2026-DEC27',
          companyId: 'company-1',
        });

        expect(res).toMatchObject({
          valid: true,
          document: {
            // 27/12/2028 23:59:59 em America/Sao_Paulo (-03:00)
            valid_until: '2028-12-28T02:59:59.000Z',
          },
        });
      }
    });

    it('omite detalhes sensíveis ou redundantes da CAT (Tipo, Gravidade e Número)', async () => {
      const cat = {
        id: 'cat-privacy-1',
        numero: 'CAT-2026-009',
        data_ocorrencia: new Date('2026-04-01T12:00:00.000Z'),
        status: 'investigacao',
        tipo: 'tipico',
        gravidade: 'leve',
        company: { razao_social: 'Construtora Ômega' },
        site: { nome: 'Obra Norte' },
      };
      const { dataSource } = createDataSourceHarness(
        new Map<unknown, Record<string, jest.Mock>>([
          [Cat, { findOne: jest.fn().mockResolvedValue(cat) }],
        ]),
      );
      const docService = new DocumentRegistryService(
        registryRepository,
        versionRepository,
        dataSource,
        tenantService as TenantService,
        documentBundleService as DocumentBundleService,
        documentStorageService as DocumentStorageService,
      );
      queryBuilder.getOne.mockResolvedValueOnce(
        makeEntry({
          module: 'cat',
          entity_id: 'cat-privacy-1',
          title: 'CAT #CAT-2026-009 — João',
          document_code: 'CAT-2026-009',
        }),
      );

      const res = await docService.validatePublicDocument({
        code: 'CAT-2026-009',
        companyId: 'company-1',
      });

      expect(res.valid).toBe(true);
      if (res.valid) {
        expect(res.document.status_label).toBe('Em Investigação');
        expect(res.document.details).toBeUndefined();
        const serialized = JSON.stringify(res.document);
        expect(serialized).not.toContain('tipico');
        expect(serialized).not.toContain('leve');
      }
    });

    it('mapeia status e detalhes para português legível sem enums em CAIXA ALTA, underscores nem códigos brutos', async () => {
      const storedCodes = new Set([
        'ABERTA',
        'EM_ANDAMENTO',
        'AGUARDANDO_VALIDACAO',
        'ENCERRADA',
        'medio',
        'baixo',
        'alto',
        'critico',
        'tipico',
        'leve',
        'manha',
        'tarde',
        'noite',
        'integral',
        'rascunho',
        'alinhado',
        'executado',
        'tratada',
        'analisada',
        'arquivado',
        'arquivada',
        'entregue',
        'devolvido',
        'substituido',
        'aberta',
        'investigacao',
        'fechada',
        'enviado',
        'aprovado',
        'cancelado',
        'interna',
        'externa',
      ]);

      const cases: Array<{
        module:
          'nonconformity' | 'arr' | 'did' | 'cat' | 'audit' | 'rdo' | 'epi';
        entity: unknown;
        row: Record<string, unknown>;
        expectedStatus: string;
        expectedDetail?: { label: string; value: string };
      }> = [
        {
          module: 'nonconformity',
          entity: NonConformity,
          row: {
            id: 'nc-pt',
            codigo_nc: 'NC-1',
            status: 'ENCERRADA',
            risco_nivel: 'medio',
            local_setor_area: 'Almoxarifado',
            data_identificacao: '2026-04-01',
            company: { razao_social: 'Co' },
          },
          expectedStatus: 'Encerrada',
          expectedDetail: { label: 'Classificação', value: 'Médio' },
        },
        {
          module: 'nonconformity',
          entity: NonConformity,
          row: {
            id: 'nc-aguardando',
            codigo_nc: 'NC-2',
            status: 'AGUARDANDO_VALIDACAO',
            risco_nivel: 'CRITICO',
            local_setor_area: 'Área Elétrica',
            data_identificacao: '2026-04-01',
            company: { razao_social: 'Co' },
          },
          expectedStatus: 'Aguardando Validação',
          expectedDetail: { label: 'Classificação', value: 'Crítico' },
        },
        {
          module: 'arr',
          entity: Arr,
          row: {
            id: 'arr-pt',
            titulo: 'ARR Montagem',
            status: 'tratada',
            nivel_risco: 'medio',
            data: '2026-04-01',
            company: { razao_social: 'Co' },
          },
          expectedStatus: 'Tratada',
          expectedDetail: { label: 'Nível de risco', value: 'Médio' },
        },
        {
          module: 'did',
          entity: Did,
          row: {
            id: 'did-pt',
            titulo: 'DID Campo',
            status: 'alinhado',
            turno: 'manha',
            data: '2026-04-01',
            company: { razao_social: 'Co' },
          },
          expectedStatus: 'Alinhado',
          expectedDetail: { label: 'Turno', value: 'Manhã' },
        },
        {
          module: 'cat',
          entity: Cat,
          row: {
            id: 'cat-pt',
            numero: 'CAT-9',
            status: 'aberta',
            tipo: 'tipico',
            gravidade: 'leve',
            data_ocorrencia: '2026-04-01',
            company: { razao_social: 'Co' },
          },
          expectedStatus: 'Aberta',
        },
        {
          module: 'audit',
          entity: Audit,
          row: {
            id: 'aud-pt',
            titulo: 'Auditoria Interna',
            tipo_auditoria: 'interna',
            data_auditoria: '2026-04-01',
            company: { razao_social: 'Co' },
          },
          expectedStatus: 'Emitido',
          expectedDetail: { label: 'Tipo', value: 'Interna' },
        },
        {
          module: 'rdo',
          entity: Rdo,
          row: {
            id: 'rdo-pt',
            numero: 'Rdo 1',
            status: 'aprovado',
            data: '2026-04-01',
            company: { razao_social: 'Co' },
          },
          expectedStatus: 'Aprovado',
        },
        {
          module: 'epi',
          entity: EpiAssignment,
          row: {
            id: 'epi-pt',
            status: 'substituido',
            entregue_em: '2026-04-01',
            nome_trabalhador: 'Carlos Silva',
            company: { razao_social: 'Co' },
          },
          expectedStatus: 'Substituído',
        },
      ];

      for (const c of cases) {
        const { dataSource } = createDataSourceHarness(
          new Map<unknown, Record<string, jest.Mock>>([
            [c.entity, { findOne: jest.fn().mockResolvedValue(c.row) }],
          ]),
        );
        const docService = new DocumentRegistryService(
          registryRepository,
          versionRepository,
          dataSource,
          tenantService as TenantService,
          documentBundleService as DocumentBundleService,
          documentStorageService as DocumentStorageService,
        );
        queryBuilder.getOne.mockResolvedValueOnce(
          makeEntry({
            module: c.module,
            entity_id: String(c.row.id),
            document_code: `DOC-${String(c.row.id)}`,
          }),
        );

        const res = await docService.validatePublicDocument({
          code: `DOC-${String(c.row.id)}`,
          companyId: 'company-1',
        });

        expect(res.valid).toBe(true);
        if (!res.valid) continue;

        expect(res.document.status_label).toBe(c.expectedStatus);
        if (c.expectedDetail) {
          expect(res.document.details).toContainEqual(c.expectedDetail);
        }

        const valuesToCheck = [
          res.document.status_label,
          ...(res.document.details ?? []).map((d) => d.value),
        ].filter((v): v is string => Boolean(v));

        for (const value of valuesToCheck) {
          expect(value).not.toContain('_');
          expect(storedCodes.has(value)).toBe(false);
          if (/[A-Za-zÀ-ÿ]{2,}/.test(value)) {
            expect(value).not.toBe(value.toUpperCase());
          }
        }
      }
    });

    it('expõe valid_until null para os demais módulos e rejeita tenant divergente', async () => {
      const moduleCases: Array<{
        module:
          | 'did'
          | 'arr'
          | 'epi'
          | 'report'
          | 'photographic_report'
          | 'checklist'
          | 'cat'
          | 'dossier'
          | 'audit'
          | 'nonconformity'
          | 'rdo';
        entity: unknown;
        row: Record<string, unknown>;
        expectedType: string;
      }> = [
        {
          module: 'did',
          entity: Did,
          row: {
            id: 'd1',
            titulo: 'DID Manhã',
            data: '2026-04-01',
            status: 'alinhado',
            company: { razao_social: 'Co' },
            site: { nome: 'Obra' },
          },
          expectedType: 'Diálogo de Início de Dia (DID)',
        },
        {
          module: 'arr',
          entity: Arr,
          row: {
            id: 'a1',
            titulo: 'ARR Imediata',
            data: '2026-04-01',
            status: 'tratada',
            nivel_risco: 'Médio',
            company: { razao_social: 'Co' },
            site: { nome: 'Obra' },
          },
          expectedType: 'Análise Rápida de Risco (ARR)',
        },
        {
          module: 'epi',
          entity: EpiAssignment,
          row: {
            id: 'e1',
            entregue_em: new Date('2026-04-01T12:00:00.000Z'),
            status: 'entregue',
            nome_trabalhador: 'Marcos Retido',
            epi: { nome: 'Capacete' },
            company: { razao_social: 'Co' },
          },
          expectedType: 'Ficha de Entrega de EPI',
        },
        {
          module: 'report',
          entity: Report,
          row: {
            id: 'rep1',
            titulo: 'Relatório Abril',
            mes: 4,
            ano: 2026,
            company: { razao_social: 'Co' },
          },
          expectedType: 'Relatório Mensal',
        },
        {
          module: 'photographic_report',
          entity: PhotographicReport,
          row: {
            id: 'pr1',
            project_name: 'Inspeção Galpão',
            unit_name: 'Unidade 2',
            start_date: '2026-04-01',
            status: PhotographicReportStatus.FINALIZADO,
            company: { razao_social: 'Co' },
          },
          expectedType: 'Relatório Fotográfico',
        },
        {
          module: 'checklist',
          entity: Checklist,
          row: {
            id: 'c1',
            titulo: 'Checklist Andaime',
            data: '2026-04-01',
            status: 'Conforme',
            company: { razao_social: 'Co' },
            site: { nome: 'Obra' },
          },
          expectedType: 'Checklist',
        },
        {
          module: 'cat',
          entity: Cat,
          row: {
            id: 'cat1',
            numero: 'CAT-01',
            data_ocorrencia: new Date('2026-04-01T12:00:00.000Z'),
            status: 'aberta',
            tipo: 'tipico',
            gravidade: 'leve',
            company: { razao_social: 'Co' },
          },
          expectedType: 'CAT — Comunicação de Acidente de Trabalho',
        },
        {
          module: 'dossier',
          entity: Site,
          row: { id: 'site-1', nome: 'Obra Dossiê' },
          expectedType: 'Dossiê de Documentos',
        },
        {
          module: 'audit',
          entity: Audit,
          row: {
            id: 'aud1',
            titulo: 'Auditoria NR-12',
            data_auditoria: '2026-04-01',
            tipo_auditoria: 'interna',
            company: { razao_social: 'Co' },
            site: { nome: 'Obra' },
          },
          expectedType: 'Auditoria',
        },
        {
          module: 'nonconformity',
          entity: NonConformity,
          row: {
            id: 'nc1',
            codigo_nc: 'NC-2026-14-ABCD1234',
            data_identificacao: '2026-04-01',
            status: 'Aberta',
            company: { razao_social: 'Co' },
          },
          expectedType: 'Não Conformidade',
        },
        {
          module: 'rdo',
          entity: Rdo,
          row: {
            id: 'rdo1',
            numero: 'RDO-01',
            data: '2026-04-01',
            status: 'aprovado',
            company: { razao_social: 'Co' },
            site: { nome: 'Obra' },
          },
          expectedType: 'RDO — Relatório Diário de Obra',
        },
      ];

      for (const item of moduleCases) {
        const repos = new Map<unknown, Record<string, jest.Mock>>([
          [item.entity, { findOne: jest.fn().mockResolvedValue(item.row) }],
          [
            Company,
            {
              findOne: jest.fn().mockResolvedValue({ razao_social: 'Co' }),
            },
          ],
        ]);
        const { dataSource } = createDataSourceHarness(repos);
        const docService = new DocumentRegistryService(
          registryRepository,
          versionRepository,
          dataSource,
          tenantService as TenantService,
          documentBundleService as DocumentBundleService,
          documentStorageService as DocumentStorageService,
        );
        queryBuilder.getOne.mockResolvedValue(
          makeEntry({
            module: item.module,
            entity_id: String(item.row.id),
            document_type: item.module === 'dossier' ? 'dossier-site' : 'pdf',
            document_code: `CODE-${item.module.toUpperCase()}`,
          }),
        );

        const res = await docService.validatePublicDocument({
          code: `CODE-${item.module.toUpperCase()}`,
          companyId: 'company-1',
        });

        expect(res).toMatchObject({
          valid: true,
          document: {
            type_label: item.expectedType,
            valid_until: null,
          },
        });
      }

      queryBuilder.getOne.mockResolvedValueOnce(null);
      const { dataSource } = createDataSourceHarness(new Map());
      const docService = new DocumentRegistryService(
        registryRepository,
        versionRepository,
        dataSource,
        tenantService as TenantService,
        documentBundleService as DocumentBundleService,
        documentStorageService as DocumentStorageService,
      );
      await expect(
        docService.validatePublicDocument({
          code: 'PT-OUTRO-TENANT',
          companyId: 'company-2',
        }),
      ).resolves.toEqual({
        valid: false,
        message: 'Documento inválido ou não encontrado.',
      });
    });

    it('gera fallback NC- e AUD- no registry e mantém validação de códigos legados NONCONFORMITY- e AUDIT-', async () => {
      const saveRegistry = jest.fn((entity: DocumentRegistryEntry) =>
        Promise.resolve(entity),
      );
      const saveVersion = jest.fn((entity: DocumentRegistryVersionEntry) =>
        Promise.resolve(entity),
      );
      const manager = {
        getRepository: jest.fn((entity: unknown) => {
          if (entity === DocumentRegistryEntry) {
            return {
              findOne: jest.fn().mockResolvedValue(null),
              create: jest.fn(() => new DocumentRegistryEntry()),
              save: saveRegistry,
            };
          }
          if (entity === DocumentRegistryVersionEntry) {
            return {
              findOne: jest.fn().mockResolvedValue(null),
              create: jest.fn(
                (data: Partial<DocumentRegistryVersionEntry>) =>
                  data as DocumentRegistryVersionEntry,
              ),
              save: saveVersion,
            };
          }
          return {};
        }),
        query: jest.fn().mockResolvedValue([]),
      } as unknown as EntityManager;

      const auditEntry = await service.upsertWithManager(manager, {
        companyId: 'company-1',
        module: 'audit',
        entityId: '11111111-2222-3333-4444-555555555555',
        title: 'Auditoria Teste',
        documentDate: new Date('2026-04-10T12:00:00.000Z'),
        fileKey: 'documents/company-1/audit/1.pdf',
        fileBuffer: Buffer.from('%PDF'),
      });
      const ncEntry = await service.upsertWithManager(manager, {
        companyId: 'company-1',
        module: 'nonconformity',
        entityId: 'aaaa1111-2222-3333-4444-555555555555',
        title: 'NC Teste',
        documentDate: new Date('2026-04-10T12:00:00.000Z'),
        fileKey: 'documents/company-1/nc/1.pdf',
        fileBuffer: Buffer.from('%PDF'),
      });

      expect(auditEntry.document_code).toBe('AUD-2026-15-11111111');
      expect(ncEntry.document_code).toBe('NC-2026-15-AAAA1111');

      const legacyRepos = new Map<unknown, Record<string, jest.Mock>>([
        [
          Audit,
          {
            findOne: jest.fn().mockResolvedValue({
              id: 'aud-leg',
              titulo: 'Auditoria Legada',
              data_auditoria: '2025-05-01',
              company: { razao_social: 'Co' },
            }),
          },
        ],
        [
          NonConformity,
          {
            findOne: jest.fn().mockResolvedValue({
              id: 'nc-leg',
              codigo_nc: 'NC-LEG-1',
              data_identificacao: '2025-05-01',
              status: 'Aberta',
              company: { razao_social: 'Co' },
            }),
          },
        ],
      ]);
      const { dataSource } = createDataSourceHarness(legacyRepos);
      const docService = new DocumentRegistryService(
        registryRepository,
        versionRepository,
        dataSource,
        tenantService as TenantService,
        documentBundleService as DocumentBundleService,
        documentStorageService as DocumentStorageService,
      );

      queryBuilder.getOne.mockResolvedValueOnce(
        makeEntry({
          module: 'audit',
          entity_id: 'aud-leg',
          document_code: 'AUDIT-2025-18-11111111',
        }),
      );
      await expect(
        docService.validatePublicDocument({
          code: 'AUDIT-2025-18-11111111',
          companyId: 'company-1',
        }),
      ).resolves.toMatchObject({
        valid: true,
        document: { code: 'AUDIT-2025-18-11111111' },
      });

      queryBuilder.getOne.mockResolvedValueOnce(
        makeEntry({
          module: 'nonconformity',
          entity_id: 'nc-leg',
          document_code: 'NONCONFORMITY-2025-18-AAAA1111',
        }),
      );
      await expect(
        docService.validatePublicDocument({
          code: 'NONCONFORMITY-2025-18-AAAA1111',
          companyId: 'company-1',
        }),
      ).resolves.toMatchObject({
        valid: true,
        document: { code: 'NONCONFORMITY-2025-18-AAAA1111' },
      });
    });
  });
});
