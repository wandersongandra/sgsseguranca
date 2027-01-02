/* eslint-disable @typescript-eslint/unbound-method */
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EntityManager, IsNull, Repository } from 'typeorm';
import { DidsService } from './dids.service';
import { Did, DidStatus, DID_ALLOWED_TRANSITIONS } from './entities/did.entity';
import { StaleEntityVersionException } from '../../shared/database/row-version.util';
import { User } from '../users/entities/user.entity';
import { TenantService } from '../../shared/tenant/tenant.service';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { DocumentGovernanceService } from '../document-registry/document-governance.service';
import { markAuthorizedStorageReference } from '../../shared/storage/storage-object-reference';

type RegisterFinalDocumentInput = Parameters<
  DocumentGovernanceService['registerFinalDocument']
>[0];

describe('DidsService', () => {
  let service: DidsService;
  let didRepository: jest.Mocked<Repository<Did>>;
  let lockRepository: { findOne: jest.Mock; save: jest.Mock };
  let usersRepository: jest.Mocked<Repository<User>>;
  let tenantService: Partial<TenantService>;
  let documentStorageService: Partial<DocumentStorageService>;
  let documentGovernanceService: Partial<DocumentGovernanceService>;
  let publicValidationGrantService: { issueToken: jest.Mock };

  beforeEach(() => {
    didRepository = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn((input: Did) => Promise.resolve(input)),
      create: jest.fn((input: Partial<Did>) => input),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<Did>>;

    usersRepository = {
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<User>>;

    // Gravação do `update`/`updateStatus` (guard de row_version): leitura com
    // lock + `save` pelo repositório do manager da transação.
    lockRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn((input: unknown) => Promise.resolve(input)),
    };
    (didRepository as unknown as { manager: unknown }).manager = {
      transaction: jest.fn((callback: (manager: unknown) => unknown) =>
        callback({ getRepository: () => lockRepository }),
      ),
    };

    tenantService = {
      getTenantId: jest.fn().mockReturnValue('company-1'),
    };

    documentStorageService = {
      generateDocumentKey: jest.fn(
        (companyId: string, module: string, entityId: string) =>
          `documents/${companyId}/${module}/${entityId}/did-final.pdf`,
      ),
      referenceForExistingObject: jest.fn((key: string) => ({
        tenantId: 'company-1',
        key,
        owner: { resourceType: 'test', resourceId: key },
        purpose: 'test',
        legacy: !key.startsWith('documents/company-1/'),
      })),
      uploadFile: jest.fn(() => Promise.resolve()),
      uploadFileWithCapability: jest.fn((reference) =>
        Promise.resolve(markAuthorizedStorageReference(reference)),
      ),
      downloadFileBuffer: jest.fn().mockResolvedValue(Buffer.from('img')),
      deleteFile: jest.fn(() => Promise.resolve()),
      getSignedUrl: jest.fn(() =>
        Promise.resolve('https://signed.example/pdf'),
      ),
    };

    documentGovernanceService = {
      registerFinalDocument: jest.fn(),
      removeFinalDocumentReference: jest.fn(),
    };

    publicValidationGrantService = {
      issueToken: jest.fn().mockResolvedValue('token-mock'),
    };

    service = new DidsService(
      didRepository,
      usersRepository,
      tenantService as TenantService,
      documentStorageService as DocumentStorageService,
      documentGovernanceService as DocumentGovernanceService,
      publicValidationGrantService as unknown as import('../../shared/services/public-validation-grant.service').PublicValidationGrantService,
    );
  });

  describe('conferência de row_version (F20)', () => {
    const [nextStatus] = DID_ALLOWED_TRANSITIONS[DidStatus.RASCUNHO];

    /** DID lido na versão `loadedVersion`, sem PDF final, em rascunho. */
    const arrange = (loadedVersion: number) => {
      tenantService.getContext = jest.fn(() => ({
        companyId: 'company-1',
        isSuperAdmin: true,
        siteScope: 'all',
        siteIds: [],
      }));
      didRepository.findOne.mockResolvedValue({
        id: 'did-1',
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        status: DidStatus.RASCUNHO,
        pdf_file_key: null,
        participants: [{ id: 'user-1' }],
        row_version: loadedVersion,
      } as unknown as Did);
      // A validação de relações não é o assunto destes testes.
      jest
        .spyOn(
          service as unknown as {
            assertRelationsBelongToCompany: () => Promise<void>;
          },
          'assertRelationsBelongToCompany',
        )
        .mockResolvedValue(undefined);
    };

    describe('updateStatus', () => {
      it('trava a linha (FOR UPDATE, só id e row_version) e só então grava', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'did-1',
          row_version: 4,
        });

        await service.updateStatus('did-1', nextStatus);

        expect(lockRepository.findOne).toHaveBeenCalledWith({
          where: { id: 'did-1' },
          select: { id: true, row_version: true },
          lock: { mode: 'pessimistic_write' },
          loadEagerRelations: false,
        });
        expect(lockRepository.save).toHaveBeenCalledWith(
          expect.objectContaining({ status: nextStatus }),
        );
      });

      it('409 e nada gravado quando um attachPdf confirmou depois da leitura', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'did-1',
          row_version: 5,
        });

        await expect(
          service.updateStatus('did-1', nextStatus),
        ).rejects.toBeInstanceOf(StaleEntityVersionException);

        expect(lockRepository.save).not.toHaveBeenCalled();
      });
    });

    describe('update', () => {
      it('trava a linha e grava quando a versão lida ainda é a atual', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'did-1',
          row_version: 4,
        });

        await service.update('did-1', { titulo: 'Novo título' });

        expect(lockRepository.save).toHaveBeenCalledTimes(1);
      });

      it('409 e nada gravado quando outra requisição alterou o DID depois da leitura', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'did-1',
          row_version: 5,
        });

        await expect(
          service.update('did-1', { titulo: 'Novo título' }),
        ).rejects.toBeInstanceOf(StaleEntityVersionException);

        expect(lockRepository.save).not.toHaveBeenCalled();
      });

      it('um payload com row_version não engana a conferência', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'did-1',
          row_version: 5,
        });

        await expect(
          service.update('did-1', {
            titulo: 'Novo título',
            row_version: 5,
          } as never),
        ).rejects.toBeInstanceOf(StaleEntityVersionException);
      });

      it('bloqueia alteração do conteúdo depois da execução', async () => {
        arrange(4);
        lockRepository.findOne.mockResolvedValue({
          id: 'did-1',
          row_version: 4,
        });
        didRepository.findOne.mockResolvedValue({
          id: 'did-1',
          company_id: 'company-1',
          site_id: 'site-1',
          responsavel_id: 'user-1',
          status: DidStatus.EXECUTADO,
          pdf_file_key: null,
          participants: [{ id: 'user-1' }],
          row_version: 4,
        } as unknown as Did);

        await expect(
          service.update('did-1', { titulo: 'Título alterado' }),
        ).rejects.toBeInstanceOf(ConflictException);

        expect(lockRepository.save).not.toHaveBeenCalled();
      });
    });
  });

  it('bloqueia exclusão de DID executado, mesmo sem PDF final', async () => {
    tenantService.getContext = jest.fn(() => ({
      companyId: 'company-1',
      isSuperAdmin: true,
      siteScope: 'all',
      siteIds: [],
    }));
    didRepository.findOne.mockResolvedValue({
      id: 'did-1',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: DidStatus.EXECUTADO,
      pdf_file_key: null,
      participants: [{ id: 'user-1' }],
      row_version: 4,
    } as unknown as Did);

    await expect(service.remove('did-1')).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).not.toHaveBeenCalled();
  });

  it('rejeita company_id forjado no payload ao criar DID', async () => {
    await expect(
      service.create({
        titulo: 'DID operação de içamento',
        data: '2026-04-15',
        atividade_principal: 'Içamento de componentes',
        atividades_planejadas:
          'Movimentação controlada com sinalização e spotter.',
        riscos_operacionais: 'Esmagamento, colisão e queda de carga suspensa.',
        controles_planejados:
          'Isolamento da área, sinaleiro e checklist pré-uso.',
        site_id: '11111111-1111-4111-8111-111111111111',
        responsavel_id: '22222222-2222-4222-8222-222222222222',
        participants: ['33333333-3333-4333-8333-333333333333'],
        company_id: 'tenant-forjado',
      } as never),
    ).rejects.toThrow(BadRequestException);

    expect(didRepository.create).not.toHaveBeenCalled();
  });

  it('findPaginated: retorna vazio sem 400 quando usuario de obra nao tem site no contexto', async () => {
    const queryBuilder = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
      getCount: jest.fn().mockResolvedValue(0),
    };
    didRepository.createQueryBuilder.mockReturnValue(queryBuilder as never);
    tenantService.getContext = jest.fn(() => ({
      companyId: 'company-1',
      userId: 'user-tst-sem-obra',
      isSuperAdmin: false,
      siteScope: 'single',
      siteIds: [],
    }));

    await expect(
      service.findPaginated({ page: 1, limit: 10 }),
    ).resolves.toMatchObject({
      data: [],
      total: 0,
    });
    expect(queryBuilder.andWhere).toHaveBeenCalledWith('1 = 0');
    expect(didRepository.find).not.toHaveBeenCalled();
  });

  it('findPaginated: rejeita search malformado em vez de cair em 500', async () => {
    const queryBuilder = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([]),
      getCount: jest.fn().mockResolvedValue(0),
    };
    didRepository.createQueryBuilder.mockReturnValue(queryBuilder as never);

    await expect(
      service.findPaginated({
        page: 1,
        limit: 10,
        search: ['forged'] as unknown as string,
      }),
    ).rejects.toThrow(BadRequestException);

    expect(queryBuilder.getRawMany).not.toHaveBeenCalled();
    expect(queryBuilder.getCount).not.toHaveBeenCalled();
  });

  it('rejeita participante fora da obra selecionada ao criar DID', async () => {
    const siteRepository = {
      findOne: jest.fn(() => Promise.resolve({ id: 'site-1' })),
    };
    const userRepository = {
      find: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'responsavel-1' }])
        .mockResolvedValueOnce([]),
    };
    const userSiteRepository = {
      find: jest.fn(() => Promise.resolve([])),
    };
    (
      didRepository as unknown as {
        manager: { getRepository: jest.Mock };
      }
    ).manager = {
      getRepository: jest
        .fn()
        .mockReturnValueOnce(siteRepository)
        .mockReturnValueOnce(userSiteRepository)
        .mockReturnValueOnce(userRepository)
        .mockReturnValueOnce(userSiteRepository)
        .mockReturnValueOnce(userRepository),
    };

    await expect(
      service.create({
        titulo: 'DID operação de içamento',
        data: '2026-04-15',
        atividade_principal: 'Içamento de componentes',
        atividades_planejadas:
          'Movimentação controlada com sinalização e spotter.',
        riscos_operacionais: 'Esmagamento, colisão e queda de carga suspensa.',
        controles_planejados:
          'Isolamento da área, sinaleiro e checklist pré-uso.',
        site_id: 'site-1',
        responsavel_id: 'responsavel-1',
        participants: ['participante-outra-obra'],
      }),
    ).rejects.toThrow(
      'Participantes informado(s) não pertencem à obra/setor selecionada do documento.',
    );

    expect(didRepository.save).not.toHaveBeenCalled();
  });

  it('permite participante company-scoped ao criar DID', async () => {
    const siteRepository = {
      findOne: jest.fn(() => Promise.resolve({ id: 'site-1' })),
    };
    const userRepository = {
      find: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'responsavel-1' }])
        .mockResolvedValueOnce([{ id: 'participante-company-scoped' }]),
    };
    const userSiteRepository = {
      find: jest.fn(() => Promise.resolve([])),
    };
    (
      didRepository as unknown as {
        manager: { getRepository: jest.Mock };
      }
    ).manager = {
      getRepository: jest
        .fn()
        .mockReturnValueOnce(siteRepository)
        .mockReturnValueOnce(userSiteRepository)
        .mockReturnValueOnce(userRepository)
        .mockReturnValueOnce(userSiteRepository)
        .mockReturnValueOnce(userRepository),
    };

    await expect(
      service.create({
        titulo: 'DID operação de içamento',
        data: '2026-04-15',
        atividade_principal: 'Içamento de componentes',
        atividades_planejadas:
          'Movimentação controlada com sinalização e spotter.',
        riscos_operacionais: 'Esmagamento, colisão e queda de carga suspensa.',
        controles_planejados:
          'Isolamento da área, sinaleiro e checklist pré-uso.',
        site_id: 'site-1',
        responsavel_id: 'responsavel-1',
        participants: ['participante-company-scoped'],
      }),
    ).resolves.toBeTruthy();

    expect(didRepository.save).toHaveBeenCalled();
  });

  it('permite participante vinculado à obra via user_sites ao criar DID', async () => {
    const siteRepository = {
      findOne: jest.fn(() => Promise.resolve({ id: 'site-1' })),
    };
    const userRepository = {
      find: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'responsavel-1' }])
        .mockResolvedValueOnce([{ id: 'participante-vinculado' }]),
    };
    const userSiteRepository = {
      find: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ user_id: 'participante-vinculado' }]),
    };
    (
      didRepository as unknown as {
        manager: { getRepository: jest.Mock };
      }
    ).manager = {
      getRepository: jest
        .fn()
        .mockReturnValueOnce(siteRepository)
        .mockReturnValueOnce(userSiteRepository)
        .mockReturnValueOnce(userRepository)
        .mockReturnValueOnce(userSiteRepository)
        .mockReturnValueOnce(userRepository),
    };

    await expect(
      service.create({
        titulo: 'DID operação de içamento',
        data: '2026-04-15',
        atividade_principal: 'Içamento de componentes',
        atividades_planejadas:
          'Movimentação controlada com sinalização e spotter.',
        riscos_operacionais: 'Esmagamento, colisão e queda de carga suspensa.',
        controles_planejados:
          'Isolamento da área, sinaleiro e checklist pré-uso.',
        site_id: 'site-1',
        responsavel_id: 'responsavel-1',
        participants: ['participante-vinculado'],
      }),
    ).resolves.toBeTruthy();

    expect(didRepository.save).toHaveBeenCalled();
  });

  it('listPeople: retorna funcionarios ativos vinculados a obra selecionada ou sem obra — regra de negocio: obra X exibe apenas seus funcionarios', async () => {
    const queryBuilder = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([
        [
          {
            id: 'user-site-1',
            nome: 'Equipe Site',
            funcao: 'Operador',
            company_id: 'company-1',
            site_id: 'site-1',
            status: true,
          },
          {
            id: 'user-company',
            nome: 'Equipe Global',
            funcao: 'Supervisor',
            company_id: 'company-1',
            site_id: null,
            status: true,
          },
        ],
        2,
      ]),
    };
    usersRepository.createQueryBuilder.mockReturnValue(queryBuilder as never);
    tenantService.getContext = jest.fn(() => ({
      companyId: 'company-1',
      userId: 'user-tst',
      isSuperAdmin: false,
      siteScope: 'single',
      siteIds: ['site-1'],
    }));

    await expect(
      service.listPeople({ page: 1, limit: 100, siteId: 'site-1' }),
    ).resolves.toMatchObject({
      total: 2,
      data: [
        { id: 'user-site-1', site_id: 'site-1' },
        { id: 'user-company', site_id: null },
      ],
    });

    // siteId da obra selecionada gera filtro WHERE — apenas vinculados a essa obra (ou sem obra) aparecem
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('site_id IN (:...siteIds)'),
      { siteIds: ['site-1'] },
    );
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'user.company_id = :tenantId',
      { tenantId: 'company-1' },
    );
  });

  it('listPeople: rejeita uma obra fora do escopo do usuário', async () => {
    const queryBuilder = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    usersRepository.createQueryBuilder.mockReturnValue(queryBuilder as never);
    tenantService.getContext = jest.fn(() => ({
      companyId: 'company-1',
      userId: 'user-tst',
      isSuperAdmin: false,
      siteScope: 'single',
      siteIds: ['site-1'],
    }));

    await expect(
      service.listPeople({ page: 1, limit: 20, siteId: 'site-2' }),
    ).rejects.toThrow('DID fora do escopo de obra do usuário atual.');

    expect(usersRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('emite 20 PDFs finais de DID simultaneamente sem degradar o fluxo governado', async () => {
    const dids = Array.from({ length: 20 }, (_, index) => {
      const didId = `did-${index + 1}`;
      return {
        id: didId,
        titulo: `DID ${index + 1}`,
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        status: DidStatus.ALINHADO,
        data: new Date('2026-04-15'),
        created_at: new Date('2026-04-15T07:00:00.000Z'),
        participants: [{ id: `participant-${index + 1}` }],
        pdf_file_key: null,
        pdf_folder_path: null,
        pdf_original_name: null,
        row_version: 0,
      } as unknown as Did;
    });

    const didMap = new Map(dids.map((did) => [did.id, did]));
    didRepository.findOne.mockImplementation(({ where }) => {
      const candidateId =
        typeof where === 'object' &&
        where !== null &&
        'id' in where &&
        typeof where.id === 'string'
          ? where.id
          : '';
      return Promise.resolve(didMap.get(candidateId) || null);
    });

    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockImplementation(async (input: RegisterFinalDocumentInput) => {
      const update = jest.fn().mockResolvedValue({ affected: 1 });
      const findOne = jest
        .fn()
        .mockResolvedValue({ id: input.entityId, row_version: 0 });
      const manager = {
        getRepository: jest.fn(() => ({ update, findOne })),
      } as unknown as EntityManager;
      await input.persistEntityMetadata?.(manager, `hash-${input.entityId}`);
      return {
        hash: `hash-${input.entityId}`,
        registryEntry: { id: `registry-${input.entityId}` },
      };
    });

    const files = dids.map((did) => ({
      originalname: `${did.id}.pdf`,
      mimetype: 'application/pdf',
      buffer: Buffer.from(`%PDF-${did.id}`),
    })) as Express.Multer.File[];

    const results = await Promise.all(
      dids.map((did, index) =>
        service.attachPdf(did.id, files[index], {
          userId: `emitter-${index + 1}`,
        }),
      ),
    );

    expect(results).toHaveLength(20);
    expect(results.every((result) => result.degraded === false)).toBe(true);
    expect(
      documentStorageService.uploadFileWithCapability,
    ).toHaveBeenCalledTimes(20);
    expect(
      documentGovernanceService.registerFinalDocument,
    ).toHaveBeenCalledTimes(20);
    expect(documentStorageService.generateDocumentKey).toHaveBeenCalledTimes(
      20,
    );
    expect(
      documentGovernanceService.registerFinalDocument,
    ).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        module: 'did',
        entityId: 'did-1',
        createdBy: 'emitter-1',
      }),
    );
  });

  it('bloqueia emissao final quando o DID ainda esta em rascunho', async () => {
    didRepository.findOne.mockResolvedValue({
      id: 'did-rascunho',
      titulo: 'DID rascunho',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: DidStatus.RASCUNHO,
      data: new Date('2026-04-15'),
      created_at: new Date('2026-04-15T07:00:00.000Z'),
      participants: [{ id: 'participant-1' }],
      pdf_file_key: null,
      pdf_folder_path: null,
      pdf_original_name: null,
    } as unknown as Did);

    const file = {
      originalname: 'did-rascunho.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-did-rascunho'),
    } as Express.Multer.File;

    await expect(service.attachPdf('did-rascunho', file)).rejects.toThrow(
      BadRequestException,
    );

    expect(documentStorageService.uploadFile).not.toHaveBeenCalled();
    expect(
      documentGovernanceService.registerFinalDocument,
    ).not.toHaveBeenCalled();
  });

  it('permite emissao final de DID arquivado sem alterar o status arquivado', async () => {
    didRepository.findOne.mockResolvedValue({
      id: 'did-arquivado',
      titulo: 'DID arquivado',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: DidStatus.ARQUIVADO,
      data: new Date('2026-04-15'),
      created_at: new Date('2026-04-15T07:00:00.000Z'),
      participants: [{ id: 'participant-1' }],
      pdf_file_key: null,
      pdf_folder_path: null,
      pdf_original_name: null,
      row_version: 0,
    } as unknown as Did);

    const updateMetadata = jest.fn().mockResolvedValue({ affected: 1 });
    const findOne = jest
      .fn()
      .mockResolvedValue({ id: 'did-arquivado', row_version: 0 });
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockImplementation(async (input: RegisterFinalDocumentInput) => {
      const manager = {
        getRepository: jest.fn(() => ({ update: updateMetadata, findOne })),
      } as unknown as EntityManager;
      await input.persistEntityMetadata?.(manager, 'hash-did-arquivado');
      return {
        hash: 'hash-did-arquivado',
        registryEntry: { id: 'registry-did-arquivado' },
      };
    });

    const file = {
      originalname: 'did-arquivado.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-did-arquivado'),
    } as Express.Multer.File;

    await expect(
      service.attachPdf('did-arquivado', file, { userId: 'emitter-1' }),
    ).resolves.toMatchObject({
      fileKey: 'documents/company-1/did/did-arquivado/did-final.pdf',
      degraded: false,
    });

    expect(
      documentStorageService.uploadFileWithCapability,
    ).toHaveBeenCalledTimes(1);
    expect(
      documentGovernanceService.registerFinalDocument,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'did',
        entityId: 'did-arquivado',
        createdBy: 'emitter-1',
      }),
    );
    expect(updateMetadata).toHaveBeenCalledWith(
      { id: 'did-arquivado', pdf_file_key: IsNull() },
      {
        pdf_file_key: 'documents/company-1/did/did-arquivado/did-final.pdf',
        pdf_folder_path: 'documents/company-1/did/did-arquivado',
        pdf_original_name: 'did-arquivado.pdf',
        status: DidStatus.ARQUIVADO,
      },
    );
  });

  it('bloqueia remocao de DID que ja tem PDF final emitido', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'did-1',
      company_id: 'company-1',
      pdf_file_key: 'documents/did-1.pdf',
    } as unknown as Did);

    await expect(service.remove('did-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  describe('generateFinalPdf', () => {
    const previousFrontendUrl = process.env.FRONTEND_URL;

    beforeEach(() => {
      process.env.FRONTEND_URL = 'https://sgs.test.invalid';
      tenantService.getContext = jest.fn(() => ({
        companyId: 'company-1',
        isSuperAdmin: true,
        siteScope: 'all',
        siteIds: [],
      }));
    });

    afterEach(() => {
      if (previousFrontendUrl === undefined) {
        delete process.env.FRONTEND_URL;
      } else {
        process.env.FRONTEND_URL = previousFrontendUrl;
      }
    });

    const readyDid = (overrides: Partial<Did> = {}) =>
      ({
        id: 'did-gen-1',
        titulo: 'DID emissão servidor',
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        status: DidStatus.ALINHADO,
        data: new Date('2026-04-15'),
        created_at: new Date('2026-04-15T07:00:00.000Z'),
        updated_at: new Date('2026-04-15T07:10:00.000Z'),
        participants: [{ id: 'participant-1', nome: 'Ana' }],
        company: { id: 'company-1', razao_social: 'Empresa Sintética' },
        site: { id: 'site-1', nome: 'Obra Norte' },
        responsavel: { id: 'user-1', nome: 'Resp' },
        pdf_file_key: null,
        pdf_folder_path: null,
        pdf_original_name: null,
        row_version: 2,
        ...overrides,
      }) as unknown as Did;

    it('baixa logo antes do token, promove alinhado para executado e retorna generated: true', async () => {
      const did = readyDid({
        company: {
          id: 'company-1',
          razao_social: 'Empresa Sintética',
          logo_storage_key: 'companies/company-1/logo.png',
          logo_content_type: 'image/png',
        },
      } as Partial<Did>);
      const emitted = readyDid({
        status: DidStatus.EXECUTADO,
        pdf_file_key: 'documents/company-1/did/did-gen-1/did-final.pdf',
        pdf_folder_path: 'documents/company-1/did/did-gen-1',
        pdf_original_name: 'DID.pdf',
      });
      const callOrder: string[] = [];
      (
        documentStorageService.downloadFileBuffer as jest.Mock
      ).mockImplementationOnce(() => {
        callOrder.push('download_logo');
        return Promise.resolve(
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO6Xg8kAAAAASUVORK5CYII=',
            'base64',
          ),
        );
      });
      publicValidationGrantService.issueToken.mockImplementationOnce(() => {
        callOrder.push('issue_token');
        return Promise.resolve('token-did');
      });
      didRepository.findOne
        .mockResolvedValueOnce(did)
        .mockResolvedValueOnce(did)
        .mockResolvedValueOnce(emitted);
      const update = jest.fn().mockResolvedValue({ affected: 1 });
      const findOne = jest
        .fn()
        .mockResolvedValue({ id: 'did-gen-1', row_version: 2 });
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementationOnce(async (input: RegisterFinalDocumentInput) => {
        await input.persistEntityMetadata?.(
          {
            getRepository: () => ({ update, findOne }),
          } as unknown as EntityManager,
          'hash',
        );
        return { hash: 'hash', registryEntry: { id: 'reg-1' } };
      });

      const result = await service.generateFinalPdf('did-gen-1', {
        userId: 'user-1',
      });

      expect(result.generated).toBe(true);
      expect(result.hasFinalPdf).toBe(true);
      expect(callOrder).toEqual(['download_logo', 'issue_token']);
      expect(update).toHaveBeenCalledWith(
        { id: 'did-gen-1', pdf_file_key: IsNull() },
        expect.objectContaining({ status: DidStatus.EXECUTADO }),
      );
    });

    it('é idempotente quando pdf_file_key já existe (generated: false, sem token)', async () => {
      didRepository.findOne.mockResolvedValue(
        readyDid({
          status: DidStatus.EXECUTADO,
          pdf_file_key: 'documents/company-1/did/did-gen-1/did-final.pdf',
        }),
      );

      const result = await service.generateFinalPdf('did-gen-1');

      expect(result.generated).toBe(false);
      expect(result.hasFinalPdf).toBe(true);
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });

    it('retorna generated: false em corrida concorrente e limpa o arquivo enviado', async () => {
      const initial = readyDid();
      const finished = readyDid({
        status: DidStatus.EXECUTADO,
        pdf_file_key: 'documents/company-1/did/did-gen-1/did-final.pdf',
      });
      didRepository.findOne
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(finished)
        .mockResolvedValueOnce(finished);
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockRejectedValueOnce(
        new ConflictException('O DID já possui PDF final anexado.'),
      );

      const result = await service.generateFinalPdf('did-gen-1');

      expect(result.generated).toBe(false);
      expect(result.hasFinalPdf).toBe(true);
      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });

    it('recusa com StaleEntityVersionException sem subir arquivo quando row_version muda antes de attachPdf', async () => {
      const rendered = readyDid({ row_version: 2 });
      const updated = readyDid({ row_version: 3 });
      didRepository.findOne
        .mockResolvedValueOnce(rendered)
        .mockResolvedValueOnce(updated)
        .mockResolvedValueOnce(updated);

      await expect(
        service.generateFinalPdf('did-gen-1', { userId: 'user-1' }),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
      expect(
        documentGovernanceService.registerFinalDocument,
      ).not.toHaveBeenCalled();
    });

    it('recusa com StaleEntityVersionException e limpa arquivo enviado quando row_version muda antes da transação', async () => {
      const rendered = readyDid({ row_version: 2 });
      const updated = readyDid({ row_version: 3 });
      didRepository.findOne
        .mockResolvedValueOnce(rendered)
        .mockResolvedValueOnce(rendered)
        .mockResolvedValueOnce(updated);
      const update = jest.fn().mockResolvedValue({ affected: 1 });
      const findOne = jest
        .fn()
        .mockResolvedValue({ id: 'did-gen-1', row_version: 3 });
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementationOnce(async (input: RegisterFinalDocumentInput) => {
        await input.persistEntityMetadata?.(
          {
            getRepository: () => ({ update, findOne }),
          } as unknown as EntityManager,
          'hash',
        );
        return { hash: 'hash', registryEntry: { id: 'reg-1' } };
      });

      await expect(
        service.generateFinalPdf('did-gen-1', { userId: 'user-1' }),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
      expect(update).not.toHaveBeenCalled();
      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });

    it('retorna 503 antes de emitir o token quando o logo do storage falha', async () => {
      didRepository.findOne.mockResolvedValue(
        readyDid({
          company: {
            id: 'company-1',
            razao_social: 'Empresa Sintética',
            logo_storage_key: 'companies/company-1/missing.png',
            logo_content_type: 'image/png',
          },
        } as Partial<Did>),
      );
      (
        documentStorageService.downloadFileBuffer as jest.Mock
      ).mockRejectedValueOnce(new Error('NoSuchKey'));

      await expect(
        service.generateFinalPdf('did-gen-1'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });

    it('retorna 503 quando a emissão do token de validação falha', async () => {
      didRepository.findOne.mockResolvedValue(readyDid());
      publicValidationGrantService.issueToken.mockRejectedValueOnce(
        new Error('grant unavailable'),
      );

      await expect(
        service.generateFinalPdf('did-gen-1'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
    });

    it('recusa emissão (400) em rascunho ou sem participantes', async () => {
      didRepository.findOne.mockResolvedValueOnce(
        readyDid({ status: DidStatus.RASCUNHO }),
      );
      await expect(
        service.generateFinalPdf('did-gen-1'),
      ).rejects.toBeInstanceOf(BadRequestException);

      didRepository.findOne.mockResolvedValueOnce(
        readyDid({ participants: [] }),
      );
      await expect(
        service.generateFinalPdf('did-gen-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });
  });

  describe('generateDraftPdf', () => {
    beforeEach(() => {
      tenantService.getContext = jest.fn(() => ({
        companyId: 'company-1',
        isSuperAdmin: true,
        siteScope: 'all',
        siteIds: [],
      }));
    });

    it('gera prévia em rascunho sem emitir token nem gravar', async () => {
      didRepository.findOne.mockResolvedValue({
        id: 'did-draft',
        titulo: 'DID rascunho',
        company_id: 'company-1',
        status: DidStatus.RASCUNHO,
        data: new Date('2026-04-15'),
        participants: [],
      } as unknown as Did);

      const result = await service.generateDraftPdf('did-draft');

      expect(result.buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
      expect(
        documentGovernanceService.registerFinalDocument,
      ).not.toHaveBeenCalled();
    });

    it('recusa rascunho (409) quando já existe PDF final emitido', async () => {
      didRepository.findOne.mockResolvedValue({
        id: 'did-final',
        company_id: 'company-1',
        pdf_file_key: 'documents/company-1/did/did-final/did.pdf',
      } as unknown as Did);

      await expect(
        service.generateDraftPdf('did-final'),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
