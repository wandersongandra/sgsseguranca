import { EntityManager, Repository } from 'typeorm';
import type { TenantService } from '../../../shared/tenant/tenant.service';
import type { DocumentStorageService } from '../../../shared/services/document-storage.service';
import type { PdfService } from '../../../shared/services/pdf.service';
import type { DocumentGovernanceService } from '../../document-registry/document-governance.service';
import type { SignaturesService } from '../../signatures/signatures.service';
import { AprLog } from '../entities/apr-log.entity';
import { Apr, AprStatus } from '../entities/apr.entity';
import { AprsPdfService } from './aprs-pdf.service';
import { markAuthorizedStorageReference } from '../../../shared/storage/storage-object-reference';

type RegisterFinalDocumentInput = Parameters<
  DocumentGovernanceService['registerFinalDocument']
>[0];

describe('AprsPdfService', () => {
  let service: AprsPdfService;

  let aprRepository: {
    findOne: jest.Mock;
    manager: {
      getRepository: jest.Mock;
    };
  };
  let aprLogsRepository: {
    create: jest.Mock;
    save: jest.Mock;
  };
  let tenantService: Pick<TenantService, 'getTenantId' | 'getContext'>;
  let documentStorageService: Pick<
    DocumentStorageService,
    | 'generateDocumentKey'
    | 'referenceForExistingObject'
    | 'uploadFile'
    | 'uploadFileWithCapability'
    | 'deleteFile'
    | 'getSignedUrl'
  >;
  let pdfService: Pick<PdfService, 'generateFromHtml'>;
  let documentGovernanceService: Pick<
    DocumentGovernanceService,
    'registerFinalDocument'
  >;
  let signaturesService: Pick<
    SignaturesService,
    'findByDocument' | 'resolveSignatureData'
  >;

  let publicValidationGrantService: { issueToken: jest.Mock };
  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalNextPublicAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const originalAppUrl = process.env.APP_URL;

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.sgs.example';
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;
    const update = jest.fn();
    const findEvidences = jest.fn().mockResolvedValue([]);

    aprRepository = {
      findOne: jest.fn(),
      manager: {
        getRepository: jest.fn((entity: { name?: string }) => {
          if (entity?.name === 'Apr') {
            return { update };
          }
          if (entity?.name === 'AprRiskEvidence') {
            return { find: findEvidences };
          }
          return {};
        }),
      },
    };

    aprLogsRepository = {
      create: jest.fn((input: Partial<AprLog>) => input as unknown as AprLog),
      save: jest.fn(() => Promise.resolve()),
    };
    tenantService = {
      getTenantId: jest.fn(() => 'company-1'),
      getContext: jest.fn(() => ({
        siteScope: 'all',
        companyId: 'company-1',
        isSuperAdmin: false,
      })),
    };
    documentStorageService = {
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
        }),
      ),
      generateDocumentKey: jest.fn(
        () => 'documents/company-1/aprs/sites/site-1/apr-1/apr-final.pdf',
      ),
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
    };
    pdfService = {
      generateFromHtml: jest.fn(() => Promise.resolve(Buffer.from('%PDF-1.4'))),
    };
    documentGovernanceService = {
      registerFinalDocument: jest.fn(
        async (input: RegisterFinalDocumentInput) => {
          await input.persistEntityMetadata?.(
            aprRepository.manager as unknown as EntityManager,
            'hash-1',
          );
          return {
            hash: 'hash-1',
            registryEntry: { id: 'registry-1' },
          } as never;
        },
      ),
    };
    signaturesService = {
      findByDocument: jest.fn(() =>
        Promise.resolve([
          { user_id: 'user-1', signature_data: 'assinatura' },
        ] as unknown as Awaited<
          ReturnType<SignaturesService['findByDocument']>
        >),
      ),
      resolveSignatureData: jest.fn((signature) =>
        Promise.resolve(signature.signature_data ?? null),
      ),
    };

    publicValidationGrantService = {
      issueToken: jest.fn().mockResolvedValue('token-publico'),
    };
    service = new AprsPdfService(
      aprRepository as unknown as Repository<Apr>,
      aprLogsRepository as unknown as Repository<AprLog>,
      tenantService as TenantService,
      documentStorageService as DocumentStorageService,
      pdfService as PdfService,
      documentGovernanceService as DocumentGovernanceService,
      signaturesService as SignaturesService,
      publicValidationGrantService as never,
      {
        runExclusive: jest.fn(
          (
            _id: string,
            operation: (assertHealthy: () => void) => Promise<unknown>,
          ) => operation(() => {}),
        ),
      } as never,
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

  it('storeFinalPdfBuffer salva no storage governado e persiste metadados na APR', async () => {
    const apr = {
      id: 'apr-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'APR Torre',
      numero: 'APR-001',
      data_inicio: new Date('2026-03-14T10:00:00.000Z'),
      created_at: new Date('2026-03-14T09:00:00.000Z'),
    } as unknown as Apr;
    const buffer = Buffer.from('%PDF-apr');

    const result = await service.storeFinalPdfBuffer(apr, {
      buffer,
      originalName: 'apr-final.pdf',
      mimeType: 'application/pdf',
      userId: 'user-1',
    });

    expect(
      documentStorageService.uploadFileWithCapability,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/aprs/sites/site-1/apr-1/apr-final.pdf',
      }),
      buffer,
      'application/pdf',
    );
    expect(
      documentGovernanceService.registerFinalDocument,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'apr',
        entityId: 'apr-1',
        fileKey: 'documents/company-1/aprs/sites/site-1/apr-1/apr-final.pdf',
        createdBy: 'user-1',
      }),
    );
    expect(result).toEqual({
      fileKey: 'documents/company-1/aprs/sites/site-1/apr-1/apr-final.pdf',
      folderPath: 'documents/company-1/aprs/sites/site-1/apr-1',
      originalName: 'apr-final.pdf',
    });
  });

  it('storeFinalPdfBuffer exclui arquivo do storage quando governance lança erro', async () => {
    const apr = {
      id: 'apr-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'APR Torre',
      numero: 'APR-001',
      data_inicio: new Date('2026-03-14T10:00:00.000Z'),
      created_at: new Date('2026-03-14T09:00:00.000Z'),
    } as unknown as Apr;

    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockRejectedValue(new Error('governance falhou'));

    await expect(
      service.storeFinalPdfBuffer(apr, {
        buffer: Buffer.from('%PDF-apr'),
        originalName: 'apr-final.pdf',
        mimeType: 'application/pdf',
        userId: 'user-1',
      }),
    ).rejects.toThrow('governance falhou');

    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/aprs/sites/site-1/apr-1/apr-final.pdf',
      }),
    );
  });

  it('attachPdf foi descontinuado e não registra PDF final oficial', () => {
    const file = {
      originalname: 'apr-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-apr'),
    } as Express.Multer.File;

    expect(() => service.attachPdf('apr-1', file, 'user-1')).toThrow(
      'Anexo manual de PDF final descontinuado',
    );
    expect(documentStorageService.uploadFile).not.toHaveBeenCalled();
    expect(
      documentGovernanceService.registerFinalDocument,
    ).not.toHaveBeenCalled();
  });

  it('generateFinalPdf retorna acesso existente sem regerar quando PDF já existe', async () => {
    aprRepository.findOne.mockResolvedValue({
      id: 'apr-1',
      company_id: 'company-1',
      pdf_file_key: 'documents/company-1/aprs/apr-1/existing.pdf',
      pdf_folder_path: 'aprs/company-1',
      pdf_original_name: 'APR-001_v1.pdf',
    });

    const result = await service.generateFinalPdf('apr-1', 'user-1');

    expect(pdfService.generateFromHtml).not.toHaveBeenCalled();
    expect(result.generated).toBe(false);
    expect(result.hasFinalPdf).toBe(true);
    expect(result.entityId).toBe('apr-1');
  });

  it('generateFinalPdf gera PDF oficial e retorna acesso governado', async () => {
    aprRepository.findOne
      .mockResolvedValueOnce({
        id: 'apr-1',
        company_id: 'company-1',
        pdf_file_key: null,
        pdf_folder_path: null,
        pdf_original_name: null,
      })
      .mockResolvedValueOnce({
        id: 'apr-1',
        company_id: 'company-1',
        site_id: 'site-1',
        titulo: 'APR Torre',
        numero: 'APR-001',
        status: AprStatus.APROVADA,
        data_inicio: new Date('2026-03-14T10:00:00.000Z'),
        data_fim: new Date('2026-03-20T10:00:00.000Z'),
        created_at: new Date('2026-03-14T09:00:00.000Z'),
        updated_at: new Date('2026-03-14T09:30:00.000Z'),
        pdf_file_key: null,
        is_modelo: false,
        participants: [
          {
            id: 'user-1',
            nome: 'Maria',
            funcao: 'Técnica de Segurança',
            profile: { nome: 'TST' },
          },
        ],
        company: {
          razao_social: 'Empresa Teste',
          cnpj: '00.000.000/0001-00',
        },
        site: { nome: 'Obra Centro' },
        elaborador: { nome: 'Maria' },
        risk_items: [
          {
            id: 'risk-1',
            atividade: 'Montagem de estrutura metálica',
            agente_ambiental: 'jhguh8h8i',
            condicao_perigosa: 'jghuhuihui',
            fonte_circunstancia: 'jguhuhuhgu',
            lesao: 'gugiuguhu',
            probabilidade: 4,
            severidade: 5,
            categoria_risco: 'Crítico',
            medidas_prevencao:
              'Isolar a área, inspecionar ancoragem e exigir linha de vida certificada.',
          },
        ],
      })
      .mockResolvedValueOnce(null) // supersedingRow check — no superseding APR
      .mockResolvedValueOnce({
        id: 'apr-1',
        company_id: 'company-1',
        site_id: 'site-1',
        pdf_file_key: 'documents/company-1/aprs/apr-1/apr-final.pdf',
        pdf_folder_path: 'aprs/company-1',
        pdf_original_name: 'APR-001_v1.pdf',
      });

    const result = await service.generateFinalPdf('apr-1', 'user-1');

    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('APR - ANÁLISE PRELIMINAR DE RISCOS'),
      expect.objectContaining({
        format: 'A4',
        landscape: true,
        preferCssPageSize: true,
        displayHeaderFooter: true,
        headerTemplate: '<div></div>',
        margin: {
          top: '0mm',
          right: '0mm',
          bottom: '14mm',
          left: '0mm',
        },
      }),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        footerTemplate: expect.stringContaining('pageNumber') as unknown,
      }),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        footerTemplate: expect.stringContaining('totalPages') as unknown,
      }),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('size: A4 landscape;'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('APR - ANÁLISE PRELIMINAR DE RISCOS'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('Reconhecimento de Riscos'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('Medidas de Prevenção'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('critério de ação'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('Assinaturas registradas'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('Cargo / função'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('Técnica de Segurança'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('Assinatura registrada no SGS'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.not.stringContaining('Calculado e registrado após a emissão'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('.apr-risk-table'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('.risk-badge--critical'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('--brand: #1F4E79;'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('Validação e autenticidade'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('Verificação pública'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining(
        'https://app.sgs.example/validar/APR-2026-APR1?token=token-publico',
      ),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.not.stringContaining('/public/aprs/verify'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.not.stringContaining('Código de verificação'),
      expect.any(Object),
    );
    expect(publicValidationGrantService.issueToken).toHaveBeenCalledWith({
      code: 'APR-2026-APR1',
      companyId: 'company-1',
      documentId: 'apr-1',
      portal: 'apr_public_validation',
    });
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.not.stringContaining(
        'Documento técnico governado — emitido pela esteira oficial do SGS',
      ),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        footerTemplate: expect.stringContaining(
          'Documento eletrônico SGS',
        ) as unknown,
      }),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        footerTemplate: expect.stringContaining('ID APR-') as unknown,
      }),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.stringContaining('Informação operacional não qualificada'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.not.stringContaining('jhguh8h8i'),
      expect.any(Object),
    );
    expect(pdfService.generateFromHtml).toHaveBeenCalledWith(
      expect.not.stringContaining('jghuhuihui'),
      expect.any(Object),
    );
    expect(
      documentStorageService.uploadFileWithCapability,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/aprs/sites/site-1/apr-1/apr-final.pdf',
      }),
      expect.any(Buffer),
      'application/pdf',
    );
    expect(result).toMatchObject({
      entityId: 'apr-1',
      generated: true,
      hasFinalPdf: true,
    });
  });

  it('usa cabeçalho Variante B repetido, CNPJ formatado, horário America/Sao_Paulo sem deslocar datas civis, banner supersedido acentuado e sem fallback de IDs', async () => {
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      {
        id: 'sig-2',
        user_id: '550e8400-e29b-41d4-a716-446655440001',
        type: 'drawn',
        signed_at: new Date('2026-03-14T15:30:00.000Z'),
        created_at: new Date('2026-03-14T15:30:00.000Z'),
        signature_hash: 'bbbb2222cccc3333',
        signature_data: 'assinatura-tardia',
        user: { nome: 'Maria' },
      },
      {
        id: 'sig-1',
        user_id: '550e8400-e29b-41d4-a716-446655440001',
        type: 'hmac',
        signed_at: new Date('2026-03-14T13:15:00.000Z'),
        created_at: new Date('2026-03-14T13:15:00.000Z'),
        signature_hash: 'aaaa1111bbbb2222',
        signature_data: 'assinatura-inicial',
        user: { nome: 'Maria' },
      },
    ]);

    aprRepository.findOne
      .mockResolvedValueOnce({
        id: 'apr-2',
        company_id: 'company-1',
        pdf_file_key: null,
        pdf_folder_path: null,
        pdf_original_name: null,
      })
      .mockResolvedValueOnce({
        id: 'apr-2',
        company_id: 'EMP-999',
        site_id: 'SITE-888',
        elaborador_id: 'USR-777',
        titulo: 'APR Subestação',
        numero: 'APR-2026-099',
        status: AprStatus.APROVADA,
        versao: 2,
        data_inicio: '2026-05-22',
        data_fim: '2026-05-23',
        created_at: new Date('2026-05-22T01:30:00.000Z'),
        updated_at: new Date('2026-05-22T14:45:00.000Z'),
        pdf_file_key: null,
        is_modelo: false,
        participants: [
          {
            id: '550e8400-e29b-41d4-a716-446655440001',
            nome: 'Maria',
            funcao: 'Técnica de Segurança',
            profile: { nome: 'TST' },
          },
        ],
        company: {
          razao_social: 'EMP-999',
          cnpj: '11222333000181',
        },
        site: null,
        elaborador: null,
        risk_items: [
          {
            id: 'risk-1',
            atividade: 'Inspeção de painel',
            agente_ambiental: 'Eletricidade',
            condicao_perigosa: 'Barreira aberta',
            fonte_circunstancia: 'Cubículo MT',
            lesao: 'Choque elétrico',
            probabilidade: 2,
            severidade: 4,
            categoria_risco: 'Substancial',
            medidas_prevencao: 'Bloqueio e etiquetagem',
            prazo: '2026-05-25',
          },
        ],
      })
      .mockResolvedValueOnce({ id: 'apr-3' }) // superseded!
      .mockResolvedValueOnce({
        id: 'apr-2',
        company_id: 'company-1',
        site_id: 'SITE-888',
        pdf_file_key: 'documents/company-1/aprs/apr-2/apr-final.pdf',
        pdf_folder_path: 'aprs/company-1',
        pdf_original_name: 'APR-2026-099_v2.pdf',
      });

    await service.generateFinalPdf('apr-2', 'user-1');

    const [html] = (pdfService.generateFromHtml as jest.Mock).mock.calls[0] as [
      string,
    ];
    expect(html).toContain('<table class="doc-shell">');
    expect(html).toContain('Nº APR-2026-099');
    expect(html).toContain('11.222.333/0001-81');
    expect(html).toContain('22/05/2026 a 23/05/2026');
    expect(html).toContain('Prazo: 25/05/2026');
    // 13:15 UTC -> 10:15 America/Sao_Paulo (earliest signature chosen for Maria!)
    expect(html).toContain('14/03/2026 10:15');
    expect(html).toContain('Assinatura eletrônica por PIN');
    expect(html).toContain(
      'VERSÃO SUPERSEDIDA — Existe uma versão mais recente deste documento. Consulte o sistema para a versão vigente.',
    );
    expect(html).not.toContain('EMP-999');
    expect(html).not.toContain('SITE-888');
    expect(html).not.toContain('USR-777');
    expect(html).not.toContain('550e8400-e29b-41d4-a716-446655440001');
    expect(html).toContain('<table class="metrics-table">');
    expect(html).not.toContain('metric-card');
    // Um risco não pode ser cortado entre duas páginas, longe das suas medidas.
    expect(html).toMatch(
      /\.apr-risk-table tbody tr \{[^}]*break-inside: avoid;/,
    );
    // Título de seção e rótulo não ficam no pé da página sem o seu conteúdo.
    expect(html).toMatch(/\.section-banner::after \{ height: 56px;/);
    expect(html).toMatch(
      /\.kv-box,\s*\.metrics-table tr \{ break-inside: avoid;/,
    );

    // Participant row for Maria must pick the earliest signature (hmac, 10:15), not the later drawn one (12:30)
    const participantsSection = html.slice(
      html.indexOf('Participantes (1)'),
      html.indexOf('Atividades previstas'),
    );
    expect(participantsSection).toContain('14/03/2026 10:15');
    expect(participantsSection).toContain('Assinatura eletrônica por PIN');
    expect(participantsSection).not.toContain('14/03/2026 12:30');
  });

  it('desempata assinaturas com timestamps iguais em ordem reversa de inserção por id ASC', async () => {
    const equalTs = new Date('2026-03-14T15:00:00.000Z');
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      {
        id: '00000000-0000-4000-8000-000000000002',
        user_id: 'user-1',
        type: 'drawn',
        signed_at: equalTs,
        created_at: equalTs,
        signature_hash: '2222222222222222',
        signature_data: 'assinatura-b',
        user: { nome: 'Maria B' },
      },
      {
        id: '00000000-0000-4000-8000-000000000001',
        user_id: 'user-1',
        type: 'hmac',
        signed_at: equalTs,
        created_at: equalTs,
        signature_hash: '1111111111111111',
        signature_data: 'assinatura-a',
        user: { nome: 'Maria A' },
      },
    ]);

    aprRepository.findOne
      .mockResolvedValueOnce({
        id: 'apr-3',
        company_id: 'company-1',
        pdf_file_key: null,
        pdf_folder_path: null,
        pdf_original_name: null,
      })
      .mockResolvedValueOnce({
        id: 'apr-3',
        company_id: 'company-1',
        site_id: 'site-1',
        titulo: 'APR Empate',
        numero: 'APR-003',
        status: AprStatus.APROVADA,
        data_inicio: '2026-05-22',
        data_fim: '2026-05-23',
        pdf_file_key: null,
        is_modelo: false,
        participants: [{ id: 'user-1', nome: 'Maria' }],
        company: { razao_social: 'Empresa Teste', cnpj: '11222333000181' },
        site: { nome: 'Obra Centro' },
        elaborador: { nome: 'Maria' },
        risk_items: [],
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'apr-3',
        company_id: 'company-1',
        site_id: 'site-1',
        pdf_file_key: 'documents/company-1/aprs/apr-3/apr-final.pdf',
        pdf_folder_path: 'aprs/company-1',
        pdf_original_name: 'APR-003_v1.pdf',
      });

    await service.generateFinalPdf('apr-3', 'user-1');

    const [html] = (pdfService.generateFromHtml as jest.Mock).mock.calls[0] as [
      string,
    ];
    const sigSection = html.slice(html.indexOf('Assinaturas registradas'));
    expect(sigSection.indexOf('Maria A')).toBeLessThan(
      sigSection.indexOf('Maria B'),
    );
    const participantsSection = html.slice(
      html.indexOf('Participantes (1)'),
      html.indexOf('Atividades previstas'),
    );
    expect(participantsSection).toContain('Assinatura eletrônica por PIN');
  });

  it('falha antes de armazenar o PDF oficial quando a origem pública não está configurada', async () => {
    delete process.env.FRONTEND_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;

    aprRepository.findOne
      .mockResolvedValueOnce({
        id: 'apr-no-origin',
        company_id: 'company-1',
        pdf_file_key: null,
        pdf_folder_path: null,
        pdf_original_name: null,
      })
      .mockResolvedValueOnce({
        id: 'apr-no-origin',
        company_id: 'company-1',
        site_id: 'site-1',
        titulo: 'APR Sem Origem',
        numero: 'APR-004',
        status: AprStatus.APROVADA,
        data_inicio: '2026-05-22',
        data_fim: '2026-05-23',
        pdf_file_key: null,
        is_modelo: false,
        participants: [{ id: 'user-1', nome: 'Maria' }],
        company: { razao_social: 'Empresa Teste', cnpj: '11222333000181' },
        site: { nome: 'Obra Centro' },
        elaborador: { nome: 'Maria' },
        risk_items: [],
      })
      .mockResolvedValueOnce(null);

    await expect(
      service.generateFinalPdf('apr-no-origin', 'user-1'),
    ).rejects.toThrow(/origem pública/i);

    expect(
      documentStorageService.uploadFileWithCapability,
    ).not.toHaveBeenCalled();
    expect(
      documentGovernanceService.registerFinalDocument,
    ).not.toHaveBeenCalled();
  });

  it('traduz residual_risk, tipo_atividade, hierarquia_controle e approver_role no HTML do PDF da APR', async () => {
    for (const [code, label] of [
      ['LOW', 'Baixo'],
      ['MEDIUM', 'Médio'],
      ['HIGH', 'Alto'],
      ['CRITICAL', 'Crítico'],
    ] as const) {
      (pdfService.generateFromHtml as jest.Mock).mockClear();

      aprRepository.findOne
        .mockResolvedValueOnce({
          id: `apr-${code}`,
          company_id: 'company-1',
          pdf_file_key: null,
          pdf_folder_path: null,
          pdf_original_name: null,
        })
        .mockResolvedValueOnce({
          id: `apr-${code}`,
          company_id: 'company-1',
          site_id: 'site-1',
          titulo: `APR ${code}`,
          numero: `APR-${code}`,
          status: AprStatus.APROVADA,
          data_inicio: '2026-05-22',
          data_fim: '2026-05-23',
          tipo_atividade: 'trabalho_altura',
          residual_risk: code,
          pdf_file_key: null,
          is_modelo: false,
          participants: [{ id: 'user-1', nome: 'Maria' }],
          company: { razao_social: 'Empresa Teste', cnpj: '11222333000181' },
          site: { nome: 'Obra Centro' },
          elaborador: { nome: 'Maria' },
          risk_items: [
            {
              id: 'ri-1',
              atividade: 'Montagem',
              agente_ambiental: 'Altura',
              condicao_perigosa: 'Borda desprotegida',
              hierarquia_controle: 'epc',
            },
          ],
          approval_steps: [
            {
              level_order: 1,
              title: 'Aprovação executiva',
              approver_role: 'SUPER_ADMIN',
              status: 'approved',
              decided_at: '2026-05-22T14:00:00.000Z',
            },
          ],
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: `apr-${code}`,
          company_id: 'company-1',
          site_id: 'site-1',
          pdf_file_key: `documents/company-1/aprs/apr-${code}/apr-final.pdf`,
          pdf_folder_path: 'aprs/company-1',
          pdf_original_name: `APR-${code}_v1.pdf`,
        });

      await service.generateFinalPdf(`apr-${code}`, 'user-1');

      const [html] = (pdfService.generateFromHtml as jest.Mock).mock
        .calls[0] as [string];
      expect(html).toContain('Risco residual');
      expect(html).toContain(label);
      expect(html).not.toContain(`>${code}<`);
      expect(html).toContain('Trabalho em Altura');
      expect(html).not.toContain('trabalho_altura');
      expect(html).toContain('Controle de engenharia (EPC)');
      expect(html).toContain('Super Administrador');
      expect(html).not.toContain('SUPER_ADMIN');
    }
  });
});
