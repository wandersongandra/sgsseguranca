import { IsNull, Repository } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuditsService } from './audits.service';
import { Audit } from './entities/audit.entity';
import { Site } from '../sites/entities/site.entity';
import { StaleEntityVersionException } from '../../shared/database/row-version.util';
import type { TenantRepositoryFactory } from '../../shared/tenant/tenant-repository';
import type { DocumentBundleService } from '../../shared/services/document-bundle.service';
import type { DocumentGovernanceService } from '../document-registry/document-governance.service';
import type { DocumentStorageService } from '../../shared/services/document-storage.service';
import type { TenantService } from '../../shared/tenant/tenant.service';
import { markAuthorizedStorageReference } from '../../shared/storage/storage-object-reference';
import type { SignaturesService } from '../signatures/signatures.service';

type RegisterFinalDocumentInput = Parameters<
  DocumentGovernanceService['registerFinalDocument']
>[0];
type RemoveFinalDocumentReferenceInput = Parameters<
  DocumentGovernanceService['removeFinalDocumentReference']
>[0];

describe('AuditsService', () => {
  let service: AuditsService;
  let repository: {
    create: jest.Mock;
    save: jest.Mock;
    query: jest.Mock;
  };
  let tenantRepo: {
    findOne: jest.Mock;
  };
  let lockRepository: {
    findOne: jest.Mock;
    save: jest.Mock;
  };
  let usersRepository: {
    findOne: jest.Mock;
  };
  let documentStorageService: Pick<
    DocumentStorageService,
    | 'generateDocumentKey'
    | 'referenceForExistingObject'
    | 'uploadFile'
    | 'uploadFileWithCapability'
    | 'deleteFile'
    | 'getSignedUrl'
    | 'downloadFileBuffer'
  >;
  let publicValidationGrantService: { issueToken: jest.Mock };
  let documentBundleService: Pick<
    DocumentBundleService,
    'buildWeeklyPdfBundle'
  >;
  let documentGovernanceService: Pick<
    DocumentGovernanceService,
    | 'getFinalDocumentCode'
    | 'registerFinalDocument'
    | 'removeFinalDocumentReference'
  >;
  let signaturesService: { findByDocument: jest.Mock };

  beforeEach(() => {
    repository = {
      create: jest.fn((input: Partial<Audit>) => input as Audit),
      save: jest.fn((input) => Promise.resolve(input as unknown as Audit)),
      query: jest.fn(),
    };
    // Gravação do `update` (guard de row_version): leitura com lock + `save`
    // pelo repositório do manager da transação.
    lockRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn((input: unknown) => Promise.resolve(input)),
    };
    (repository as unknown as { manager: unknown }).manager = {
      transaction: jest.fn((callback: (manager: unknown) => unknown) =>
        callback({ getRepository: () => lockRepository }),
      ),
    };
    tenantRepo = {
      findOne: jest.fn(),
    };
    usersRepository = {
      findOne: jest.fn(),
    };
    documentStorageService = {
      generateDocumentKey: jest.fn(
        () => 'documents/company-1/audits/sites/site-1/audit-1/audit-final.pdf',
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
      deleteFile: jest.fn(() => Promise.resolve()),
      getSignedUrl: jest.fn((reference) =>
        Promise.resolve(
          `https://signed.example/${encodeURIComponent(reference.key)}`,
        ),
      ),
      downloadFileBuffer: jest.fn(),
    };
    publicValidationGrantService = {
      issueToken: jest.fn().mockResolvedValue('token-mock'),
    };
    documentBundleService = {
      buildWeeklyPdfBundle: jest.fn(() =>
        Promise.resolve({
          buffer: Buffer.from('audit-bundle'),
          fileName: 'Auditoria-2026-W11.pdf',
        }),
      ),
    };
    documentGovernanceService = {
      getFinalDocumentCode: jest.fn().mockResolvedValue(null),
      registerFinalDocument: jest.fn(),
      removeFinalDocumentReference: jest.fn(),
    };
    signaturesService = {
      findByDocument: jest.fn(() => Promise.resolve([])),
    };

    service = new AuditsService(
      repository as unknown as Repository<Audit>,
      usersRepository as never,
      {
        wrap: jest.fn(() => tenantRepo),
      } as unknown as TenantRepositoryFactory,
      documentStorageService as DocumentStorageService,
      documentBundleService as DocumentBundleService,
      documentGovernanceService as DocumentGovernanceService,
      publicValidationGrantService as unknown as import('../../shared/services/public-validation-grant.service').PublicValidationGrantService,
      signaturesService as unknown as SignaturesService,
      {
        getTenantId: jest.fn(() => 'company-1'),
        getContext: jest.fn(() => ({
          companyId: 'company-1',
          isSuperAdmin: false,
          siteScope: 'all',
        })),
      } as unknown as TenantService,
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('update — conferência de row_version (F20)', () => {
    const dto = {
      titulo: 'Auditoria de campo',
      data_auditoria: '2026-03-14',
      tipo_auditoria: 'Interna',
      site_id: 'site-1',
      auditor_id: 'user-2',
    };

    /** Auditoria lida na versão `loadedVersion`, sem PDF final. */
    const arrange = (loadedVersion: number) => {
      tenantRepo.findOne.mockResolvedValue({
        id: 'audit-1',
        company_id: 'company-1',
        site_id: 'site-1',
        titulo: 'Auditoria de campo',
        pdf_file_key: null,
        row_version: loadedVersion,
      });
      usersRepository.findOne.mockResolvedValue({
        id: 'user-2',
        company_id: 'company-1',
        site_id: 'site-1',
      });
    };

    it('trava a linha (FOR UPDATE, só id e row_version) e só então grava', async () => {
      arrange(4);
      lockRepository.findOne.mockResolvedValue({
        id: 'audit-1',
        row_version: 4,
      });

      await service.update('audit-1', dto, 'company-1');

      expect(lockRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'audit-1' },
        select: { id: true, row_version: true },
        lock: { mode: 'pessimistic_write' },
        loadEagerRelations: false,
      });
      expect(lockRepository.save).toHaveBeenCalledTimes(1);
    });

    it('bloqueia update quando existe assinatura registrada', async () => {
      arrange(4);
      lockRepository.findOne.mockResolvedValue({
        id: 'audit-1',
        row_version: 4,
      });
      signaturesService.findByDocument.mockResolvedValue([{ id: 'sig-1' }]);

      await expect(service.update('audit-1', dto, 'company-1')).rejects.toThrow(
        'Auditoria assinada não pode ser alterada',
      );

      expect(lockRepository.save).not.toHaveBeenCalled();
    });

    it('409 e nada gravado quando um attachPdf confirmou depois da leitura', async () => {
      // Regressão do F20: sem a conferência, o `save` reverteria `pdf_file_key`
      // para o valor lido (null) e a auditoria perderia o PDF final.
      arrange(4);
      lockRepository.findOne.mockResolvedValue({
        id: 'audit-1',
        row_version: 5,
      });

      await expect(
        service.update('audit-1', dto, 'company-1'),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);

      expect(lockRepository.save).not.toHaveBeenCalled();
    });

    it('auditoria excluída nesse meio-tempo também é conflito', async () => {
      arrange(4);
      lockRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update('audit-1', dto, 'company-1'),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
      expect(lockRepository.save).not.toHaveBeenCalled();
    });

    it('um payload com row_version não engana a conferência (a versão é capturada antes)', async () => {
      arrange(4);
      lockRepository.findOne.mockResolvedValue({
        id: 'audit-1',
        row_version: 5,
      });

      await expect(
        service.update(
          'audit-1',
          { ...dto, row_version: 5 } as unknown as typeof dto,
          'company-1',
        ),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
    });
  });

  it('anexa o PDF final da auditoria pela esteira central', async () => {
    const audit = {
      id: 'audit-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'Auditoria de campo',
      data_auditoria: new Date('2026-03-14T08:00:00.000Z'),
      created_at: new Date('2026-03-14T07:00:00.000Z'),
      row_version: 2,
    } as unknown as Audit;
    const update = jest.fn().mockResolvedValue({ affected: 1 });
    const findOne = jest
      .fn()
      .mockResolvedValue({ id: 'audit-1', row_version: 2 });
    const manager = {
      getRepository: jest.fn(() => ({ update, findOne })),
    };
    tenantRepo.findOne.mockResolvedValue(audit);
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockImplementation(async (input: RegisterFinalDocumentInput) => {
      await input.persistEntityMetadata?.(manager as never, 'hash-1');
      return { hash: 'hash-1', registryEntry: { id: 'registry-1' } };
    });

    const file = {
      originalname: 'audit-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-audit'),
    } as Express.Multer.File;

    await expect(
      service.attachPdf('audit-1', 'company-1', file, 'user-1'),
    ).resolves.toEqual({
      fileKey:
        'documents/company-1/audits/sites/site-1/audit-1/audit-final.pdf',
      folderPath: 'documents/company-1/audits/sites/site-1/audit-1',
      originalName: 'audit-final.pdf',
    });

    expect(
      documentGovernanceService.registerFinalDocument,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        module: 'audit',
        entityId: 'audit-1',
        documentCode: 'AUD-2026-11-AUDIT-1',
        fileBuffer: file.buffer,
        createdBy: 'user-1',
      }),
    );
    const [where, payload] = update.mock.calls[0] as [
      { id: string; pdf_file_key: unknown },
      {
        pdf_file_key: string;
        pdf_original_name: string;
        pdf_file_hash: string;
        pdf_generated_at: Date;
      },
    ];
    expect(where).toEqual({ id: 'audit-1', pdf_file_key: IsNull() });
    expect(payload.pdf_file_key).toBe(
      'documents/company-1/audits/sites/site-1/audit-1/audit-final.pdf',
    );
    expect(payload.pdf_original_name).toBe('audit-final.pdf');
    expect(payload.pdf_file_hash).toBe('hash-1');
    expect(payload.pdf_generated_at).toBeInstanceOf(Date);
  });

  it('normaliza campos em branco antes de persistir a auditoria', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'Auditoria anterior',
    });
    usersRepository.findOne.mockResolvedValue({
      id: 'user-1',
      company_id: 'company-1',
      site_id: 'site-1',
    });

    const payload = {
      titulo: '  Auditoria de campo  ',
      data_auditoria: '2026-03-14',
      tipo_auditoria: '  Interna  ',
      site_id: 'site-1',
      auditor_id: 'user-1',
      representantes_empresa: '  ',
      objetivo: '  Verificar conformidade  ',
      escopo: '  ',
      referencias: [' NR-01 ', ' ', 'NR-12'],
      metodologia: '  Inspeção documental  ',
      caracterizacao: {
        cnae: '  1234-5/00 ',
        grau_risco: ' 2 ',
        num_trabalhadores: 0,
        turnos: '  ',
        atividades_principais: '  ',
      },
      documentos_avaliados: ['  Documento 1  ', '', '  '],
      resultados_conformidades: ['  Conformidade 1  ', ''],
      resultados_nao_conformidades: [
        {
          descricao: '  Desvio 1  ',
          requisito: '  NR-1  ',
          evidencia: '  Foto 1  ',
          classificacao: '  Grave  ',
        },
        {
          descricao: '  ',
          requisito: '  ',
          evidencia: '  ',
          classificacao: '  ',
        },
      ],
      resultados_observacoes: ['  Observacao 1  ', ' '],
      resultados_oportunidades: ['  Oportunidade 1  '],
      avaliacao_riscos: [
        {
          perigo: '  Queda  ',
          classificacao: '  Alto  ',
          impactos: '  Fratura  ',
          medidas_controle: '  EPI  ',
        },
        {
          perigo: '  ',
          classificacao: '  ',
          impactos: '  ',
          medidas_controle: '  ',
        },
      ],
      plano_acao: [
        {
          item: '  1  ',
          acao: '  Corrigir  ',
          responsavel: '  João  ',
          prazo: '  10/05/2026  ',
          status: '  Aberto  ',
        },
        {
          item: '  ',
          acao: '  ',
          responsavel: '  ',
          prazo: '  ',
          status: '  ',
        },
      ],
      checklist_respostas: [
        {
          sectionId: '  apr-pt-dds  ',
          sectionTitle: '  APR / PT / DDS  ',
          questionId: '  apr-antes-atividade  ',
          question:
            '  A APR é preenchida antes do início das atividades críticas?  ',
          requirement: '  NR-01 / Procedimento APR  ',
          criticality: 'alta',
          answer: 'nao',
          observation: '  APR aberta somente após início da atividade.  ',
          allowsPhoto: true,
          photoRequiredWhen: 'nao',
          suggestedAction: '  Implantar trava de início sem APR aprovada.  ',
          evidences: [
            {
              id: '  foto-1  ',
              fileName: '  apr-campo.jpg  ',
              mimeType: 'image/jpeg',
              size: 1280,
              dataUrl: '  data:image/jpeg;base64,AAA  ',
              capturedAt: '  2026-07-06T12:00:00.000Z  ',
              hash: '  hash-1  ',
            },
            {
              id: 'foto-invalida',
              fileName: 'foto-invalida.txt',
              mimeType: 'image/jpeg',
              size: 10,
              dataUrl: 'data:text/plain;base64,AAA',
              capturedAt: '2026-07-06T12:00:00.000Z',
            },
          ],
        },
        {
          sectionId: '  ',
          sectionTitle: '  ',
          questionId: '  ',
          question: '  ',
          requirement: '  ',
          criticality: 'alta',
          answer: 'sim',
        },
      ],
      conclusao: '  Concluída  ',
    };

    await expect(
      service.create(payload as never, 'company-1'),
    ).resolves.toEqual(
      expect.objectContaining({
        titulo: 'Auditoria de campo',
        tipo_auditoria: 'Interna',
        objetivo: 'Verificar conformidade',
        referencias: ['NR-01', 'NR-12'],
        documentos_avaliados: ['Documento 1'],
        resultados_conformidades: ['Conformidade 1'],
        resultados_nao_conformidades: [
          expect.objectContaining({ descricao: 'Desvio 1', requisito: 'NR-1' }),
        ],
        resultados_observacoes: ['Observacao 1'],
        resultados_oportunidades: ['Oportunidade 1'],
        avaliacao_riscos: [
          expect.objectContaining({ perigo: 'Queda', classificacao: 'Alto' }),
        ],
        plano_acao: [
          expect.objectContaining({ item: '1', responsavel: 'João' }),
        ],
        checklist_respostas: [
          expect.objectContaining({
            sectionId: 'apr-pt-dds',
            questionId: 'apr-antes-atividade',
            observation: 'APR aberta somente após início da atividade.',
            evidences: [
              expect.objectContaining({
                id: 'foto-1',
                fileName: 'apr-campo.jpg',
                hash: 'hash-1',
              }),
            ],
          }),
        ],
        conclusao: 'Concluída',
      }),
    );

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        titulo: 'Auditoria de campo',
        documentos_avaliados: ['Documento 1'],
        resultados_observacoes: ['Observacao 1'],
        checklist_respostas: [
          expect.objectContaining({
            questionId: 'apr-antes-atividade',
            evidences: [
              expect.objectContaining({
                dataUrl: 'data:image/jpeg;base64,AAA',
              }),
            ],
          }),
        ],
      }),
    );
  });

  it('rejeita search malformado em vez de cair em 500', async () => {
    const queryBuilder = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    (
      repository as unknown as { createQueryBuilder: jest.Mock }
    ).createQueryBuilder = jest.fn().mockReturnValue(queryBuilder);

    await expect(
      service.findPaginated(
        {
          page: 1,
          limit: 20,
          search: ['forged'] as unknown as string,
        },
        'company-1',
      ),
    ).rejects.toThrow();

    expect(queryBuilder.getManyAndCount).not.toHaveBeenCalled();
  });

  it('rejeita auditor que nao pertence a obra selecionada', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'Auditoria de campo',
      pdf_file_key: null,
    });
    usersRepository.findOne.mockResolvedValue({
      id: 'user-2',
      company_id: 'company-1',
      site_id: 'site-2',
    });

    await expect(
      service.update(
        'audit-1',
        {
          titulo: 'Auditoria de campo',
          data_auditoria: '2026-03-14',
          tipo_auditoria: 'Interna',
          site_id: 'site-1',
          auditor_id: 'user-2',
        },
        'company-1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejeita auditor sem obra quando o perfil nao e corporativo', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'Auditoria de campo',
      pdf_file_key: null,
    });
    usersRepository.findOne.mockResolvedValue({
      id: 'user-2',
      company_id: 'company-1',
      site_id: null,
      profile: { nome: 'Técnico de Segurança do Trabalho (TST)' },
    });

    await expect(
      service.create(
        {
          titulo: 'Auditoria de campo',
          data_auditoria: '2026-03-14',
          tipo_auditoria: 'Interna',
          site_id: 'site-1',
          auditor_id: 'user-2',
        },
        'company-1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('permite auditor vinculado por site_links na obra selecionada', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'Auditoria de campo',
      pdf_file_key: null,
    });
    usersRepository.findOne.mockResolvedValue({
      id: 'user-2',
      company_id: 'company-1',
      site_id: null,
      site_links: [{ site_id: 'site-1' }],
      profile: { nome: 'Técnico de Segurança do Trabalho (TST)' },
    });

    repository.create.mockImplementation(
      (input: Partial<Audit>) => input as Audit,
    );

    await expect(
      service.create(
        {
          titulo: 'Auditoria de campo',
          data_auditoria: '2026-03-14',
          tipo_auditoria: 'Interna',
          site_id: 'site-1',
          auditor_id: 'user-2',
        },
        'company-1',
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        auditor_id: 'user-2',
      }),
    );
  });

  it('permite auditor corporativo sem obra vinculada', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'Auditoria de campo',
      pdf_file_key: null,
    });
    usersRepository.findOne.mockResolvedValue({
      id: 'user-2',
      company_id: 'company-1',
      site_id: null,
      profile: { nome: 'Administrador da Empresa' },
    });

    repository.create.mockImplementation(
      (input: Partial<Audit>) => input as Audit,
    );
    await expect(
      service.create(
        {
          titulo: 'Auditoria de campo',
          data_auditoria: '2026-03-14',
          tipo_auditoria: 'Interna',
          site_id: 'site-1',
          auditor_id: 'user-2',
        },
        'company-1',
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        auditor_id: 'user-2',
      }),
    );
  });

  it('permite auditor corporativo mesmo com obra secundária diferente', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'Auditoria de campo',
      pdf_file_key: null,
    });
    usersRepository.findOne.mockResolvedValue({
      id: 'user-2',
      company_id: 'company-1',
      site_id: 'site-2',
      site_links: [{ site_id: 'site-2' }],
      profile: { nome: 'Administrador Geral' },
    });

    repository.create.mockImplementation(
      (input: Partial<Audit>) => input as Audit,
    );

    await expect(
      service.create(
        {
          titulo: 'Auditoria de campo',
          data_auditoria: '2026-03-14',
          tipo_auditoria: 'Interna',
          site_id: 'site-1',
          auditor_id: 'user-2',
        },
        'company-1',
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        auditor_id: 'user-2',
      }),
    );
  });

  it('countPendingActionItems: usa jsonb_array_elements compatível com plano_acao jsonb e filtro tenant', async () => {
    repository.query.mockResolvedValue([{ total: '3' }]);

    await expect(service.countPendingActionItems('company-1')).resolves.toBe(3);

    const [sql, params] = repository.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain(
      "jsonb_array_elements(COALESCE(a.plano_acao::jsonb, '[]'::jsonb))",
    );
    expect(sql).toContain('WHERE a.company_id = $1 AND a.deleted_at IS NULL');
    expect(params).toEqual(['company-1']);
  });

  it('bloqueia atualizacao quando ja existe PDF final anexado', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      pdf_file_key: 'documents/company-1/audits/audit-1/audit-final.pdf',
    });

    await expect(
      service.update(
        'audit-1',
        {
          titulo: 'Novo titulo',
          data_auditoria: '2026-03-14',
          tipo_auditoria: 'Interna',
          site_id: 'site-1',
          auditor_id: 'user-1',
        },
        'company-1',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(repository.save).not.toHaveBeenCalled();
  });

  it('bloqueia novo anexo quando a auditoria ja possui PDF final', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      pdf_file_key: 'documents/company-1/audits/audit-1/audit-final.pdf',
    });

    const file = {
      originalname: 'audit-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-audit'),
    } as Express.Multer.File;

    await expect(
      service.attachPdf('audit-1', 'company-1', file, 'user-1'),
    ).rejects.toThrow(BadRequestException);

    expect(documentStorageService.uploadFile).not.toHaveBeenCalled();
    expect(
      documentGovernanceService.registerFinalDocument,
    ).not.toHaveBeenCalled();
  });

  it('remove a auditoria via esteira central e aplica a policy de lifecycle', async () => {
    const audit = {
      id: 'audit-1',
      company_id: 'company-1',
    } as unknown as Audit;
    const softDelete = jest.fn();
    const manager = {
      getRepository: jest.fn(() => ({ softDelete })),
    };
    tenantRepo.findOne.mockResolvedValue(audit);
    (
      documentGovernanceService.removeFinalDocumentReference as jest.Mock
    ).mockImplementation(async (input: RemoveFinalDocumentReferenceInput) => {
      await input.removeEntityState?.(manager as never);
    });

    await expect(
      service.remove('audit-1', 'company-1'),
    ).resolves.toBeUndefined();

    const [removeInput] = (
      documentGovernanceService.removeFinalDocumentReference as jest.Mock
    ).mock.calls[0] as [RemoveFinalDocumentReferenceInput];
    expect(removeInput.companyId).toBe('company-1');
    expect(removeInput.module).toBe('audit');
    expect(removeInput.entityId).toBe('audit-1');
    expect(typeof removeInput.removeEntityState).toBe('function');
    expect(softDelete).toHaveBeenCalledWith('audit-1');
  });

  it('bloqueia remocao de auditoria que ja tem PDF final emitido', async () => {
    const audit = {
      id: 'audit-1',
      company_id: 'company-1',
      pdf_file_key: 'documents/audit-1.pdf',
    } as unknown as Audit;
    tenantRepo.findOne.mockResolvedValue(audit);

    await expect(service.remove('audit-1', 'company-1')).rejects.toThrow(
      'sem PDF final',
    );
    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).not.toHaveBeenCalled();
  });

  it('bloqueia remoção de auditoria depois de assinatura registrada', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      pdf_file_key: null,
    });
    signaturesService.findByDocument.mockResolvedValue([{ id: 'sig-1' }]);

    await expect(service.remove('audit-1', 'company-1')).rejects.toThrow(
      'Auditoria assinada não pode ser alterada',
    );

    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).not.toHaveBeenCalled();
  });

  it('bloqueia remoção de evidência da auditoria depois de assinatura', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      pdf_file_key: null,
      checklist_respostas: [
        {
          sectionId: 'section-1',
          questionId: 'question-1',
          evidences: [{ id: 'evidence-1', fileName: 'evidence.jpg' }],
        },
      ],
    });
    signaturesService.findByDocument.mockResolvedValue([{ id: 'sig-1' }]);

    await expect(
      service.update(
        'audit-1',
        {
          checklist_respostas: [
            {
              sectionId: 'section-1',
              questionId: 'question-1',
              evidences: [],
            },
          ],
        } as never,
        'company-1',
      ),
    ).rejects.toThrow('Auditoria assinada não pode ser alterada');
    expect(lockRepository.save).not.toHaveBeenCalled();
  });

  it('bloqueia remoção se assinatura entrar durante a esteira transacional', async () => {
    const audit = {
      id: 'audit-1',
      company_id: 'company-1',
      pdf_file_key: null,
    } as unknown as Audit;
    const softDelete = jest.fn();
    const manager = {
      getRepository: jest.fn(() => ({ softDelete })),
    };
    tenantRepo.findOne.mockResolvedValue(audit);
    signaturesService.findByDocument
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'sig-1' }]);
    (
      documentGovernanceService.removeFinalDocumentReference as jest.Mock
    ).mockImplementation(async (input: RemoveFinalDocumentReferenceInput) => {
      await input.removeEntityState?.(manager as never);
    });

    await expect(service.remove('audit-1', 'company-1')).rejects.toThrow(
      'Auditoria assinada não pode ser alterada',
    );

    expect(softDelete).not.toHaveBeenCalled();
  });

  it('remove o arquivo da auditoria do storage quando a governanca falha depois do upload', async () => {
    const audit = {
      id: 'audit-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'Auditoria de campo',
      data_auditoria: new Date('2026-03-14T08:00:00.000Z'),
      created_at: new Date('2026-03-14T07:00:00.000Z'),
    } as unknown as Audit;
    tenantRepo.findOne.mockResolvedValue(audit);
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockRejectedValue(new Error('governance failed'));

    const file = {
      originalname: 'audit-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-audit'),
    } as Express.Multer.File;

    await expect(
      service.attachPdf('audit-1', 'company-1', file, 'user-1'),
    ).rejects.toThrow('governance failed');

    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/audits/sites/site-1/audit-1/audit-final.pdf',
      }),
    );
  });

  it('retorna contrato explicito quando a auditoria ainda nao possui PDF final emitido', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      pdf_file_key: null,
      pdf_folder_path: null,
      pdf_original_name: null,
    });

    await expect(service.getPdfAccess('audit-1', 'company-1')).resolves.toEqual(
      {
        entityId: 'audit-1',
        hasFinalPdf: false,
        availability: 'not_emitted',
        message: 'PDF final ainda não emitido para esta auditoria.',
        fileKey: null,
        folderPath: null,
        originalName: null,
        url: null,
      },
    );
  });

  it('retorna disponibilidade degradada quando a URL assinada nao pode ser emitida', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      pdf_file_key: 'documents/company-1/audits/audit-1/audit-final.pdf',
      pdf_folder_path: 'audits/company-1',
      pdf_original_name: 'audit-final.pdf',
    });
    (documentStorageService.getSignedUrl as jest.Mock).mockRejectedValueOnce(
      new Error('storage offline'),
    );

    await expect(service.getPdfAccess('audit-1', 'company-1')).resolves.toEqual(
      {
        entityId: 'audit-1',
        hasFinalPdf: true,
        availability: 'registered_without_signed_url',
        message:
          'PDF final emitido, mas a URL segura não está disponível no momento.',
        fileKey: 'documents/company-1/audits/audit-1/audit-final.pdf',
        folderPath: 'audits/company-1',
        originalName: 'audit-final.pdf',
        url: null,
      },
    );
  });

  it('retorna disponibilidade pronta quando o PDF final possui URL assinada', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1',
      company_id: 'company-1',
      pdf_file_key: 'documents/company-1/audits/audit-1/audit-final.pdf',
      pdf_folder_path: 'audits/company-1',
      pdf_original_name: 'audit-final.pdf',
    });

    await expect(service.getPdfAccess('audit-1', 'company-1')).resolves.toEqual(
      {
        entityId: 'audit-1',
        hasFinalPdf: true,
        availability: 'ready',
        message: null,
        fileKey: 'documents/company-1/audits/audit-1/audit-final.pdf',
        folderPath: 'audits/company-1',
        originalName: 'audit-final.pdf',
        url: 'https://signed.example/documents%2Fcompany-1%2Faudits%2Faudit-1%2Faudit-final.pdf',
      },
    );
  });

  it('gera código documental com prefixo AUD- para novas auditorias', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1234abcd',
      company_id: 'company-1',
      data_auditoria: new Date('2026-04-10T12:00:00.000Z'),
    });

    await expect(
      service.getValidationContext('audit-1234abcd', 'company-1'),
    ).resolves.toEqual({
      documentCode: 'AUD-2026-15-AUDIT-12',
      token: 'token-mock',
    });
  });

  it('usa o ano ISO da semana 53 na virada de 2026 para 2027', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1234abcd',
      company_id: 'company-1',
      data_auditoria: new Date('2027-01-01T00:00:00.000Z'),
    });

    await expect(
      service.getValidationContext('audit-1234abcd', 'company-1'),
    ).resolves.toMatchObject({ documentCode: 'AUD-2026-53-AUDIT-12' });
  });

  it('mantém uma coluna DATE de segunda-feira como data civil ao emitir código', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1234abcd',
      company_id: 'company-1',
      data_auditoria: new Date('2027-01-04T00:00:00.000Z'),
    });

    await expect(
      service.getValidationContext('audit-1234abcd', 'company-1'),
    ).resolves.toMatchObject({ documentCode: 'AUD-2027-01-AUDIT-12' });
  });

  it('preserva o código documental já gravado no registry', async () => {
    tenantRepo.findOne.mockResolvedValue({
      id: 'audit-1234abcd',
      company_id: 'company-1',
      data_auditoria: new Date('2027-01-01T00:00:00.000Z'),
    });
    jest
      .mocked(documentGovernanceService.getFinalDocumentCode)
      .mockResolvedValueOnce('AUD-LEGACY-DO-NOT-REWRITE');

    await expect(
      service.getValidationContext('audit-1234abcd', 'company-1'),
    ).resolves.toMatchObject({
      documentCode: 'AUD-LEGACY-DO-NOT-REWRITE',
    });
  });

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

    const readyAudit = (overrides: Partial<Audit> = {}) =>
      ({
        id: 'audit-gen-1',
        company_id: 'company-1',
        site_id: 'site-1',
        auditor_id: 'user-1',
        titulo: 'Auditoria emissão servidor',
        tipo_auditoria: 'Interna',
        data_auditoria: new Date('2026-04-15T12:00:00.000Z'),
        created_at: new Date('2026-04-15T07:00:00.000Z'),
        updated_at: new Date('2026-04-15T07:10:00.000Z'),
        company: { id: 'company-1', razao_social: 'Empresa Sintética' },
        site: { id: 'site-1', nome: 'Obra Norte' },
        auditor: { id: 'user-1', nome: 'Auditor' },
        pdf_file_key: null,
        pdf_folder_path: null,
        pdf_original_name: null,
        row_version: 2,
        ...overrides,
      }) as unknown as Audit;

    it('baixa logo antes de emitir token e retorna generated: true', async () => {
      const audit = readyAudit({
        company: {
          id: 'company-1',
          razao_social: 'Empresa Sintética',
          logo_storage_key: 'companies/company-1/logo.png',
          logo_content_type: 'image/png',
        },
      } as Partial<Audit>);
      const emitted = readyAudit({
        pdf_file_key:
          'documents/company-1/audits/sites/site-1/audit-gen-1/a.pdf',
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
        return Promise.resolve('token-audit');
      });
      tenantRepo.findOne
        .mockResolvedValueOnce(audit)
        .mockResolvedValueOnce(audit)
        .mockResolvedValueOnce(emitted);
      const update = jest.fn().mockResolvedValue({ affected: 1 });
      const findOne = jest
        .fn()
        .mockResolvedValue({ id: 'audit-gen-1', row_version: 2 });
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementationOnce(async (input: RegisterFinalDocumentInput) => {
        await input.persistEntityMetadata?.(
          { getRepository: () => ({ update, findOne }) } as never,
          'hash-gen',
        );
        return { hash: 'hash-gen', registryEntry: { id: 'reg-1' } };
      });

      const result = await service.generateFinalPdf(
        'audit-gen-1',
        'company-1',
        'user-1',
      );

      expect(result.generated).toBe(true);
      expect(result.hasFinalPdf).toBe(true);
      expect(callOrder).toEqual(['download_logo', 'issue_token']);
      const emittedDocumentCode = 'AUD-2026-16-AUDIT-GE';
      expect(publicValidationGrantService.issueToken).toHaveBeenCalledWith(
        expect.objectContaining({ code: emittedDocumentCode }),
      );
      expect(
        documentGovernanceService.registerFinalDocument,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ documentCode: emittedDocumentCode }),
      );
      expect(update).toHaveBeenCalledWith(
        { id: 'audit-gen-1', pdf_file_key: IsNull() },
        expect.objectContaining({ pdf_file_hash: 'hash-gen' }),
      );
    });

    it('emite e registra a auditoria com o código que já existe no registry', async () => {
      const audit = readyAudit();
      const emitted = readyAudit({
        pdf_file_key:
          'documents/company-1/audits/sites/site-1/audit-gen-1/a.pdf',
      });
      const storedDocumentCode = 'AUD-LEGACY-DO-NOT-REWRITE';
      jest
        .mocked(documentGovernanceService.getFinalDocumentCode)
        .mockResolvedValue(storedDocumentCode);
      tenantRepo.findOne
        .mockResolvedValueOnce(audit)
        .mockResolvedValueOnce(audit)
        .mockResolvedValueOnce(emitted);
      const update = jest.fn().mockResolvedValue({ affected: 1 });
      const findOne = jest
        .fn()
        .mockResolvedValue({ id: 'audit-gen-1', row_version: 2 });
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementationOnce(async (input: RegisterFinalDocumentInput) => {
        await input.persistEntityMetadata?.(
          { getRepository: () => ({ update, findOne }) } as never,
          'hash-gen',
        );
        return { hash: 'hash-gen', registryEntry: { id: 'reg-1' } };
      });

      const result = await service.generateFinalPdf('audit-gen-1', 'company-1');

      expect(result.generated).toBe(true);
      expect(publicValidationGrantService.issueToken).toHaveBeenCalledWith(
        expect.objectContaining({ code: storedDocumentCode }),
      );
      expect(
        documentGovernanceService.registerFinalDocument,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ documentCode: storedDocumentCode }),
      );
    });

    it('é idempotente quando pdf_file_key já existe (generated: false, sem token)', async () => {
      tenantRepo.findOne.mockResolvedValue(
        readyAudit({
          pdf_file_key: 'documents/company-1/audits/audit-gen-1/final.pdf',
        }),
      );

      const result = await service.generateFinalPdf('audit-gen-1', 'company-1');

      expect(result.generated).toBe(false);
      expect(result.hasFinalPdf).toBe(true);
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });

    it('retorna generated: false em corrida concorrente e limpa o arquivo enviado', async () => {
      const initial = readyAudit();
      const finished = readyAudit({
        pdf_file_key: 'documents/company-1/audits/audit-gen-1/final.pdf',
      });
      tenantRepo.findOne
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(initial)
        .mockResolvedValueOnce(finished)
        .mockResolvedValueOnce(finished);
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockRejectedValueOnce(
        new ConflictException('Esta auditoria já possui PDF final anexado.'),
      );

      const result = await service.generateFinalPdf('audit-gen-1', 'company-1');

      expect(result.generated).toBe(false);
      expect(result.hasFinalPdf).toBe(true);
      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });

    it('recusa com StaleEntityVersionException sem subir arquivo quando row_version muda antes de attachPdf', async () => {
      const rendered = readyAudit({ row_version: 2 });
      const updated = readyAudit({ row_version: 3 });
      tenantRepo.findOne
        .mockResolvedValueOnce(rendered)
        .mockResolvedValueOnce(updated)
        .mockResolvedValueOnce(updated);

      await expect(
        service.generateFinalPdf('audit-gen-1', 'company-1', 'user-1'),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
      expect(
        documentGovernanceService.registerFinalDocument,
      ).not.toHaveBeenCalled();
    });

    it('recusa com StaleEntityVersionException e limpa arquivo enviado quando row_version muda antes do lock', async () => {
      const rendered = readyAudit({ row_version: 2 });
      const updated = readyAudit({ row_version: 3 });
      tenantRepo.findOne
        .mockResolvedValueOnce(rendered)
        .mockResolvedValueOnce(rendered)
        .mockResolvedValueOnce(updated);
      const update = jest.fn().mockResolvedValue({ affected: 1 });
      const findOne = jest
        .fn()
        .mockResolvedValue({ id: 'audit-gen-1', row_version: 3 });
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementationOnce(async (input: RegisterFinalDocumentInput) => {
        await input.persistEntityMetadata?.(
          { getRepository: () => ({ update, findOne }) } as never,
          'hash-gen',
        );
        return { hash: 'hash-gen', registryEntry: { id: 'reg-1' } };
      });

      await expect(
        service.generateFinalPdf('audit-gen-1', 'company-1', 'user-1'),
      ).rejects.toBeInstanceOf(StaleEntityVersionException);
      expect(update).not.toHaveBeenCalled();
      expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    });

    it('retorna 503 antes de emitir token quando o logo falha no storage', async () => {
      tenantRepo.findOne.mockResolvedValue(
        readyAudit({
          company: {
            id: 'company-1',
            razao_social: 'Empresa Sintética',
            logo_storage_key: 'companies/company-1/missing.png',
            logo_content_type: 'image/png',
          },
        } as Partial<Audit>),
      );
      (
        documentStorageService.downloadFileBuffer as jest.Mock
      ).mockRejectedValueOnce(new Error('NoSuchKey'));

      await expect(
        service.generateFinalPdf('audit-gen-1', 'company-1'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });

    it('retorna 503 antes de emitir token quando evidência do checklist está inválida', async () => {
      tenantRepo.findOne.mockResolvedValue(
        readyAudit({
          checklist_respostas: [
            {
              sectionId: 's1',
              sectionTitle: 'Seção',
              questionId: 'q1',
              question: 'Pergunta',
              requirement: 'NR-1',
              criticality: 'alta',
              answer: 'nao',
              evidences: [
                {
                  id: 'ev-1',
                  fileName: 'quebrada.png',
                  mimeType: 'image/png',
                  size: 10,
                  dataUrl: 'https://broken.invalid/img.png',
                  capturedAt: '2026-04-15T10:00:00.000Z',
                },
              ],
            },
          ],
        }),
      );

      await expect(
        service.generateFinalPdf('audit-gen-1', 'company-1'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });

    it('retorna 503 quando a emissão do token de validação falha', async () => {
      tenantRepo.findOne.mockResolvedValue(readyAudit());
      publicValidationGrantService.issueToken.mockRejectedValueOnce(
        new Error('grant unavailable'),
      );

      await expect(
        service.generateFinalPdf('audit-gen-1', 'company-1'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
    });

    it('retorna 400 quando a auditoria não possui site_id vinculado', async () => {
      tenantRepo.findOne.mockResolvedValue(readyAudit({ site_id: '' }));

      await expect(
        service.generateFinalPdf('audit-gen-1', 'company-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });
  });

  describe('generateDraftPdf', () => {
    it('gera prévia em rascunho sem emitir token nem gravar', async () => {
      tenantRepo.findOne.mockResolvedValue({
        id: 'audit-draft',
        company_id: 'company-1',
        titulo: 'Auditoria rascunho',
        data_auditoria: new Date('2026-04-15T12:00:00.000Z'),
      });

      const result = await service.generateDraftPdf('audit-draft', 'company-1');

      expect(result.buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
      expect(
        documentGovernanceService.registerFinalDocument,
      ).not.toHaveBeenCalled();
    });

    it('recusa rascunho (409) quando já existe PDF final emitido', async () => {
      tenantRepo.findOne.mockResolvedValue({
        id: 'audit-final',
        company_id: 'company-1',
        pdf_file_key: 'documents/company-1/audits/audit-final/final.pdf',
      });

      await expect(
        service.generateDraftPdf('audit-final', 'company-1'),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('preservação de obra removida do catálogo', () => {
    const createServiceWithSitesRepo = () => {
      const sitesRepository = {
        findOne: jest.fn(),
      };
      const scopedService = new AuditsService(
        repository as unknown as Repository<Audit>,
        usersRepository as never,
        {
          wrap: jest.fn(() => tenantRepo),
        } as unknown as TenantRepositoryFactory,
        documentStorageService as DocumentStorageService,
        documentBundleService as DocumentBundleService,
        documentGovernanceService as DocumentGovernanceService,
        {
          issueToken: jest.fn().mockResolvedValue('token-mock'),
        } as unknown as import('../../shared/services/public-validation-grant.service').PublicValidationGrantService,
        signaturesService as unknown as SignaturesService,
        {
          getTenantId: jest.fn(() => 'company-1'),
          getContext: jest.fn(() => ({
            companyId: 'company-1',
            isSuperAdmin: true,
            siteScope: 'all',
          })),
        } as unknown as TenantService,
        sitesRepository as unknown as Repository<Site>,
      );
      return { scopedService, sitesRepository };
    };

    it('mantém obra removida na edição da auditoria quando site_id não muda', async () => {
      const { scopedService, sitesRepository } = createServiceWithSitesRepo();
      tenantRepo.findOne.mockResolvedValue({
        id: 'audit-1',
        company_id: 'company-1',
        site_id: 'site-removed',
        titulo: 'Auditoria antiga',
        pdf_file_key: null,
        row_version: 2,
      });
      usersRepository.findOne.mockResolvedValue({
        id: 'user-2',
        company_id: 'company-1',
        site_id: 'site-removed',
      });
      lockRepository.findOne.mockResolvedValue({
        id: 'audit-1',
        row_version: 2,
      });

      const saved = await scopedService.update(
        'audit-1',
        {
          titulo: 'Auditoria atualizada',
          data_auditoria: '2026-03-14',
          tipo_auditoria: 'Interna',
          site_id: 'site-removed',
          auditor_id: 'user-2',
        },
        'company-1',
      );

      expect(saved.site_id).toBe('site-removed');
      expect(sitesRepository.findOne).not.toHaveBeenCalled();
    });

    it('rejeita com 400 ao criar auditoria com obra removida do catálogo', async () => {
      const { scopedService, sitesRepository } = createServiceWithSitesRepo();
      sitesRepository.findOne.mockResolvedValueOnce({
        id: 'site-removed',
        company_id: 'company-1',
        deleted_at: new Date('2026-01-01T00:00:00.000Z'),
      });

      await expect(
        scopedService.create(
          {
            titulo: 'Nova auditoria',
            data_auditoria: '2026-03-14',
            tipo_auditoria: 'Interna',
            site_id: 'site-removed',
            auditor_id: 'user-2',
          },
          'company-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
