/* eslint-disable @typescript-eslint/unbound-method */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';
import { ArrsService } from './arrs.service';
import { Arr, ArrStatus } from './entities/arr.entity';
import { TenantService } from '../../shared/tenant/tenant.service';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { DocumentGovernanceService } from '../document-registry/document-governance.service';
import { stringContainingMatcher } from '../../../test/helpers/typed-matchers';
import { extractPdfText } from '../../../test/helpers/pdf-text';
import { markAuthorizedStorageReference } from '../../shared/storage/storage-object-reference';
import type { SignaturesService } from '../signatures/signatures.service';

type RegisterFinalDocumentInput = Parameters<
  DocumentGovernanceService['registerFinalDocument']
>[0];

describe('ArrsService', () => {
  let service: ArrsService;
  let arrRepository: jest.Mocked<Repository<Arr>>;
  let tenantService: Partial<TenantService>;
  let documentStorageService: Pick<
    DocumentStorageService,
    | 'generateDocumentKey'
    | 'referenceForExistingObject'
    | 'uploadFile'
    | 'uploadFileWithCapability'
    | 'deleteFile'
    | 'getSignedUrl'
  >;
  let documentGovernanceService: Partial<DocumentGovernanceService>;
  let signaturesService: { findByDocument: jest.Mock };
  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalNextPublicAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const originalAppUrl = process.env.APP_URL;

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.sgs.example';
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;
    arrRepository = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn((input: Arr) => Promise.resolve(input)),
      create: jest.fn((input: Partial<Arr>) => input),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<Arr>>;

    tenantService = {
      getTenantId: jest.fn().mockReturnValue('company-1'),
    };

    documentStorageService = {
      generateDocumentKey: jest.fn(
        (
          companyId: string,
          module: string,
          entityId: string,
          _originalName: string,
          options?: { folderSegments?: string[] },
        ) =>
          [
            'documents',
            companyId,
            module,
            ...(options?.folderSegments ?? []),
            entityId,
            'arr-final.pdf',
          ].join('/'),
      ),
      referenceForExistingObject: jest.fn(
        (
          key: string,
          owner: { resourceType: string; resourceId: string },
          purpose: string,
        ) => ({
          tenantId: 'company-1',
          key,
          owner,
          purpose,
          legacy: !key.startsWith('documents/company-1/'),
        }),
      ),
      uploadFile: jest.fn(() => Promise.resolve()),
      uploadFileWithCapability: jest.fn((reference) =>
        Promise.resolve(markAuthorizedStorageReference(reference)),
      ),
      deleteFile: jest.fn(() => Promise.resolve()),
      getSignedUrl: jest.fn(() =>
        Promise.resolve('https://signed.example/arr.pdf'),
      ),
    };

    documentGovernanceService = {
      registerFinalDocument: jest.fn(),
      removeFinalDocumentReference: jest.fn(),
    };
    signaturesService = {
      findByDocument: jest.fn(() => Promise.resolve([])),
    };

    service = new ArrsService(
      arrRepository,
      tenantService as TenantService,
      documentStorageService as DocumentStorageService,
      documentGovernanceService as DocumentGovernanceService,
      {
        issueToken: jest.fn().mockResolvedValue('token-mock'),
      } as unknown as import('../../shared/services/public-validation-grant.service').PublicValidationGrantService,
      signaturesService as unknown as SignaturesService,
    );
  });

  afterAll(() => {
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originalFrontendUrl;
    if (originalNextPublicAppUrl === undefined)
      delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalNextPublicAppUrl;
    if (originalAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalAppUrl;
  });

  it('rejeita company_id forjado no payload ao criar ARR', async () => {
    await expect(
      service.create({
        titulo: 'ARR trabalho em altura',
        data: '2026-04-15',
        atividade_principal: 'Montagem de linha de vida',
        condicao_observada: 'Acesso em área elevada com múltiplas frentes.',
        risco_identificado: 'Queda de nível e queda de materiais.',
        nivel_risco: 'alto',
        probabilidade: 'media',
        severidade: 'grave',
        controles_imediatos: 'Ancoragem dupla, isolamento e APR diária.',
        site_id: '11111111-1111-4111-8111-111111111111',
        responsavel_id: '22222222-2222-4222-8222-222222222222',
        participants: ['33333333-3333-4333-8333-333333333333'],
        company_id: 'tenant-forjado',
      } as never),
    ).rejects.toThrow(BadRequestException);

    expect(arrRepository.create).not.toHaveBeenCalled();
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
    arrRepository.createQueryBuilder.mockReturnValue(queryBuilder as never);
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
    expect(arrRepository.find).not.toHaveBeenCalled();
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
    arrRepository.createQueryBuilder.mockReturnValue(queryBuilder as never);

    await expect(
      service.findPaginated({
        page: 1,
        limit: 10,
        search: ['forged'] as unknown as string,
      }),
    ).rejects.toThrow();

    expect(queryBuilder.getRawMany).not.toHaveBeenCalled();
    expect(queryBuilder.getCount).not.toHaveBeenCalled();
  });

  it('rejeita participante fora da obra selecionada ao criar ARR', async () => {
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
      arrRepository as unknown as {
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
        titulo: 'ARR trabalho em altura',
        data: '2026-04-15',
        atividade_principal: 'Montagem de linha de vida',
        condicao_observada: 'Acesso em área elevada com múltiplas frentes.',
        risco_identificado: 'Queda de nível e queda de materiais.',
        nivel_risco: 'alto',
        probabilidade: 'media',
        severidade: 'grave',
        controles_imediatos: 'Ancoragem dupla, isolamento e APR diária.',
        site_id: 'site-1',
        responsavel_id: 'responsavel-1',
        participants: ['participante-outra-obra'],
      }),
    ).rejects.toThrow(
      'Participantes informado(s) não pertencem à obra/setor selecionada do documento.',
    );

    expect(arrRepository.save).not.toHaveBeenCalled();
  });

  it('permite participante company-scoped ao criar ARR', async () => {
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
      arrRepository as unknown as {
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
        titulo: 'ARR trabalho em altura',
        data: '2026-04-15',
        atividade_principal: 'Montagem de linha de vida',
        condicao_observada: 'Acesso em área elevada com múltiplas frentes.',
        risco_identificado: 'Queda de nível e queda de materiais.',
        nivel_risco: 'alto',
        probabilidade: 'media',
        severidade: 'grave',
        controles_imediatos: 'Ancoragem dupla, isolamento e APR diária.',
        site_id: 'site-1',
        responsavel_id: 'responsavel-1',
        participants: ['participante-company-scoped'],
      }),
    ).resolves.toBeTruthy();

    expect(arrRepository.save).toHaveBeenCalled();
  });

  it('permite participante vinculado à obra via user_sites ao criar ARR', async () => {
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
      arrRepository as unknown as {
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
        titulo: 'ARR trabalho em altura',
        data: '2026-04-15',
        atividade_principal: 'Montagem de linha de vida',
        condicao_observada: 'Acesso em área elevada com múltiplas frentes.',
        risco_identificado: 'Queda de nível e queda de materiais.',
        nivel_risco: 'alto',
        probabilidade: 'media',
        severidade: 'grave',
        controles_imediatos: 'Ancoragem dupla, isolamento e APR diária.',
        site_id: 'site-1',
        responsavel_id: 'responsavel-1',
        participants: ['participante-vinculado'],
      }),
    ).resolves.toBeTruthy();

    expect(arrRepository.save).toHaveBeenCalled();
  });

  it('emite PDF final de ARR com createdBy e persiste metadados locais de governança', async () => {
    arrRepository.findOne.mockResolvedValue({
      id: 'arr-1',
      titulo: 'ARR Trabalho em Altura',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: ArrStatus.ANALISADA,
      data: new Date('2026-04-15'),
      created_at: new Date('2026-04-15T07:00:00.000Z'),
      participants: [{ id: 'participant-1' }],
      pdf_file_key: null,
      pdf_folder_path: null,
      pdf_original_name: null,
      document_code: null,
      final_pdf_hash_sha256: null,
      pdf_generated_at: null,
      emitted_by_user_id: null,
    } as unknown as Arr);

    const capturedUpdates: Array<Record<string, unknown>> = [];
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockImplementation(async (input: RegisterFinalDocumentInput) => {
      const update = jest.fn().mockImplementation((_id, payload) => {
        capturedUpdates.push(payload as Record<string, unknown>);
        return { affected: 1 };
      });
      const manager = {
        getRepository: jest.fn(() => ({ update })),
      } as unknown as EntityManager;
      await input.persistEntityMetadata?.(manager, 'hash-arr-1');
      return {
        hash: 'hash-arr-1',
        registryEntry: { id: 'registry-arr-1' },
      };
    });

    const file = {
      originalname: 'arr-1.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-arr-1'),
    } as Express.Multer.File;

    const result = await service.attachPdf('arr-1', file, {
      userId: 'emitter-1',
    });

    expect(result.degraded).toBe(false);
    expect(
      documentStorageService.uploadFileWithCapability,
    ).toHaveBeenCalledTimes(1);
    expect(
      documentGovernanceService.registerFinalDocument,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'arr',
        entityId: 'arr-1',
        createdBy: 'emitter-1',
        documentCode: 'ARR-2026-ARR1',
      }),
    );
    expect(capturedUpdates).toHaveLength(1);
    expect(capturedUpdates[0]).toEqual(
      expect.objectContaining({
        pdf_file_key:
          'documents/company-1/arr/sites/site-1/arr-1/arr-final.pdf',
        pdf_folder_path: 'documents/company-1/arr/sites/site-1/arr-1',
        pdf_original_name: 'arr-1.pdf',
        document_code: 'ARR-2026-ARR1',
        final_pdf_hash_sha256: 'hash-arr-1',
        emitted_by_user_id: 'emitter-1',
        status: ArrStatus.TRATADA,
      }),
    );
    expect(capturedUpdates[0].pdf_generated_at).toBeInstanceOf(Date);
  });

  it('preserva a data documental sem deslocamento de fuso horário', () => {
    expect(service['formatDocumentDate']('2026-08-10')).toBe('10/08/2026');
  });

  it('bloqueia emissao final quando a ARR ainda esta em rascunho', async () => {
    arrRepository.findOne.mockResolvedValue({
      id: 'arr-rascunho',
      titulo: 'ARR rascunho',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: ArrStatus.RASCUNHO,
      data: new Date('2026-04-15'),
      created_at: new Date('2026-04-15T07:00:00.000Z'),
      participants: [{ id: 'participant-1' }],
      pdf_file_key: null,
      pdf_folder_path: null,
      pdf_original_name: null,
    } as unknown as Arr);

    const file = {
      originalname: 'arr-rascunho.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-arr-rascunho'),
    } as Express.Multer.File;

    await expect(service.attachPdf('arr-rascunho', file)).rejects.toThrow(
      BadRequestException,
    );

    expect(documentStorageService.uploadFile).not.toHaveBeenCalled();
    expect(
      documentGovernanceService.registerFinalDocument,
    ).not.toHaveBeenCalled();
  });

  it('retorna not_emitted quando a ARR ainda nao possui PDF final', async () => {
    arrRepository.findOne.mockResolvedValue({
      id: 'arr-sem-pdf',
      titulo: 'ARR sem PDF',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: ArrStatus.ANALISADA,
      data: new Date('2026-04-15'),
      created_at: new Date('2026-04-15T07:00:00.000Z'),
      participants: [{ id: 'participant-1' }],
      pdf_file_key: null,
      pdf_folder_path: null,
      pdf_original_name: null,
    } as unknown as Arr);

    await expect(service.getPdfAccess('arr-sem-pdf')).resolves.toEqual({
      entityId: 'arr-sem-pdf',
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'A Análise de Risco Rápida ainda não possui PDF final emitido.',
      degraded: false,
      fileKey: null,
      folderPath: null,
      originalName: null,
      url: null,
    });
  });

  it('retorna acesso degradado quando a URL assinada nao pode ser gerada', async () => {
    arrRepository.findOne.mockResolvedValue({
      id: 'arr-pdf',
      titulo: 'ARR com PDF',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: ArrStatus.TRATADA,
      data: new Date('2026-04-15'),
      created_at: new Date('2026-04-15T07:00:00.000Z'),
      participants: [{ id: 'participant-1' }],
      pdf_file_key: 'documents/company-1/arr/arr-pdf/arr-final.pdf',
      pdf_folder_path: 'arr/company-1',
      pdf_original_name: 'arr-final.pdf',
    } as unknown as Arr);
    (documentStorageService.getSignedUrl as jest.Mock).mockRejectedValueOnce(
      new Error('signed-url-unavailable'),
    );

    await expect(service.getPdfAccess('arr-pdf')).resolves.toEqual({
      entityId: 'arr-pdf',
      hasFinalPdf: true,
      availability: 'registered_without_signed_url',
      message:
        'PDF final registrado, mas a URL segura não está disponível no momento.',
      degraded: true,
      fileKey: 'documents/company-1/arr/arr-pdf/arr-final.pdf',
      folderPath: 'arr/company-1',
      originalName: 'arr-final.pdf',
      url: null,
    });
  });

  it('bloqueia remocao de ARR que ja tem PDF final emitido', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'arr-1',
      company_id: 'company-1',
      pdf_file_key: 'documents/arr-1.pdf',
    } as unknown as Arr);

    await expect(service.remove('arr-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('bloqueia atualização de status depois de uma assinatura registrada', async () => {
    const arr = {
      id: 'arr-1',
      company_id: 'company-1',
      status: ArrStatus.ANALISADA,
      pdf_file_key: null,
    } as unknown as Arr;
    const queryBuilder = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(arr),
    };
    const repository = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      save: jest.fn().mockResolvedValue(arr),
    };
    const transaction = jest.fn((operation: (manager: unknown) => unknown) =>
      operation({ getRepository: jest.fn().mockReturnValue(repository) }),
    );
    (
      arrRepository as unknown as { manager: { transaction: jest.Mock } }
    ).manager = {
      transaction,
    };
    signaturesService.findByDocument.mockResolvedValue([{ id: 'signature-1' }]);

    await expect(
      service.updateStatus('arr-1', ArrStatus.TRATADA),
    ).rejects.toThrow('ARR assinada não pode ser alterada');

    expect(signaturesService.findByDocument).toHaveBeenCalledWith(
      'arr-1',
      'ARR',
    );
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('bloqueia exclusão de ARR depois de uma assinatura registrada', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue({
      id: 'arr-1',
      company_id: 'company-1',
      status: ArrStatus.TRATADA,
      pdf_file_key: null,
    } as unknown as Arr);
    signaturesService.findByDocument.mockResolvedValue([{ id: 'signature-1' }]);

    await expect(service.remove('arr-1')).rejects.toThrow(
      'ARR assinada não pode ser alterada',
    );

    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).not.toHaveBeenCalled();
  });

  it('gera o PDF final oficial usando o contrato visual do SGS', async () => {
    const arr = {
      id: 'arr-generated',
      titulo: '<script>alert(1)</script>',
      data: new Date('2026-04-15'),
      atividade_principal: 'Trabalho em altura',
      condicao_observada: 'Condição observada',
      risco_identificado: 'Queda',
      nivel_risco: 'alto',
      probabilidade: 'media',
      severidade: 'grave',
      controles_imediatos: 'Isolamento',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: ArrStatus.TRATADA,
      participants: [{ id: 'participant-1', nome: 'Participante' }],
      pdf_file_key: null,
      pdf_folder_path: null,
      pdf_original_name: null,
      created_at: new Date('2026-04-15T07:00:00.000Z'),
    } as unknown as Arr;

    jest.spyOn(service, 'findOne').mockResolvedValue(arr);
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockResolvedValue({ hash: 'hash-arr', registryEntry: {} });

    const result = await service.generateFinalPdf('arr-generated', 'user-1');
    const uploadFileMock =
      documentStorageService.uploadFileWithCapability as jest.MockedFunction<
        DocumentStorageService['uploadFileWithCapability']
      >;
    const uploadedBuffer = uploadFileMock.mock.calls[0]?.[1] as Buffer;

    expect(result.generated).toBe(true);
    expect(uploadedBuffer.subarray(0, 4).toString()).toBe('%PDF');
    expect(
      documentStorageService.referenceForExistingObject,
    ).toHaveBeenCalledWith(
      expect.stringContaining(
        'documents/company-1/arr/sites/site-1/arr-generated/',
      ),
      {
        resourceType: 'arr',
        resourceId: 'arr-generated',
      },
      'p1-document-storage-uploadFile',
    );
    expect(
      documentStorageService.uploadFileWithCapability,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'company-1',
        key: stringContainingMatcher(
          'documents/company-1/arr/sites/site-1/arr-generated/',
        ),
        purpose: 'p1-document-storage-uploadFile',
      }),
      expect.any(Buffer),
      'application/pdf',
    );
    expect(documentGovernanceService.registerFinalDocument).toHaveBeenCalled();

    const pdfText = await extractPdfText(uploadedBuffer);
    expect(pdfText).not.toContain('app.sgsseguranca.com.br');
    expect(pdfText).not.toContain('module=arr');
    expect(pdfText).toContain('https://app.sgs.example/validar/ARR-2026-');
  });

  it('falha antes de armazenar o PDF oficial quando a origem pública está ausente', async () => {
    delete process.env.FRONTEND_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;

    const arr = {
      id: 'arr-no-origin',
      titulo: 'ARR Sem Origem',
      data: new Date('2026-04-15'),
      atividade_principal: 'Trabalho em altura',
      condicao_observada: 'Condição observada',
      risco_identificado: 'Queda',
      nivel_risco: 'alto',
      probabilidade: 'media',
      severidade: 'grave',
      controles_imediatos: 'Isolamento',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: ArrStatus.TRATADA,
      participants: [{ id: 'participant-1', nome: 'Participante' }],
      pdf_file_key: null,
      pdf_folder_path: null,
      pdf_original_name: null,
      created_at: new Date('2026-04-15T07:00:00.000Z'),
    } as unknown as Arr;

    jest.spyOn(service, 'findOne').mockResolvedValue(arr);

    await expect(
      service.generateFinalPdf('arr-no-origin', 'user-1'),
    ).rejects.toThrow(/origem pública/i);

    expect(
      documentStorageService.uploadFileWithCapability,
    ).not.toHaveBeenCalled();
    expect(
      documentGovernanceService.registerFinalDocument,
    ).not.toHaveBeenCalled();
  });

  it('generateFinalPdf retorna generated:false quando outra requisição concorrente já gravou o PDF', async () => {
    const baseArr = {
      id: 'arr-race',
      titulo: 'ARR Concorrente',
      data: new Date('2026-04-15'),
      atividade_principal: 'Trabalho em altura',
      condicao_observada: 'Condição observada',
      risco_identificado: 'Queda',
      nivel_risco: 'alto',
      probabilidade: 'media',
      severidade: 'grave',
      controles_imediatos: 'Isolamento',
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'user-1',
      status: ArrStatus.TRATADA,
      participants: [{ id: 'participant-1', nome: 'Participante' }],
      pdf_file_key: null,
      pdf_folder_path: null,
      pdf_original_name: null,
      created_at: new Date('2026-04-15T07:00:00.000Z'),
    } as unknown as Arr;
    const savedArr = {
      ...baseArr,
      pdf_file_key: 'documents/company-1/arr/sites/site-1/arr-race/final.pdf',
      pdf_folder_path: 'documents/company-1/arr/sites/site-1/arr-race',
      pdf_original_name: 'arr-final.pdf',
    } as unknown as Arr;

    jest
      .spyOn(service, 'findOne')
      .mockResolvedValueOnce(baseArr)
      .mockResolvedValueOnce(baseArr)
      .mockResolvedValueOnce(savedArr)
      .mockResolvedValueOnce(savedArr);
    jest
      .spyOn(service, 'attachPdf')
      .mockRejectedValueOnce(new ConflictException('Já possui PDF final.'));
    (documentStorageService.getSignedUrl as jest.Mock).mockResolvedValueOnce(
      'https://storage.example/arr-final.pdf',
    );

    const result = await service.generateFinalPdf('arr-race', 'user-1');

    expect(result.generated).toBe(false);
    expect(result.hasFinalPdf).toBe(true);
    expect(result.url).toBe('https://storage.example/arr-final.pdf');
  });
});
