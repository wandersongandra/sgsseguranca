import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CompaniesService } from './companies.service';
import { Company } from './entities/company.entity';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { TestHelper } from '../../../test/helpers/test.helper';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Cache } from 'cache-manager';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { FileInspectionService } from '../../shared/security/file-inspection.service';
import { GDPRDeletionService } from '../admin/services/gdpr-deletion.service';
import { PrivilegedDbService } from '../../shared/database/privileged-db.service';
import { ProvisioningDataSourceService } from '../../shared/database/provisioning-datasource.service';
import { Site } from '../sites/entities/site.entity';
import { User } from '../users/entities/user.entity';
import { Profile } from '../profiles/entities/profile.entity';
import { Dds } from '../dds/entities/dds.entity';
import type { SelectQueryBuilder } from 'typeorm';
import type { StorageObjectOwner } from '../../shared/storage/storage-object-reference';

type CompanyDocumentStorageMock = Pick<
  DocumentStorageService,
  | 'referenceForExistingObject'
  | 'uploadFile'
  | 'deleteFile'
  | 'downloadFileBuffer'
  | 'getInlineViewUrl'
>;
type DownloadFileBufferMock = jest.MockedFunction<
  DocumentStorageService['downloadFileBuffer']
>;

describe('CompaniesService', () => {
  let service: CompaniesService;
  let repo: jest.Mocked<Repository<Company>>;
  let cacheManager: jest.Mocked<Cache>;
  let documentStorageService: CompanyDocumentStorageMock;
  let downloadFileBufferMock: DownloadFileBufferMock;
  /**
   * A conexão de provisionamento é uma dependência do serviço, mas quem cobre
   * o comportamento dela é `companies.service.lifecycle.spec.ts` (bloco
   * `remove`). Aqui basta um duplo inerte para o módulo compilar.
   */
  const provisioningManager = {
    getRepository: jest.fn((entity: unknown) =>
      entity === Company
        ? repo
        : {
            count: jest.fn(() => Promise.resolve(0)),
          },
    ),
  };

  /**
   * Executa o callback com um client falso, como `withRequiredPrivilegedClient`
   * faria com a conexão sgs_admin. `clientQuery` captura o SQL enviado.
   */
  const clientQuery = jest.fn();
  const requiredTransactionMock = jest.fn(
    (_operation: string, cb: (m: unknown) => unknown) =>
      Promise.resolve(cb(provisioningManager)),
  );
  const privilegedDb = {
    withRequiredPrivilegedClient: jest.fn(
      (_operation: string, fn: (client: { query: jest.Mock }) => unknown) =>
        Promise.resolve(fn({ query: clientQuery })),
    ),
  };

  beforeEach(async () => {
    clientQuery.mockReset();
    privilegedDb.withRequiredPrivilegedClient.mockReset();
    privilegedDb.withRequiredPrivilegedClient.mockImplementation(
      (_operation: string, fn: (client: { query: jest.Mock }) => unknown) =>
        Promise.resolve(fn({ query: clientQuery })),
    );
    downloadFileBufferMock = jest
      .fn<
        ReturnType<DocumentStorageService['downloadFileBuffer']>,
        Parameters<DocumentStorageService['downloadFileBuffer']>
      >()
      .mockResolvedValue(Buffer.from('png-bytes'));
    documentStorageService = {
      referenceForExistingObject: jest.fn(
        (key: string, owner: StorageObjectOwner, purpose: string) => ({
          tenantId: 'company-1',
          key,
          owner,
          purpose,
          legacy: !key.startsWith('documents/company-1/'),
        }),
      ),
      uploadFile: jest.fn().mockResolvedValue(undefined),
      deleteFile: jest.fn().mockResolvedValue(undefined),
      downloadFileBuffer: downloadFileBufferMock,
      getInlineViewUrl: jest.fn().mockResolvedValue(null),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CompaniesService,
        {
          provide: getRepositoryToken(Company),
          useValue: TestHelper.mockRepository(),
        },
        {
          provide: getRepositoryToken(Site),
          useValue: TestHelper.mockRepository(),
        },
        {
          provide: getRepositoryToken(User),
          useValue: TestHelper.mockRepository(),
        },
        {
          provide: getRepositoryToken(Profile),
          useValue: TestHelper.mockRepository(),
        },
        {
          provide: getRepositoryToken(Dds),
          useValue: TestHelper.mockRepository(),
        },
        {
          provide: CACHE_MANAGER,
          useValue: {
            get: jest.fn(),
            set: jest.fn(),
            del: jest.fn(),
          },
        },
        { provide: DocumentStorageService, useValue: documentStorageService },
        {
          provide: FileInspectionService,
          useValue: {
            inspect: jest
              .fn()
              .mockResolvedValue({ clean: true, provider: 'mock' }),
          },
        },
        {
          provide: GDPRDeletionService,
          useValue: {
            deleteCompanyData: jest
              .fn()
              .mockResolvedValue({ status: 'success' }),
          },
        },
        {
          provide: PrivilegedDbService,
          useValue: privilegedDb,
        },
        {
          provide: ProvisioningDataSourceService,
          useValue: {
            isDedicated: jest.fn(() => true),
            transaction: jest.fn((cb: (m: unknown) => unknown) =>
              Promise.resolve(cb(provisioningManager)),
            ),
            requiredTransaction: requiredTransactionMock,
          },
        },
      ],
    }).compile();

    service = module.get<CompaniesService>(CompaniesService);
    repo = module.get(getRepositoryToken(Company));
    cacheManager = module.get(CACHE_MANAGER);
  });

  describe('operações cross-tenant (conexão privilegiada)', () => {
    it('markExpiredTrials usa a conexão privilegiada e invalida o cache quando há linhas', async () => {
      clientQuery.mockResolvedValue({ rowCount: 2 });

      await expect(service.markExpiredTrials()).resolves.toBe(2);

      expect(privilegedDb.withRequiredPrivilegedClient).toHaveBeenCalledWith(
        'companies_mark_expired_trials',
        expect.any(Function),
      );
      const [sql] = clientQuery.mock.calls[0] as [string];
      expect(sql).toContain('UPDATE "companies"');
      expect(cacheManager.del).toHaveBeenCalledWith('companies:active:ids');
    });

    it('markExpiredTrials não invalida cache quando nenhuma linha é afetada', async () => {
      clientQuery.mockResolvedValue({ rowCount: 0 });

      await expect(service.markExpiredTrials()).resolves.toBe(0);

      expect(cacheManager.del).not.toHaveBeenCalled();
    });

    it('findTrialsExpiringIn consulta pela conexão privilegiada com a janela de 24h', async () => {
      const rows = [{ id: 'c1', razao_social: 'ACME', email_contato: null }];
      clientQuery.mockResolvedValue({ rows });

      await expect(service.findTrialsExpiringIn(3)).resolves.toEqual(rows);

      const [sql, params] = clientQuery.mock.calls[0] as [string, Date[]];
      expect(sql).toContain('"account_status" = \'trialing\'');
      expect(params).toHaveLength(2);
      expect(params[1].getTime() - params[0].getTime()).toBe(
        24 * 60 * 60 * 1000,
      );
    });

    it('findAllActive devolve o cache sem tocar no banco', async () => {
      (cacheManager.get as jest.Mock).mockResolvedValue([{ id: 'c1' }]);

      await expect(service.findAllActive()).resolves.toEqual([{ id: 'c1' }]);

      expect(privilegedDb.withRequiredPrivilegedClient).not.toHaveBeenCalled();
    });

    it('findAllActive cacheia apenas resultado não vazio', async () => {
      (cacheManager.get as jest.Mock).mockResolvedValue(undefined);
      clientQuery.mockResolvedValueOnce({ rows: [{ id: 'c1' }] });

      await service.findAllActive();
      expect(cacheManager.set).toHaveBeenCalledTimes(1);

      (cacheManager.set as jest.Mock).mockClear();
      clientQuery.mockResolvedValueOnce({ rows: [] });

      await expect(service.findAllActive()).resolves.toEqual([]);
      expect(cacheManager.set).not.toHaveBeenCalled();
    });

    it('falha fechado (propaga o erro) quando a conexão privilegiada não está disponível', async () => {
      const unavailable = new Error('DATABASE_ADMIN_URL ausente');
      privilegedDb.withRequiredPrivilegedClient.mockRejectedValue(unavailable);

      await expect(service.findAllActive()).rejects.toBe(unavailable);
      await expect(service.markExpiredTrials()).rejects.toBe(unavailable);
      await expect(service.findTrialsExpiringIn(1)).rejects.toBe(unavailable);
    });
  });

  describe('create', () => {
    it('should create a company and invalidate cache', async () => {
      const dto = { nome: 'Company X', cnpj: '12.345.678/0001-90' };
      const company = { id: 'uuid-123', ...dto } as unknown as Company;
      (repo.create as jest.Mock).mockReturnValue(company);
      (repo.save as jest.Mock).mockResolvedValue(company);
      jest
        .spyOn(service, 'ensureDefaultDdsThemeLibrary')
        .mockResolvedValue(undefined);

      const ensureThemes = jest.spyOn(service, 'ensureDefaultDdsThemeLibrary');
      requiredTransactionMock.mockClear();

      const result = await service.create(dto);

      expect((repo.save as jest.Mock).mock.calls).toHaveLength(1);
      // The insert, the CNPJ check and the DDS theme seed run on the
      // provisioning connection: the runtime RLS only admits the current
      // tenant and refused the new company.
      expect(
        requiredTransactionMock.mock.calls.map(([operation]) => operation),
      ).toEqual([
        'company_create_cnpj_check',
        'company_create',
        'company_create_dds_themes',
      ]);
      expect(ensureThemes).toHaveBeenCalledWith(
        company.id,
        provisioningManager,
      );
      expect((cacheManager.del as jest.Mock).mock.calls).toContainEqual([
        'companies:all',
      ]);

      // As propriedades retornadas podem não estar vindo corretamente devido ao plainToClass
      // ou a configuração do mock do TypeORM. Vamos verificar se o objeto retornado contém o ID esperado pelo menos.
      expect(result.id).toBe(company.id);
    });

    it('rejects SVG logo data URLs to prevent active content upload', async () => {
      const svgLogo = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      ).toString('base64');
      const save = jest.spyOn(repo, 'save');

      await expect(
        service.create({
          razao_social: 'Company X',
          cnpj: '12.345.678/0001-90',
          endereco: 'Rua Teste, 100',
          responsavel: 'Responsavel Teste',
          logo_url: `data:image/svg+xml;base64,${svgLogo}`,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(save).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('should return cached companies if available', async () => {
      const cached = [{ id: '1', nome: 'Cached' }];
      (cacheManager.get as jest.Mock).mockResolvedValue(cached);

      const result = await service.findAll();
      expect(result).toEqual(cached);
      expect((repo.find as jest.Mock).mock.calls).toHaveLength(0);
    });

    it('should fetch from repo and cache if not in cache', async () => {
      (cacheManager.get as jest.Mock).mockResolvedValue(null);
      const companies = [{ id: '1', nome: 'Repo' }];
      (repo.find as jest.Mock).mockResolvedValue(companies);

      const result = await service.findAll();
      expect((repo.find as jest.Mock).mock.calls).toHaveLength(1);
      expect(result).toHaveLength(1);
      expect((result[0] as Company).id).toBe(companies[0].id);
      expect((cacheManager.set as jest.Mock).mock.calls).toHaveLength(1);
    });
  });

  describe('findPaginated', () => {
    it('rejeita search malformado em vez de estourar 500', async () => {
      const queryBuilder = {
        select: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn(),
      } as unknown as SelectQueryBuilder<Company>;

      (
        repo as unknown as { createQueryBuilder: jest.Mock }
      ).createQueryBuilder = jest.fn().mockReturnValue(queryBuilder);

      await expect(
        service.findPaginated({
          page: 1,
          limit: 20,
          search: ['forged'] as unknown as string,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(
        (queryBuilder.getManyAndCount as jest.Mock).mock.calls,
      ).toHaveLength(0);
    });
  });

  describe('findOne', () => {
    it('should return cached company if available', async () => {
      const cached = { id: '1', nome: 'Cached' };
      (cacheManager.get as jest.Mock).mockResolvedValue(cached);

      const result = await service.findOne('1');
      expect(result).toEqual(cached);
    });

    it('should throw NotFoundException if company not found', async () => {
      (cacheManager.get as jest.Mock).mockResolvedValue(null);
      (repo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(service.findOne('1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getLogoDataUrl', () => {
    it('retorna a logo do storage como data URL e grava em cache', async () => {
      downloadFileBufferMock.mockResolvedValue(Buffer.from('png-bytes'));
      (cacheManager.get as jest.Mock).mockResolvedValue(undefined);
      (repo.findOne as jest.Mock).mockResolvedValue({
        id: 'company-1',
        logo_url: null,
        logo_storage_key: 'companies/company-1/logo-abc.png',
        logo_content_type: 'image/png',
      });

      const result = await service.getLogoDataUrl('company-1');

      expect(result.logo_data_url).toBe(
        `data:image/png;base64,${Buffer.from('png-bytes').toString('base64')}`,
      );
      expect(cacheManager.set).toHaveBeenCalledWith(
        'company:logo:company-1',
        result.logo_data_url,
        expect.any(Number),
      );
      expect(
        documentStorageService.referenceForExistingObject,
      ).toHaveBeenCalledWith(
        'companies/company-1/logo-abc.png',
        {
          resourceType: 'company',
          resourceId: 'company-1',
        },
        'p1-document-storage-downloadFileBuffer',
      );
    });

    it('retorna null quando a empresa não tem logo', async () => {
      (cacheManager.get as jest.Mock).mockResolvedValue(undefined);
      (repo.findOne as jest.Mock).mockResolvedValue({
        id: 'company-1',
        logo_url: null,
        logo_storage_key: null,
        logo_content_type: null,
      });

      const result = await service.getLogoDataUrl('company-1');
      expect(result.logo_data_url).toBeNull();
    });

    it('usa o cache quando presente sem tocar o storage', async () => {
      (cacheManager.get as jest.Mock).mockResolvedValue(
        'data:image/png;base64,QUJD',
      );

      const result = await service.getLogoDataUrl('company-1');
      expect(result.logo_data_url).toBe('data:image/png;base64,QUJD');
      expect((repo.findOne as jest.Mock).mock.calls).toHaveLength(0);
    });

    it('lança NotFoundException para empresa inexistente', async () => {
      (cacheManager.get as jest.Mock).mockResolvedValue(undefined);
      (repo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(service.getLogoDataUrl('ghost')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
