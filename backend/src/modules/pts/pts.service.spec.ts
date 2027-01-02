import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { excelExportQuery } from '../../../test/helpers/excel-export-query';
import {
  EntityManager,
  IsNull,
  QueryFailedError,
  Repository,
  getMetadataArgsStorage,
} from 'typeorm';
import * as ExcelJS from 'exceljs';
import { PtsService } from './pts.service';
import { Pt, PtStatus } from './entities/pt.entity';
import { PtProrrogacao } from './entities/pt-prorrogacao.entity';
import { PtAccess } from './entities/pt-acesso.entity';
import { Training } from '../trainings/entities/training.entity';
import { Signature } from '../signatures/entities/signature.entity';
import { Company } from '../companies/entities/company.entity';
import { AuditLog } from '../audit-trail/entities/audit-log.entity';
import { TenantService } from '../../shared/tenant/tenant.service';
import { RiskCalculationService } from '../../shared/services/risk-calculation.service';
import { AuditService } from '../audit-trail/audit.service';
import { WorkerOperationalStatusService } from '../users/worker-operational-status.service';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { DocumentGovernanceService } from '../document-registry/document-governance.service';
import type { DocumentBundleService } from '../../shared/services/document-bundle.service';
import { AuditAction } from '../audit-trail/enums/audit-action.enum';
import { SignaturesService } from '../signatures/signatures.service';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { Site } from '../sites/entities/site.entity';
import { Apr } from '../aprs/entities/apr.entity';
import { extractPdfText } from '../../../test/helpers/pdf-text';
import { User } from '../users/entities/user.entity';
import type { ForensicTrailService } from '../forensic-trail/forensic-trail.service';
import { FORENSIC_EVENT_TYPES } from '../forensic-trail/forensic-trail.constants';
import type { AppendForensicTrailEventInput } from '../forensic-trail/forensic-trail.service';
import { markAuthorizedStorageReference } from '../../shared/storage/storage-object-reference';
import { findRemovedPeople } from '../users/document-people';
import {
  HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR,
  PT_CHECKLIST_CATALOG,
  type PtChecklistFieldName,
} from './pt-checklist-rules';

type SpecializedItem = NonNullable<Pt['trabalho_altura_checklist']>[number];
type RecommendationItem = NonNullable<
  Pt['recomendacoes_gerais_checklist']
>[number];
type RapidRiskItem = NonNullable<Pt['analise_risco_rapida_checklist']>[number];

type BuiltValidChecklists = {
  analise_risco_rapida_checklist: RapidRiskItem[];
  recomendacoes_gerais_checklist: RecommendationItem[];
  trabalho_altura_checklist: SpecializedItem[];
  trabalho_eletrico_checklist: SpecializedItem[];
  trabalho_quente_checklist: SpecializedItem[];
  trabalho_espaco_confinado_checklist: SpecializedItem[];
  trabalho_escavacao_checklist: SpecializedItem[];
};

const buildSpecializedChecklist = (
  field: Exclude<
    PtChecklistFieldName,
    'analise_risco_rapida_checklist' | 'recomendacoes_gerais_checklist'
  >,
): SpecializedItem[] =>
  PT_CHECKLIST_CATALOG[field].map((def) => {
    let resposta: SpecializedItem['resposta'] = 'Sim';
    if (def.kind === 'hazard' || def.requiresCategoryOnYes) {
      resposta = 'Não';
    } else if (def.dependsOn) {
      resposta = 'Não aplicável';
    }
    return {
      id: def.id,
      pergunta: def.pergunta,
      ...(def.section ? { section: def.section } : {}),
      resposta,
    };
  });

const buildValidPtChecklists = (): BuiltValidChecklists => ({
  analise_risco_rapida_checklist:
    PT_CHECKLIST_CATALOG.analise_risco_rapida_checklist.map((def) => ({
      id: def.id,
      pergunta: def.pergunta,
      secao: def.secao || 'basica',
      resposta: def.kind === 'hazard' ? 'Não' : 'Sim',
    })),
  recomendacoes_gerais_checklist:
    PT_CHECKLIST_CATALOG.recomendacoes_gerais_checklist.map((def) => ({
      id: def.id,
      pergunta: def.pergunta,
      resposta: 'Ciente',
    })),
  trabalho_altura_checklist: buildSpecializedChecklist(
    'trabalho_altura_checklist',
  ),
  trabalho_eletrico_checklist: buildSpecializedChecklist(
    'trabalho_eletrico_checklist',
  ),
  trabalho_quente_checklist: buildSpecializedChecklist(
    'trabalho_quente_checklist',
  ),
  trabalho_espaco_confinado_checklist: buildSpecializedChecklist(
    'trabalho_espaco_confinado_checklist',
  ),
  trabalho_escavacao_checklist: buildSpecializedChecklist(
    'trabalho_escavacao_checklist',
  ),
});

jest.mock('../users/document-people', () => ({
  ...jest.requireActual<typeof import('../users/document-people')>(
    '../users/document-people',
  ),
  findRemovedPeople: jest.fn(),
}));

const findRemovedPeopleMock = jest.mocked(findRemovedPeople);

beforeEach(() => {
  findRemovedPeopleMock.mockResolvedValue(new Set());
});

type RegisterFinalDocumentInput = Parameters<
  DocumentGovernanceService['registerFinalDocument']
>[0];
type RemoveFinalDocumentReferenceInput = Parameters<
  DocumentGovernanceService['removeFinalDocumentReference']
>[0];

describe('PtsService', () => {
  let service: PtsService;
  let ptsRepository: jest.Mocked<Repository<Pt>>;
  let companiesRepository: jest.Mocked<Repository<Company>>;
  let auditLogsRepository: jest.Mocked<Repository<AuditLog>>;
  let ptsSaveMock: jest.Mock;
  let auditLogsFindMock: jest.Mock;
  let tenantService: Partial<TenantService>;
  let riskCalculationService: Partial<RiskCalculationService>;
  let auditService: Partial<AuditService>;
  let workerOperationalStatusService: Partial<WorkerOperationalStatusService>;
  let documentStorageService: Partial<DocumentStorageService>;
  let documentGovernanceService: Partial<DocumentGovernanceService>;
  let signaturesService: Partial<SignaturesService>;
  let publicValidationGrantService: {
    issueToken: jest.Mock;
  };
  let forensicTrailService: Partial<ForensicTrailService>;
  let getRepositoryMock: jest.Mock<unknown, [unknown?]>;
  let signaturesRepository: {
    find: jest.Mock;
    findOne: jest.Mock;
    delete: jest.Mock;
    softDelete: jest.Mock;
  };
  let defaultScopedRepository: {
    exist: jest.Mock;
    find: jest.Mock;
    count: jest.Mock;
    findOne: jest.Mock;
  };

  beforeEach(() => {
    ptsSaveMock = jest.fn((input: Pt) => Promise.resolve(input));
    auditLogsFindMock = jest.fn();
    ptsRepository = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: ptsSaveMock,
      create: jest.fn((input: Partial<Pt>) => input),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
      count: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<Repository<Pt>>;
    companiesRepository = {
      findOne: jest.fn(),
    } as unknown as jest.Mocked<Repository<Company>>;
    auditLogsRepository = {
      find: auditLogsFindMock,
    } as unknown as jest.Mocked<Repository<AuditLog>>;
    tenantService = {
      getTenantId: jest.fn().mockReturnValue('company-1'),
      getContext: jest.fn().mockReturnValue({
        companyId: 'company-1',
        siteScope: 'all',
        isSuperAdmin: false,
      }),
    };
    riskCalculationService = {
      calculateScore: jest.fn(),
      classifyByScore: jest.fn(),
    };
    auditService = {
      log: jest.fn(),
    };
    workerOperationalStatusService = {
      getByUserIds: jest.fn().mockResolvedValue([]),
    };
    documentStorageService = {
      generateDocumentKey: jest.fn(
        () => 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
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
    };
    documentGovernanceService = {
      listFinalDocuments: jest.fn(),
      registerFinalDocument: jest.fn(),
      removeFinalDocumentReference: jest.fn(),
    };
    const documentBundleService = {
      buildWeeklyPdfBundle: jest.fn(),
    };
    signaturesService = {
      findByDocument: jest.fn().mockResolvedValue([]),
      createWithManager: jest.fn().mockResolvedValue({
        id: 'signature-1',
        signature_data_key: null,
      }),
      replaceDocumentSignatures: jest.fn().mockResolvedValue([]),
    };
    publicValidationGrantService = {
      issueToken: jest.fn().mockResolvedValue('pt-validation-token'),
    };
    forensicTrailService = {
      append: jest.fn().mockResolvedValue(undefined),
    };
    defaultScopedRepository = {
      exist: jest.fn().mockResolvedValue(true),
      find: jest.fn().mockResolvedValue([]),
      count: jest
        .fn()
        .mockImplementation((opts?: { where?: { id?: string[] } }) => {
          const ids = opts?.where?.id;
          return Array.isArray(ids) ? ids.length : 0;
        }),
      findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
    };
    getRepositoryMock = jest.fn((entity: unknown) =>
      entity === Company ? companiesRepository : defaultScopedRepository,
    );
    signaturesRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      softDelete: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    (
      ptsRepository as unknown as {
        manager: { getRepository: jest.Mock; transaction: jest.Mock };
      }
    ).manager = {
      getRepository: getRepositoryMock,
      transaction: jest.fn((callback: (manager: unknown) => unknown) =>
        Promise.resolve(
          callback({
            getRepository: jest.fn((entity: unknown) => {
              if (entity === Pt) {
                return {
                  create: jest.fn((input: Pt) => input),
                  findOne: jest.fn((options: unknown) =>
                    ptsRepository.findOne(options as never),
                  ),
                  save: jest.fn((input: Pt) => Promise.resolve(input)),
                };
              }
              if (entity === PtProrrogacao) {
                return {
                  create: jest.fn((input: unknown) => input),
                  save: jest.fn((input: unknown) =>
                    Promise.resolve({ id: 'prorr-1', ...(input as object) }),
                  ),
                };
              }
              if (entity === PtAccess) {
                const mockedRepo = getRepositoryMock(entity) as {
                  create?: jest.Mock;
                  save?: jest.Mock;
                  find?: jest.Mock;
                };
                if (typeof mockedRepo?.save === 'function') {
                  return mockedRepo;
                }
                return {
                  create: jest.fn((input: unknown) => input),
                  save: jest.fn((input: unknown) =>
                    Promise.resolve({ id: 'acc-1', ...(input as object) }),
                  ),
                  find: jest.fn().mockResolvedValue([]),
                };
              }
              if (entity === Signature) {
                return signaturesRepository;
              }
              return getRepositoryMock(entity) as {
                exist?: jest.Mock;
                count?: jest.Mock;
                findOne?: jest.Mock;
              };
            }),
            query: jest.fn(async (_sql: string, params?: unknown[]) => {
              const id = typeof params?.[0] === 'string' ? params[0] : '';
              const tenantId =
                typeof params?.[1] === 'string' ? params[1] : undefined;
              const scopedPt = await ptsRepository.findOne({
                where: tenantId ? { id, company_id: tenantId } : { id },
              });
              if (_sql.includes('pt_executantes')) {
                return Array.isArray(scopedPt?.executantes)
                  ? scopedPt.executantes.map((user) => ({
                      user_id: user.id,
                      nome: user.nome,
                      funcao: user.funcao,
                    }))
                  : [{ user_id: 'user-1' }];
              }
              if (_sql.includes('pt_supervisores_entrada')) {
                return Array.isArray(scopedPt?.supervisores_entrada)
                  ? scopedPt.supervisores_entrada.map((user) => ({
                      user_id: user.id,
                      nome: user.nome,
                      funcao: user.funcao,
                    }))
                  : [];
              }
              if (_sql.includes('pt_vigias')) {
                return Array.isArray(scopedPt?.vigias)
                  ? scopedPt.vigias.map((user) => ({
                      user_id: user.id,
                      nome: user.nome,
                      funcao: user.funcao,
                    }))
                  : [];
              }
              if (_sql.includes('pt_prorrogacoes')) {
                return Array.isArray(scopedPt?.prorrogacoes)
                  ? scopedPt.prorrogacoes
                  : [];
              }
              if (_sql.includes('pt_acessos')) {
                return Array.isArray(scopedPt?.acessos) ? scopedPt.acessos : [];
              }
              return scopedPt ? [scopedPt] : [];
            }),
          }),
        ),
      ),
    };

    service = new PtsService(
      ptsRepository,
      companiesRepository,
      auditLogsRepository,
      tenantService as TenantService,
      riskCalculationService as RiskCalculationService,
      auditService as unknown as AuditService,
      workerOperationalStatusService as WorkerOperationalStatusService,
      documentStorageService as DocumentStorageService,
      documentGovernanceService as DocumentGovernanceService,
      documentBundleService as unknown as DocumentBundleService,
      signaturesService as SignaturesService,
      publicValidationGrantService as unknown as PublicValidationGrantService,
      forensicTrailService as ForensicTrailService,
    );
  });

  it('rejeita company_id recebido no create antes de resolver o tenant', async () => {
    await expect(
      service.create({ company_id: 'company-1' } as never),
    ).rejects.toMatchObject({ status: 400 });
  });

  const useCreateTransaction = (
    save: jest.Mock = jest.fn((input: Pt) =>
      Promise.resolve({ ...input, id: 'pt-new' }),
    ),
  ) => {
    const manager = { getRepository: jest.fn(() => ({ save })) };
    (
      ptsRepository.manager as unknown as { transaction: jest.Mock }
    ).transaction.mockImplementationOnce(
      (callback: (manager: unknown) => Promise<unknown>) => callback(manager),
    );
    return { save, manager };
  };

  it('registra a pré-liberação no audit log com ação PRE_APPROVAL', async () => {
    const pt = {
      id: 'pt-1',
      numero: 'PT-001',
      titulo: 'Trabalho em altura',
      status: 'Pendente',
      company_id: 'company-1',
    } as unknown as Pt;

    ptsRepository.findOne.mockResolvedValue(pt);

    await service.logPreApprovalReview('pt-1', 'user-1', {
      stage: 'preview',
    });

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: AuditAction.PRE_APPROVAL,
        entity: 'PT',
        entityId: 'pt-1',
        companyId: 'company-1',
      }),
    );
  });

  it('retorna histórico de pré-liberação mapeado a partir do audit log', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
    } as unknown as Pt;

    const createdAt = new Date('2026-03-14T12:00:00.000Z');

    ptsRepository.findOne.mockResolvedValue(pt);
    auditLogsFindMock.mockResolvedValue([
      {
        id: 'audit-1',
        action: AuditAction.PRE_APPROVAL,
        userId: 'user-1',
        created_at: createdAt,
        timestamp: createdAt,
        after: {
          review: {
            stage: 'approval_requested',
            readyForRelease: true,
            blockers: [],
            unansweredChecklistItems: 0,
            adverseChecklistItems: 0,
            pendingSignatures: 0,
            hasRapidRiskBlocker: false,
            warnings: [],
            checklist: {
              reviewedReadiness: true,
              reviewedWorkers: true,
              confirmedRelease: true,
            },
          },
        },
      },
    ]);

    const result = await service.getPreApprovalHistory('pt-1');
    const findCalls = auditLogsFindMock.mock.calls as unknown as Array<
      [
        {
          where?: {
            entity?: string;
            entityId?: string;
            action?: AuditAction;
            companyId?: string;
          };
        },
      ]
    >;
    const findArgs = findCalls[0]?.[0];

    expect(auditLogsFindMock).toHaveBeenCalledTimes(1);
    expect(findArgs?.where).toEqual(
      expect.objectContaining({
        entity: 'PT',
        entityId: 'pt-1',
        action: AuditAction.PRE_APPROVAL,
        companyId: 'company-1',
      }),
    );
    expect(result).toEqual([
      expect.objectContaining({
        id: 'audit-1',
        userId: 'user-1',
        stage: 'approval_requested',
        readyForRelease: true,
        checklist: {
          reviewedReadiness: true,
          reviewedWorkers: true,
          confirmedRelease: true,
        },
      }),
    ]);
  });

  it('logPreApprovalReview calcula contadores e bloqueios no servidor a partir do estado persistido da PT', async () => {
    const validChecklists = buildValidPtChecklists();
    validChecklists.analise_risco_rapida_checklist = (
      validChecklists.analise_risco_rapida_checklist ?? []
    ).map((item, idx) => (idx === 0 ? { ...item, resposta: 'Não' } : item));
    validChecklists.trabalho_altura_checklist = (
      validChecklists.trabalho_altura_checklist ?? []
    ).filter((item) => item.id !== 'ancoragem');

    const pt = {
      id: 'pt-spoof',
      numero: 'PT-SPOOF-1',
      titulo: 'PT Altura',
      status: PtStatus.PENDENTE,
      company_id: 'company-1',
      site_id: 'site-1',
      responsavel_id: 'resp-1',
      executantes: [],
      trabalho_altura: true,
      analise_risco_rapida_observacoes:
        'Texto longo nas observações não desbloqueia resposta Não.',
      ...validChecklists,
    } as unknown as Pt;

    ptsRepository.findOne.mockResolvedValue(pt);

    const response = await service.logPreApprovalReview('pt-spoof', 'user-1', {
      stage: 'preview',
      checklist: {
        reviewedReadiness: true,
        reviewedWorkers: false,
        confirmedRelease: false,
      },
    });

    expect(response.review.readyForRelease).toBe(false);
    expect(response.review.unansweredChecklistItems).toBe(1);
    expect(response.review.adverseChecklistItems).toBe(1);
    expect(response.review.hasRapidRiskBlocker).toBe(true);
    expect(response.review.blockers).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Os pontos de ancoragem são adequados'),
      ]),
    );

    const auditLogMock = auditService.log as jest.Mock;
    const rawAuditCalls = auditLogMock.mock.calls as Array<
      [{ changes?: { after?: { review?: Record<string, unknown> } } }]
    >;
    const auditCall = rawAuditCalls[rawAuditCalls.length - 1]?.[0];
    expect(auditCall?.changes?.after?.review?.readyForRelease).toBe(false);
    expect(auditCall?.changes?.after?.review?.unansweredChecklistItems).toBe(1);
    expect(auditCall?.changes?.after?.review?.adverseChecklistItems).toBe(1);
    expect(auditCall?.changes?.after?.review?.hasRapidRiskBlocker).toBe(true);
  });

  it('anexa o PDF final da PT pela esteira central quando a PT ja esta aprovada', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'PT Trabalho em altura',
      numero: 'PT-001',
      status: PtStatus.APROVADA,
      data_hora_inicio: new Date('2026-03-14T08:00:00.000Z'),
      created_at: new Date('2026-03-14T07:00:00.000Z'),
    } as unknown as Pt;
    const update = jest.fn();
    const manager = {
      getRepository: jest.fn(() => ({ update })),
    } as unknown as EntityManager;
    ptsRepository.findOne.mockResolvedValue(pt);
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockImplementation(async (input: RegisterFinalDocumentInput) => {
      await input.persistEntityMetadata?.(manager, 'hash-pt');
      return { hash: 'hash-pt', registryEntry: { id: 'registry-pt' } };
    });

    const file = {
      originalname: 'pt-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-pt'),
    } as Express.Multer.File;

    await expect(service.attachPdf('pt-1', file, 'user-1')).resolves.toEqual({
      fileKey: 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
      folderPath: 'documents/company-1/pts/sites/site-1/pt-1',
      originalName: 'pt-final.pdf',
    });

    expect(
      documentGovernanceService.registerFinalDocument,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        module: 'pt',
        entityId: 'pt-1',
        // Deve ser o número cru da PT (paridade com o código impresso no QR do
        // PDF pelo frontend), não um código derivado do id/titulo. Sem isso,
        // o /validar retornaria "inválido" para uma PT legítima.
        documentCode: 'PT-001',
        fileBuffer: file.buffer,
        createdBy: 'user-1',
      }),
    );
    const registerCalls = (
      Reflect.get(
        documentGovernanceService,
        'registerFinalDocument',
      ) as jest.Mock
    ).mock.calls as Array<[RegisterFinalDocumentInput]>;
    expect(registerCalls[0]?.[0]?.transactionManager).toBeDefined();
    expect(update).toHaveBeenCalledWith(
      'pt-1',
      expect.objectContaining({
        pdf_file_key: 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
        pdf_folder_path: 'documents/company-1/pts/sites/site-1/pt-1',
        pdf_original_name: 'pt-final.pdf',
        final_pdf_hash_sha256: 'hash-pt',
      }),
    );
    const updateCalls = update.mock.calls as Array<
      [string, { pdf_generated_at?: unknown }]
    >;
    expect(updateCalls[0]?.[1]?.pdf_generated_at).toBeInstanceOf(Date);
  });

  it('adquire o lock da PT antes de enviar o PDF ao storage', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'PT Trabalho em altura',
      numero: 'PT-001',
      status: PtStatus.APROVADA,
      data_hora_inicio: new Date('2026-03-14T08:00:00.000Z'),
      created_at: new Date('2026-03-14T07:00:00.000Z'),
    } as unknown as Pt;
    ptsRepository.findOne.mockResolvedValue(pt);

    const update = jest.fn();
    const metadataManager = {
      getRepository: jest.fn(() => ({ update })),
    } as unknown as EntityManager;
    let lockAcquired = false;
    const transaction = Reflect.get(
      ptsRepository.manager,
      'transaction',
    ) as jest.Mock;
    transaction.mockImplementation(
      async (callback: (manager: EntityManager) => Promise<unknown>) => {
        lockAcquired = true;
        const lockedManager = {
          query: jest.fn((sql: string) =>
            sql.includes('pt_executantes')
              ? Promise.resolve([{ user_id: 'user-1' }])
              : Promise.resolve([pt]),
          ),
          getRepository: jest.fn((entity: unknown) =>
            entity === PtAccess
              ? { find: jest.fn().mockResolvedValue([]) }
              : {
                  create: jest.fn((input: Pt) => ({ ...input })),
                  save: jest.fn((input: Pt) => Promise.resolve(input)),
                },
          ),
        } as unknown as EntityManager;
        return callback(lockedManager);
      },
    );

    const upload = Reflect.get(
      documentStorageService,
      'uploadFileWithCapability',
    ) as jest.Mock;
    upload.mockImplementation((reference: { key: string }) => {
      expect(lockAcquired).toBe(true);
      return markAuthorizedStorageReference(reference as never);
    });
    const register = Reflect.get(
      documentGovernanceService,
      'registerFinalDocument',
    ) as jest.Mock;
    register.mockImplementation(async (input: RegisterFinalDocumentInput) => {
      await input.persistEntityMetadata?.(metadataManager, 'hash-pt');
      return { hash: 'hash-pt', registryEntry: { id: 'registry-pt' } };
    });

    const file = {
      originalname: 'pt-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-pt'),
    } as Express.Multer.File;

    await expect(service.attachPdf('pt-1', file, 'user-1')).resolves.toEqual(
      expect.objectContaining({ originalName: 'pt-final.pdf' }),
    );
    expect(lockAcquired).toBe(true);
  });

  it('degrada para os metadados mínimos quando a base ainda não possui hash/timestamp final da PT', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'PT Trabalho em altura',
      numero: 'PT-001',
      status: PtStatus.APROVADA,
      data_hora_inicio: new Date('2026-03-14T08:00:00.000Z'),
      created_at: new Date('2026-03-14T07:00:00.000Z'),
    } as unknown as Pt;
    const update = jest
      .fn()
      .mockRejectedValueOnce(
        new QueryFailedError(
          'UPDATE "pts"',
          [],
          Object.assign(
            new Error('column "final_pdf_hash_sha256" does not exist'),
            {
              code: '42703',
              column: 'final_pdf_hash_sha256',
            },
          ),
        ),
      )
      .mockResolvedValueOnce({ affected: 1 });
    const manager = {
      getRepository: jest.fn(() => ({ update })),
    } as unknown as EntityManager;
    ptsRepository.findOne.mockResolvedValue(pt);
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockImplementation(async (input: RegisterFinalDocumentInput) => {
      await input.persistEntityMetadata?.(manager, 'hash-pt');
      return { hash: 'hash-pt', registryEntry: { id: 'registry-pt' } };
    });

    const file = {
      originalname: 'pt-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-pt'),
    } as Express.Multer.File;

    await expect(service.attachPdf('pt-1', file, 'user-1')).resolves.toEqual({
      fileKey: 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
      folderPath: 'documents/company-1/pts/sites/site-1/pt-1',
      originalName: 'pt-final.pdf',
    });

    const updateCalls = update.mock.calls as Array<
      [string, Record<string, unknown>]
    >;
    expect(update).toHaveBeenCalledTimes(2);
    expect(updateCalls[0]?.[1]).toEqual(
      expect.objectContaining({
        pdf_file_key: 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
        pdf_folder_path: 'documents/company-1/pts/sites/site-1/pt-1',
        pdf_original_name: 'pt-final.pdf',
        final_pdf_hash_sha256: 'hash-pt',
      }),
    );
    expect(updateCalls[1]?.[1]).toEqual({
      pdf_file_key: 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
      pdf_folder_path: 'documents/company-1/pts/sites/site-1/pt-1',
      pdf_original_name: 'pt-final.pdf',
    });
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it('remove o arquivo do storage quando a governanca falha depois do upload da PT', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'PT Trabalho em altura',
      numero: 'PT-001',
      status: PtStatus.APROVADA,
      data_hora_inicio: new Date('2026-03-14T08:00:00.000Z'),
      created_at: new Date('2026-03-14T07:00:00.000Z'),
    } as unknown as Pt;
    ptsRepository.findOne.mockResolvedValue(pt);
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockRejectedValue(new Error('governance failed'));

    const file = {
      originalname: 'pt-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-pt'),
    } as Express.Multer.File;

    await expect(service.attachPdf('pt-1', file, 'user-1')).rejects.toThrow(
      'governance failed',
    );

    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
      }),
    );
  });

  it('falha imediatamente quando o storage governado da PT está indisponível', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'PT Trabalho em altura',
      numero: 'PT-001',
      status: PtStatus.APROVADA,
      data_hora_inicio: new Date('2026-03-14T08:00:00.000Z'),
      created_at: new Date('2026-03-14T07:00:00.000Z'),
    } as unknown as Pt;
    ptsRepository.findOne.mockResolvedValue(pt);
    (
      documentStorageService.uploadFileWithCapability as jest.Mock
    ).mockRejectedValue(new Error('S3 is not enabled'));
    (
      documentGovernanceService.registerFinalDocument as jest.Mock
    ).mockRejectedValue(new Error('governance failed'));

    const file = {
      originalname: 'pt-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-pt'),
    } as Express.Multer.File;

    await expect(service.attachPdf('pt-1', file, 'user-1')).rejects.toThrow(
      'S3 is not enabled',
    );

    expect(
      documentGovernanceService.registerFinalDocument,
    ).not.toHaveBeenCalled();
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it('bloqueia o anexo final quando a PT ainda nao esta aprovada', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
    } as unknown as Pt);

    const file = {
      originalname: 'pt-final.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-pt'),
    } as Express.Multer.File;

    await expect(service.attachPdf('pt-1', file, 'user-1')).rejects.toThrow(
      BadRequestException,
    );

    expect(documentStorageService.uploadFile).not.toHaveBeenCalled();
    expect(
      documentGovernanceService.registerFinalDocument,
    ).not.toHaveBeenCalled();
  });

  it('bloqueia edicao quando a PT ja possui PDF final', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.APROVADA,
      pdf_file_key: 'documents/company-1/pts/pt-1/pt-final.pdf',
    } as unknown as Pt);

    await expect(
      service.update('pt-1', { titulo: 'Novo titulo' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('bloqueia rejeicao quando a PT ja possui PDF final', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.APROVADA,
      pdf_file_key: 'documents/company-1/pts/pt-1/pt-final.pdf',
    } as unknown as Pt);

    await expect(
      service.reject('pt-1', 'user-1', 'Rejeitada depois do PDF'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('registra cancelamento da PT na trilha imutável', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
    } as unknown as Pt);

    await expect(
      service.reject('pt-1', 'user-1', 'Condição insegura'),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'pt-1',
        status: PtStatus.CANCELADA,
      }),
    );

    const appendCalls = (forensicTrailService.append as jest.Mock).mock
      .calls as Array<[AppendForensicTrailEventInput, { manager?: unknown }]>;
    const firstAppendCall = appendCalls[0];
    if (!firstAppendCall) {
      throw new Error('Expected forensic append call');
    }
    const [appendInput, appendOptions] = firstAppendCall;
    const appendMetadata = appendInput.metadata as Record<string, unknown>;
    expect(appendInput.eventType).toBe(FORENSIC_EVENT_TYPES.DOCUMENT_CANCELED);
    expect(appendInput.module).toBe('pt');
    expect(appendInput.entityId).toBe('pt-1');
    expect(appendInput.companyId).toBe('company-1');
    expect(appendInput.userId).toBe('user-1');
    expect(appendMetadata.previousStatus).toBe(PtStatus.PENDENTE);
    expect(appendMetadata.currentStatus).toBe(PtStatus.CANCELADA);
    expect(appendMetadata.reason).toBe('Condição insegura');
    expect(appendOptions.manager).toBeDefined();
    const rejectAuditOptions = (
      (auditService.log as jest.Mock).mock.calls as Array<
        [unknown, { manager?: unknown }?]
      >
    ).at(-1)?.[1];
    expect(rejectAuditOptions?.manager).toBe(appendOptions.manager);
  });

  it('remove a PT via esteira central e aplica a policy de lifecycle', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
    } as unknown as Pt;
    const softDelete = jest.fn();
    const manager = {
      getRepository: jest.fn(() => ({ softDelete })),
    } as unknown as EntityManager;
    ptsRepository.findOne.mockResolvedValue(pt);
    (
      documentGovernanceService.removeFinalDocumentReference as jest.Mock
    ).mockImplementation(async (input: RemoveFinalDocumentReferenceInput) => {
      await input.removeEntityState?.(manager);
    });

    await expect(service.remove('pt-1')).resolves.toBeUndefined();

    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        module: 'pt',
        entityId: 'pt-1',
        trailEventType: FORENSIC_EVENT_TYPES.FINAL_DOCUMENT_REMOVED,
        trailMetadata: {
          removalMode: 'soft_delete',
        },
      }),
    );
    expect(softDelete).toHaveBeenCalledWith('pt-1');
    expect(
      (ptsRepository.manager as unknown as { transaction: jest.Mock })
        .transaction,
    ).toHaveBeenCalled();
  });

  it('bloqueia remocao de PT que ja tem PDF final emitido', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
      pdf_file_key: 'documents/pt-1.pdf',
    } as unknown as Pt;
    ptsRepository.findOne.mockResolvedValue(pt);

    await expect(service.remove('pt-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).not.toHaveBeenCalled();
  });

  it('bloqueia create generico com status de aprovacao sensivel', async () => {
    getRepositoryMock.mockImplementation((entity: unknown) => {
      if (entity === User) {
        return {
          exist: jest.fn().mockResolvedValue(true),
          count: jest.fn().mockResolvedValue(1),
        };
      }
      return defaultScopedRepository;
    });

    await expect(
      service.create({
        numero: 'PT-001',
        titulo: 'PT sensivel',
        data_hora_inicio: '2026-03-14T08:00:00.000Z',
        data_hora_fim: '2026-03-14T18:00:00.000Z',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        status: PtStatus.APROVADA,
      }),
    ).rejects.toThrow(BadRequestException);

    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('bloqueia create quando o site nao pertence a empresa atual', async () => {
    getRepositoryMock.mockImplementation((entity: unknown) => {
      if (entity === Site) {
        return {
          findOne: jest.fn().mockResolvedValue(null),
        };
      }
      return defaultScopedRepository;
    });

    await expect(
      service.create({
        numero: 'PT-001',
        titulo: 'PT com site invalido',
        data_hora_inicio: '2026-03-14T08:00:00.000Z',
        data_hora_fim: '2026-03-14T18:00:00.000Z',
        site_id: 'site-fora-tenant',
        responsavel_id: 'user-1',
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('preserva a obra permitida selecionada quando o tenant possui acesso a varias obras', async () => {
    tenantService.getContext = jest.fn().mockReturnValue({
      companyId: 'company-1',
      siteId: 'site-a',
      siteIds: ['site-a', 'site-b'],
      siteScope: 'single',
      isSuperAdmin: false,
    });
    getRepositoryMock.mockImplementation((entity: unknown) => {
      if (entity === User) {
        return {
          exist: jest.fn().mockResolvedValue(true),
          count: jest.fn().mockResolvedValue(1),
        };
      }
      return defaultScopedRepository;
    });
    const { save } = useCreateTransaction();

    await service.create({
      numero: 'PT-MULTI-SITE',
      titulo: 'PT na segunda obra permitida',
      data_hora_inicio: '2026-03-14T08:00:00.000Z',
      data_hora_fim: '2026-03-14T18:00:00.000Z',
      site_id: 'site-b',
      responsavel_id: 'user-1',
    });

    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        company_id: 'company-1',
        site_id: 'site-b',
      }),
    );
  });

  describe('create: auditoria na mesma transação', () => {
    const createDto = {
      numero: 'PT-AUDIT',
      titulo: 'PT com auditoria atômica',
      data_hora_inicio: '2026-03-14T08:00:00.000Z',
      data_hora_fim: '2026-03-14T18:00:00.000Z',
      site_id: 'site-1',
      responsavel_id: 'user-1',
    };

    beforeEach(() => {
      jest
        .spyOn(
          service as unknown as {
            validateRelatedEntityScope: () => Promise<void>;
          },
          'validateRelatedEntityScope',
        )
        .mockResolvedValue(undefined);
    });

    it('grava a PT e a auditoria com o mesmo manager da transação', async () => {
      const { manager } = useCreateTransaction();

      await service.create(createDto);

      const [auditInput, auditOptions] = (auditService.log as jest.Mock).mock
        .calls[0] as [
        { entity: string; action: string },
        { manager?: unknown },
      ];
      expect(auditInput).toMatchObject({ entity: 'PT', action: 'CREATE' });
      expect(auditOptions.manager).toBe(manager);
    });

    it('propaga a falha da auditoria para desfazer a PT e não responde sucesso', async () => {
      useCreateTransaction();
      (auditService.log as jest.Mock).mockRejectedValueOnce(
        new Error('audit insert failed'),
      );

      await expect(service.create(createDto)).rejects.toThrow(
        'audit insert failed',
      );
    });
  });

  it('bloqueia APR de outra obra ao criar a PT', async () => {
    getRepositoryMock.mockImplementation((entity: unknown) => {
      if (entity === Apr) {
        return {
          exist: jest
            .fn()
            .mockImplementation((options: { where?: { site_id?: string } }) =>
              Promise.resolve(options.where?.site_id === undefined),
            ),
        };
      }
      if (entity === User) {
        return {
          exist: jest.fn().mockResolvedValue(true),
          count: jest.fn().mockResolvedValue(1),
        };
      }
      return defaultScopedRepository;
    });

    await expect(
      service.create({
        numero: 'PT-APR-SITE',
        titulo: 'PT com APR de outra obra',
        data_hora_inicio: '2026-03-14T08:00:00.000Z',
        data_hora_fim: '2026-03-14T18:00:00.000Z',
        site_id: 'site-1',
        apr_id: 'apr-site-2',
        responsavel_id: 'user-1',
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('bloqueia update generico quando tenta alterar o status da PT', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      probability: 2,
      severity: 2,
      exposure: 2,
      residual_risk: 'LOW',
      control_evidence: false,
    } as unknown as Pt);

    await expect(
      service.update('pt-1', {
        titulo: 'Tentativa de aprovar no update',
        status: PtStatus.APROVADA,
      }),
    ).rejects.toThrow(BadRequestException);

    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('bloqueia update quando a PT ja saiu do estado pendente', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.APROVADA,
      pdf_file_key: null,
      probability: 2,
      severity: 2,
      exposure: 2,
      residual_risk: 'LOW',
      control_evidence: false,
      titulo: 'PT original',
    } as unknown as Pt);

    await expect(
      service.update('pt-1', { titulo: 'PT atualizada' }),
    ).rejects.toThrow(
      'Somente PTs pendentes podem ser editadas pelo formulário.',
    );

    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('bloqueia update genérico após a primeira assinatura ativa', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      probability: 2,
      severity: 2,
      exposure: 2,
      residual_risk: 'LOW',
      control_evidence: false,
      executantes: [],
    } as unknown as Pt);
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      {
        id: 'signature-1',
        document_id: 'pt-1',
        document_type: 'PT',
        company_id: 'company-1',
      },
    ]);

    await expect(
      service.update('pt-1', { titulo: 'PT atualizada' }),
    ).rejects.toThrow('PT assinada não pode ter conteúdo alterado');

    const transactionMock = (
      ptsRepository.manager as unknown as { transaction: jest.Mock }
    ).transaction;
    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('valida entidades relacionadas usando o manager da transação protegida', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      site_id: 'site-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      probability: 2,
      severity: 2,
      exposure: 2,
      residual_risk: 'LOW',
      control_evidence: false,
      executantes: [],
    } as unknown as Pt);

    const validateScope = jest.spyOn(
      service as unknown as {
        validateRelatedEntityScope: (...args: unknown[]) => Promise<void>;
      },
      'validateRelatedEntityScope',
    );

    await service.update('pt-1', {
      titulo: 'PT atualizada no lock',
      site_id: 'site-1',
    });

    expect(validateScope).toHaveBeenCalledWith(
      expect.objectContaining({ siteId: 'site-1' }),
      expect.anything(),
    );
  });

  it('bloqueia substituição de assinaturas já registradas', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      executantes: [{ id: 'user-1' }],
    } as unknown as Pt);
    (signaturesService.createWithManager as jest.Mock).mockResolvedValue({
      id: 'signature-1',
      signature_data_key: null,
    });
    signaturesRepository.find.mockResolvedValue([
      {
        id: 'signature-old',
        signature_data_key: 'documents/company-1/signatures/old.dat',
      },
    ]);

    await expect(
      service.replaceSignatures(
        'pt-1',
        {
          signatures: [
            {
              user_id: 'user-1',
              signature_data: 'data:image/png;base64,signature',
              type: 'drawn',
            },
          ],
        },
        'user-1',
      ),
    ).rejects.toThrow('PT assinada não pode ter assinaturas substituídas');

    expect(signaturesService.createWithManager).not.toHaveBeenCalled();
    expect(signaturesService.replaceDocumentSignatures).not.toHaveBeenCalled();
    expect(signaturesRepository.softDelete).not.toHaveBeenCalled();
    expect(signaturesRepository.delete).not.toHaveBeenCalled();
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it('bloqueia foto de evidência depois da assinatura ativa', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      site_id: 'site-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      fotos_evidencia: [],
    } as unknown as Pt);
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      { id: 'signature-1', document_id: 'pt-1', document_type: 'PT' },
    ]);

    await expect(
      service.attachEvidencePhoto(
        'pt-1',
        Buffer.from('synthetic-photo'),
        'photo.jpg',
        'image/jpeg',
        { fase: 'antes' },
      ),
    ).rejects.toThrow('PT assinada não pode ter evidências alteradas');

    expect(
      documentStorageService.uploadFileWithCapability,
    ).not.toHaveBeenCalled();
  });

  it('bloqueia remoção de foto de evidência depois da assinatura ativa', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      site_id: 'site-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      fotos_evidencia: [{ ref: 'legacy-ref', fase: 'antes' }],
    } as unknown as Pt);
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      { id: 'signature-1', document_id: 'pt-1', document_type: 'PT' },
    ]);

    await expect(service.removeEvidencePhoto('pt-1', 0)).rejects.toThrow(
      'PT assinada não pode ter evidências alteradas',
    );

    expect(ptsSaveMock).not.toHaveBeenCalled();
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it('bloqueia anexo de checklist depois da assinatura ativa', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      site_id: 'site-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      trabalho_altura_checklist: [{ id: 'item-1', pergunta: 'P1' }],
    } as unknown as Pt);
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      { id: 'signature-1', document_id: 'pt-1', document_type: 'PT' },
    ]);

    await expect(
      service.attachChecklistItemAttachment(
        'pt-1',
        'trabalho_altura_checklist',
        0,
        Buffer.from('synthetic-pdf'),
        'attachment.pdf',
        'application/pdf',
      ),
    ).rejects.toThrow('PT assinada não pode ter anexos alterados');

    expect(
      documentStorageService.uploadFileWithCapability,
    ).not.toHaveBeenCalled();
  });

  it('bloqueia exclusão da PT depois da assinatura ativa', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
    } as unknown as Pt);
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      { id: 'signature-1', document_id: 'pt-1', document_type: 'PT' },
    ]);

    await expect(service.remove('pt-1')).rejects.toThrow(
      'PT assinada não pode ser removida',
    );

    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).not.toHaveBeenCalled();
  });

  it('cria assinatura avulsa somente para executante e dentro do lock da PT', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
    } as unknown as Pt);
    signaturesRepository.findOne.mockResolvedValue(null);
    (signaturesService.createWithManager as jest.Mock).mockResolvedValue({
      id: 'signature-new',
      signature_data_key: null,
    });

    await expect(
      service.createSignature(
        'pt-1',
        {
          signature_data: 'data:image/png;base64,signature',
          type: 'drawn',
        },
        'user-1',
      ),
    ).resolves.toEqual({ entityId: 'pt-1', created: true });

    expect(signaturesRepository.findOne).toHaveBeenCalledWith({
      where: {
        document_id: 'pt-1',
        document_type: 'PT',
        company_id: 'company-1',
        user_id: 'user-1',
        deleted_at: IsNull(),
      },
    });
    expect(signaturesService.createWithManager).toHaveBeenCalledWith(
      expect.objectContaining({
        document_id: 'pt-1',
        document_type: 'PT',
        user_id: 'user-1',
        signer_user_id: 'user-1',
      }),
      'user-1',
      expect.any(Object) as unknown,
      'user-1',
    );
  });

  it('bloqueia assinatura avulsa de usuário que não é executante', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
    } as unknown as Pt);

    await expect(
      service.createSignature(
        'pt-1',
        { signature_data: 'signature', type: 'drawn' },
        'user-2',
      ),
    ).rejects.toThrow('Somente executantes vinculados à PT');

    expect(signaturesService.createWithManager).not.toHaveBeenCalled();
  });

  it('bloqueia substituição da assinatura PT e preserva a evidência existente', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      executantes: [{ id: 'user-1' }],
    } as unknown as Pt);
    signaturesRepository.find.mockResolvedValue([
      {
        id: 'signature-old',
        signature_data_key: 'documents/company-1/signatures/old.dat',
      },
    ]);
    (
      signaturesService.replaceDocumentSignatures as jest.Mock
    ).mockImplementation(async () => {
      await (documentStorageService.deleteFile as jest.Mock)('old-key');
      return [];
    });
    (signaturesService.createWithManager as jest.Mock).mockResolvedValue({
      id: 'signature-new',
      signature_data_key: null,
    });

    const transactionManager = (
      ptsRepository.manager as unknown as { transaction: jest.Mock }
    ).transaction;
    transactionManager.mockImplementationOnce(
      async (callback: (manager: unknown) => Promise<unknown>) => {
        const manager = {
          getRepository: jest.fn((entity: unknown) => {
            if (entity === Pt) {
              return {
                create: jest.fn((input: Pt) => input),
                findOne: jest.fn((options: unknown) =>
                  ptsRepository.findOne(options as never),
                ),
                save: jest.fn((input: Pt) => Promise.resolve(input)),
              };
            }
            if (entity === Signature) {
              return signaturesRepository;
            }
            return getRepositoryMock(entity);
          }),
          query: jest.fn(async (_sql: string, params?: unknown[]) => {
            if (_sql.includes('pt_executantes')) {
              return [{ user_id: 'user-1' }];
            }
            const id = typeof params?.[0] === 'string' ? params[0] : '';
            const companyId = typeof params?.[1] === 'string' ? params[1] : '';
            const pt = await ptsRepository.findOne({
              where: { id, company_id: companyId },
            });
            return pt ? [pt] : [];
          }),
        };
        await callback(manager);
        throw new Error('commit failed');
      },
    );

    await expect(
      service.replaceSignatures(
        'pt-1',
        {
          signatures: [
            {
              user_id: 'user-1',
              signature_data: 'signature',
              type: 'drawn',
            },
          ],
        },
        'user-1',
      ),
    ).rejects.toThrow('PT assinada não pode ter assinaturas substituídas');

    expect(signaturesRepository.softDelete).not.toHaveBeenCalled();
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it('bloqueia assinatura de usuário que não está vinculado como executante', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      executantes: [{ id: 'user-1' }],
    } as unknown as Pt);

    await expect(
      service.replaceSignatures(
        'pt-1',
        {
          signatures: [
            {
              user_id: 'user-2',
              signature_data: 'signature',
              type: 'drawn',
            },
          ],
        },
        'user-1',
      ),
    ).rejects.toThrow('Somente executantes vinculados à PT');

    expect(signaturesService.createWithManager).not.toHaveBeenCalled();
  });

  it('compensa evidência já criada quando uma assinatura posterior falha', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
    } as unknown as Pt;
    ptsRepository.findOne.mockResolvedValue(pt);
    signaturesRepository.find.mockResolvedValue([]);
    (signaturesService.createWithManager as jest.Mock)
      .mockResolvedValueOnce({
        id: 'signature-new-1',
        signature_data_key: 'documents/company-1/signatures/new-1.dat',
      })
      .mockRejectedValueOnce(new Error('second signature upload failed'));

    const transactionManager = (
      ptsRepository.manager as unknown as { transaction: jest.Mock }
    ).transaction;
    transactionManager.mockImplementationOnce(
      async (callback: (manager: unknown) => Promise<unknown>) => {
        const manager = {
          getRepository: jest.fn((entity: unknown) => {
            if (entity === Pt) {
              return { create: jest.fn((input: Pt) => input) };
            }
            if (entity === Signature) {
              return signaturesRepository;
            }
            return getRepositoryMock(entity);
          }),
          query: jest.fn((sql: string) => {
            if (sql.includes('pt_executantes')) {
              return [{ user_id: 'user-1' }, { user_id: 'user-2' }];
            }
            return [pt];
          }),
        };
        return callback(manager);
      },
    );

    await expect(
      service.replaceSignatures(
        'pt-1',
        {
          signatures: [
            {
              user_id: 'user-1',
              signature_data: 'signature-1',
              type: 'drawn',
            },
            {
              user_id: 'user-2',
              signature_data: 'signature-2',
              type: 'drawn',
            },
          ],
        },
        'user-1',
      ),
    ).rejects.toThrow('second signature upload failed');

    expect(documentStorageService.deleteFile).toHaveBeenCalledTimes(1);
    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'documents/company-1/signatures/new-1.dat',
      }),
    );
  });

  it('bloqueia update quando executantes nao pertencem a empresa atual', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      site_id: 'site-1',
      responsavel_id: 'user-1',
      apr_id: null,
      auditado_por_id: null,
      executantes: [{ id: 'user-1' }],
      probability: 2,
      severity: 2,
      exposure: 2,
      residual_risk: 'LOW',
      control_evidence: false,
    } as unknown as Pt);
    getRepositoryMock.mockImplementation((entity: unknown) => {
      if (entity === User) {
        return {
          exist: jest.fn().mockResolvedValue(true),
          count: jest.fn().mockResolvedValue(1),
        };
      }
      if (entity === Site || entity === Apr) {
        return {
          exist: jest.fn().mockResolvedValue(true),
          findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
        };
      }
      return defaultScopedRepository;
    });

    await expect(
      service.update('pt-1', {
        executantes: ['user-1', 'user-fora-tenant'],
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('bloqueia create quando usuarios nao pertencem a obra selecionada da PT', async () => {
    const userRepository = {
      exist: jest.fn().mockResolvedValue(true),
      count: jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(1),
    };
    getRepositoryMock.mockImplementation((entity: unknown) => {
      if (entity === User) {
        return userRepository;
      }
      if (entity === Site || entity === Apr) {
        return {
          exist: jest.fn().mockResolvedValue(true),
          findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
        };
      }
      return defaultScopedRepository;
    });

    await expect(
      service.create({
        numero: 'PT-001',
        titulo: 'PT com executante fora da obra',
        data_hora_inicio: '2026-03-14T08:00:00.000Z',
        data_hora_fim: '2026-03-14T18:00:00.000Z',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        executantes: ['user-1', 'user-outra-obra'],
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('permite usuario company-scoped ao criar PT em obra selecionada', async () => {
    const userRepository = {
      exist: jest.fn().mockResolvedValue(true),
      count: jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(2),
    };
    getRepositoryMock.mockImplementation((entity: unknown) => {
      if (entity === User) {
        return userRepository;
      }
      if (entity === Site || entity === Apr) {
        return {
          exist: jest.fn().mockResolvedValue(true),
          findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
        };
      }
      return defaultScopedRepository;
    });
    const { save } = useCreateTransaction();

    await expect(
      service.create({
        numero: 'PT-002',
        titulo: 'PT com executante company-scoped',
        data_hora_inicio: '2026-03-14T08:00:00.000Z',
        data_hora_fim: '2026-03-14T18:00:00.000Z',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        executantes: ['user-1', 'user-company-scoped'],
      }),
    ).resolves.toBeTruthy();

    expect(save).toHaveBeenCalled();
  });

  it('bloqueia vigia de outra obra ao criar PT', async () => {
    const userRepository = {
      exist: jest.fn().mockResolvedValue(true),
      count: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(1),
    };
    getRepositoryMock.mockImplementation((entity: unknown) => {
      if (entity === User) {
        return userRepository;
      }
      if (entity === Site || entity === Apr) {
        return {
          exist: jest.fn().mockResolvedValue(true),
          findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
        };
      }
      return defaultScopedRepository;
    });

    await expect(
      service.create({
        numero: 'PT-003',
        titulo: 'PT com vigia fora da obra',
        data_hora_inicio: '2026-03-14T08:00:00.000Z',
        data_hora_fim: '2026-03-14T18:00:00.000Z',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        executantes: ['user-1'],
        vigia_user_id: 'user-outra-obra',
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(ptsSaveMock).not.toHaveBeenCalled();
  });

  it('create: traduz número duplicado (23505) em ConflictException, não 500', async () => {
    // Foco no caminho de tradução do erro — o escopo de entidades relacionadas
    // já tem cobertura própria e não é o objeto deste teste.
    jest
      .spyOn(
        service as unknown as {
          validateRelatedEntityScope: () => Promise<void>;
        },
        'validateRelatedEntityScope',
      )
      .mockResolvedValue(undefined);
    useCreateTransaction(
      jest.fn().mockRejectedValue(
        new QueryFailedError('insert', [], {
          code: '23505',
          constraint: 'UQ_pts_company_numero',
        } as unknown as Error),
      ),
    );

    await expect(
      service.create({
        numero: 'PT-DUP',
        titulo: 'PT com número repetido',
        data_hora_inicio: '2026-03-14T08:00:00.000Z',
        data_hora_fim: '2026-03-14T18:00:00.000Z',
        site_id: 'site-1',
        responsavel_id: 'user-1',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('transição concorrente (lock NOWAIT 55P03) devolve 409, não erro cru', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-lock',
      numero: 'PT-LOCK',
      status: 'Pendente',
      company_id: 'company-1',
      site_id: 'site-1',
    } as unknown as Pt);

    // Todas as tentativas de transação falham com o código de lock indisponível.
    (
      ptsRepository as unknown as { manager: { transaction: jest.Mock } }
    ).manager.transaction = jest.fn().mockRejectedValue({ code: '55P03' });

    await expect(
      service.approve('pt-lock', 'user-1', 'ok'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('findPaginated: aplica filtro deleted_at IS NULL para excluir PTs removidas', async () => {
    const andWhereMock = jest.fn().mockReturnThis();
    const getManyAndCountMock = jest.fn().mockResolvedValue([[], 0]);
    const qbChain = {
      select: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: andWhereMock,
      getManyAndCount: getManyAndCountMock,
    };
    (
      ptsRepository as unknown as { createQueryBuilder: jest.Mock }
    ).createQueryBuilder = jest.fn().mockReturnValue(qbChain);

    await service.findPaginated({ page: 1, limit: 10 });

    const whereCall = qbChain.where.mock.calls[0] as [string];
    expect(whereCall[0]).toContain('deleted_at IS NULL');
  });

  it('exportExcel: aplica filtro deleted_at IS NULL para excluir PTs removidas', async () => {
    const qbChain = excelExportQuery([]);
    (
      ptsRepository as unknown as { createQueryBuilder: jest.Mock }
    ).createQueryBuilder = jest.fn().mockReturnValue(qbChain);

    await service.exportExcel();

    const whereCall = qbChain.where.mock.calls[0] as [string];
    expect(whereCall[0]).toContain('deleted_at IS NULL');
  });

  it('exportExcel: mostra o horário de Brasília, e não o do servidor', async () => {
    const qbChain = excelExportQuery([
      {
        numero: 'PT-1',
        titulo: 'Troca de telhas',
        status: 'Aprovada',
        data_hora_inicio: new Date('2027-01-10T11:00:00.000Z'),
        data_hora_fim: new Date('2027-01-10T20:00:00.000Z'),
        created_at: new Date('2027-01-10T01:30:00.000Z'),
      },
    ]);
    (
      ptsRepository as unknown as { createQueryBuilder: jest.Mock }
    ).createQueryBuilder = jest.fn().mockReturnValue(qbChain);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      (await service.exportExcel()) as unknown as ArrayBuffer,
    );
    const cells = (workbook.worksheets[0].getRow(2).values as unknown[]).map(
      String,
    );

    expect(cells).toEqual(
      expect.arrayContaining([
        '10/01/2027, 08:00:00',
        '10/01/2027, 17:00:00',
        '09/01/2027',
      ]),
    );
  });

  it('getPdfAccess: retorna disponibilidade explicita quando a PT nao possui PDF armazenado', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      pdf_file_key: null,
    } as unknown as Pt);

    await expect(service.getPdfAccess('pt-1')).resolves.toEqual({
      entityId: 'pt-1',
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'A PT ainda não possui PDF final emitido.',
      fileKey: null,
      folderPath: null,
      originalName: null,
      url: null,
    });
  });

  it('permite finalizar PT aprovada ou expirada pelo fluxo formal', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.EXPIRADA,
      pdf_file_key: null,
    } as unknown as Pt);

    await expect(
      service.finalize('pt-1', 'user-1', {
        condicao_area: 'Limpa e liberada',
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        id: 'pt-1',
        status: PtStatus.ENCERRADA,
        condicao_area_encerramento: 'Limpa e liberada',
        encerrado_por_id: 'user-1',
      }),
    );
  });

  it('getAnalyticsOverview: retorna contagem consolidada por status', async () => {
    (ptsRepository.count as jest.Mock)
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1);

    await expect(service.getAnalyticsOverview()).resolves.toEqual({
      totalPts: 10,
      aprovadas: 3,
      pendentes: 4,
      canceladas: 1,
      encerradas: 1,
      expiradas: 1,
    });

    const countMock = (ptsRepository as unknown as { count: jest.Mock }).count;
    expect(countMock).toHaveBeenCalledTimes(6);
    type CountCall = [{ where?: unknown }];
    const countCalls = countMock.mock.calls as unknown as CountCall[];
    for (const [options] of countCalls) {
      const where = options.where as Record<string, unknown> | undefined;
      expect(where).toBeDefined();
      expect(where?.deleted_at).toBeDefined();
    }
  });

  it('aguarda a atualização de PTs expiradas antes de calcular métricas', async () => {
    let releaseRefresh!: () => void;
    const refresh = new Promise<{ affected: number }>((resolve) => {
      releaseRefresh = () => resolve({ affected: 1 });
    });
    const countMock = (ptsRepository as unknown as { count: jest.Mock }).count;
    countMock.mockResolvedValue(0);
    ptsRepository.update.mockReturnValue(refresh as never);

    const overviewPromise = service.getAnalyticsOverview();
    await Promise.resolve();

    expect(countMock).not.toHaveBeenCalled();

    releaseRefresh();
    await expect(overviewPromise).resolves.toEqual({
      totalPts: 0,
      aprovadas: 0,
      pendentes: 0,
      canceladas: 0,
      encerradas: 0,
      expiradas: 0,
    });
    expect(countMock).toHaveBeenCalledTimes(6);
  });

  it('aplica escopo de obra ao count para tenants multi-site', async () => {
    tenantService.getContext = jest.fn().mockReturnValue({
      companyId: 'company-1',
      siteId: 'site-a',
      siteIds: ['site-a'],
      siteScope: 'single',
      isSuperAdmin: false,
    });

    type CountOptions = { where?: Array<Record<string, unknown>> };
    const countMock = Reflect.get(ptsRepository, 'count') as jest.Mock;
    let receivedOptions: CountOptions | undefined;
    countMock.mockImplementation((options: CountOptions) => {
      receivedOptions = options;
      return Promise.resolve(0);
    });

    await service.count({ where: { status: PtStatus.PENDENTE } });

    const where = receivedOptions?.where?.[0];
    expect(receivedOptions?.where).toHaveLength(1);
    expect(where?.company_id).toBe('company-1');
    expect(where?.site_id).toBeDefined();
    expect(where?.deleted_at).toBeDefined();
    expect(where?.status).toBe(PtStatus.PENDENTE);
  });

  it('pagina a allow-list de PTs ao filtrar arquivos armazenados', async () => {
    tenantService.getContext = jest.fn().mockReturnValue({
      companyId: 'company-1',
      siteId: 'site-1',
      siteIds: ['site-1'],
      siteScope: 'single',
      isSuperAdmin: false,
    });
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      id: `pt-${index}`,
    })) as Pt[];
    const findMock = Reflect.get(ptsRepository, 'find') as jest.Mock;
    findMock
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce([{ id: 'pt-1000' }] as Pt[]);
    (
      documentGovernanceService.listFinalDocuments as jest.Mock
    ).mockResolvedValue([{ entityId: 'pt-0' }, { entityId: 'pt-1000' }]);

    await expect(
      service.listStoredFiles({ companyId: 'company-1', year: 2026 }),
    ).resolves.toEqual([{ entityId: 'pt-0' }, { entityId: 'pt-1000' }]);
    expect(findMock).toHaveBeenCalledTimes(2);
  });

  it('serializa a atualização das regras de aprovação sob lock da empresa', async () => {
    const company = {
      id: 'company-1',
      pt_approval_rules: {
        blockCriticalRiskWithoutEvidence: true,
        blockWorkerWithoutValidMedicalExam: false,
        blockWorkerWithExpiredBlockingTraining: false,
        requireAtLeastOneExecutante: false,
      },
    } as Company;
    const lockedCompany = { ...company };
    companiesRepository.findOne.mockResolvedValue(company);
    (companiesRepository as unknown as { save: jest.Mock }).save = jest
      .fn()
      .mockResolvedValue(company);
    const companyFindOne = jest.fn().mockResolvedValue(lockedCompany);
    const companySave = jest
      .fn()
      .mockImplementation((input: Company) => Promise.resolve(input));
    const transaction = Reflect.get(
      ptsRepository.manager,
      'transaction',
    ) as jest.Mock;
    transaction.mockImplementation(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback({
          getRepository: jest.fn((entity: unknown) =>
            entity === Company
              ? { findOne: companyFindOne, save: companySave }
              : defaultScopedRepository,
          ),
        } as unknown as EntityManager),
    );

    await expect(
      service.updateApprovalRules({ requireAtLeastOneExecutante: true }),
    ).resolves.toEqual(
      expect.objectContaining({ requireAtLeastOneExecutante: true }),
    );

    expect(companyFindOne).toHaveBeenCalledWith({
      where: { id: 'company-1' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(companySave).toHaveBeenCalledTimes(1);
    const companySaveCalls = companySave.mock.calls as Array<[Company]>;
    expect(companySaveCalls[0]?.[0]).toMatchObject({
      pt_approval_rules: { requireAtLeastOneExecutante: true },
    });
  });

  it('bloqueia aprovacao quando transicao de status e invalida (Cancelada -> Aprovada)', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.CANCELADA,
      pdf_file_key: null,
      executantes: [],
    } as unknown as Pt);

    await expect(service.approve('pt-1', 'approver-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('carrega executantes dentro do lock antes de aplicar regras de aprovação', async () => {
    const pt = {
      id: 'pt-approval-executantes',
      company_id: 'company-1',
      site_id: 'site-1',
      status: PtStatus.PENDENTE,
      data_hora_fim: new Date(Date.now() + 60_000),
      pdf_file_key: null,
      residual_risk: 'LOW',
      control_evidence: true,
      responsavel_id: 'user-1',
      executantes: [{ id: 'user-1' }],
      fotos_evidencia: [],
      medicoes_atmosfericas: [],
      ...buildValidPtChecklists(),
    } as unknown as Pt;
    ptsRepository.findOne.mockResolvedValue(pt);
    (companiesRepository.findOne as jest.Mock).mockResolvedValue({
      id: 'company-1',
      pt_approval_rules: {
        blockCriticalRiskWithoutEvidence: false,
        blockWorkerWithExpiredBlockingTraining: false,
        requireAtLeastOneExecutante: true,
        blockConfinedSpaceWithoutAtmosphericReadings: false,
        blockConfinedSpaceWithoutWatch: false,
        blockConfinedSpaceWithoutRescuePlan: false,
        blockWithoutBeforeEvidence: false,
      },
    });
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      { user_id: 'user-1' },
    ]);
    const rawPt = { ...pt, executantes: undefined } as unknown as Pt;
    const manager = {
      getRepository: jest.fn((entity: unknown) => {
        if (entity === Pt) {
          return {
            create: jest.fn((input: Pt) => input),
            save: jest.fn((input: Pt) => Promise.resolve(input)),
          };
        }
        if (entity === Signature) {
          return signaturesRepository;
        }
        return getRepositoryMock(entity);
      }),
      query: jest.fn((sql: string) => {
        if (sql.includes('pt_executantes')) {
          return [{ user_id: 'user-1' }];
        }
        return [rawPt];
      }),
    };
    (
      ptsRepository.manager as unknown as { transaction: jest.Mock }
    ).transaction.mockImplementationOnce(
      async (callback: (transactionManager: unknown) => Promise<Pt>) =>
        callback(manager),
    );

    await expect(
      service.approve('pt-approval-executantes', 'approver-1'),
    ).resolves.toMatchObject({ status: PtStatus.APROVADA });
  });

  it('lê regras de aprovação pelo manager transacional sob lock da empresa', async () => {
    const pt = {
      id: 'pt-approval-rules-lock',
      company_id: 'company-1',
      site_id: 'site-1',
      status: PtStatus.PENDENTE,
      data_hora_fim: new Date(Date.now() + 60_000),
      pdf_file_key: null,
      residual_risk: 'CRITICAL',
      control_evidence: false,
      responsavel_id: 'user-1',
      executantes: [],
      fotos_evidencia: [],
      ...buildValidPtChecklists(),
    } as unknown as Pt;
    ptsRepository.findOne.mockResolvedValue(pt);
    (companiesRepository.findOne as jest.Mock).mockResolvedValue({
      id: 'company-1',
      pt_approval_rules: {
        blockCriticalRiskWithoutEvidence: false,
        blockWorkerWithExpiredBlockingTraining: false,
        requireAtLeastOneExecutante: false,
      },
    });
    const lockedCompanyFindOne = jest.fn().mockResolvedValue({
      id: 'company-1',
      pt_approval_rules: {
        blockCriticalRiskWithoutEvidence: true,
        blockWorkerWithExpiredBlockingTraining: false,
        requireAtLeastOneExecutante: false,
      },
    });
    const manager = {
      query: jest.fn((sql: string) =>
        Promise.resolve(sql.includes('pt_executantes') ? [] : [pt]),
      ),
      getRepository: jest.fn((entity: unknown) => {
        if (entity === Pt) {
          return {
            create: jest.fn((input: Pt) => input),
            save: jest.fn((input: Pt) => Promise.resolve(input)),
          };
        }
        if (entity === Company) {
          return { findOne: lockedCompanyFindOne };
        }
        return getRepositoryMock(entity);
      }),
    };
    (
      ptsRepository as unknown as {
        manager: { transaction: jest.Mock };
      }
    ).manager.transaction.mockImplementationOnce(
      async (callback: (transactionManager: unknown) => Promise<unknown>) =>
        callback(manager),
    );

    await expect(
      service.approve('pt-approval-rules-lock', 'approver-1'),
    ).rejects.toThrow(BadRequestException);
    expect(lockedCompanyFindOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'company-1' },
        lock: { mode: 'pessimistic_read' },
      }),
    );
  });

  it('registra o snapshot anterior da aprovação a partir da PT protegida pelo lock', async () => {
    const stalePt = {
      id: 'pt-audit-snapshot',
      company_id: 'company-1',
      site_id: 'site-1',
      titulo: 'Título antigo',
      status: PtStatus.PENDENTE,
      data_hora_fim: new Date(Date.now() + 60_000),
      pdf_file_key: null,
      residual_risk: 'LOW',
      control_evidence: true,
      responsavel_id: 'user-1',
      executantes: [],
      fotos_evidencia: [],
      ...buildValidPtChecklists(),
    } as unknown as Pt;
    const lockedPt = {
      ...stalePt,
      titulo: 'Título atual',
      reprovado_motivo: 'Motivo gravado depois da leitura',
    };
    ptsRepository.findOne.mockResolvedValue(stalePt);
    (companiesRepository.findOne as jest.Mock).mockResolvedValue({
      id: 'company-1',
      pt_approval_rules: {
        blockCriticalRiskWithoutEvidence: false,
        blockWorkerWithExpiredBlockingTraining: false,
        requireAtLeastOneExecutante: false,
      },
    });
    const manager = {
      query: jest.fn((sql: string) =>
        Promise.resolve(sql.includes('pt_executantes') ? [] : [lockedPt]),
      ),
      getRepository: jest.fn((entity: unknown) => {
        if (entity === Pt) {
          return {
            create: jest.fn((input: Pt) => input),
            save: jest.fn((input: Pt) => Promise.resolve(input)),
          };
        }
        if (entity === Company) {
          return companiesRepository;
        }
        return getRepositoryMock(entity);
      }),
    };
    (
      ptsRepository as unknown as {
        manager: { transaction: jest.Mock };
      }
    ).manager.transaction.mockImplementationOnce(
      async (callback: (transactionManager: unknown) => Promise<unknown>) =>
        callback(manager),
    );

    await expect(
      service.approve('pt-audit-snapshot', 'approver-1'),
    ).resolves.toMatchObject({
      id: 'pt-audit-snapshot',
      titulo: 'Título atual',
      status: PtStatus.APROVADA,
    });
    const auditLogMock = auditService.log as jest.Mock;
    const auditCalls = auditLogMock.mock.calls as Array<
      [{ changes?: { before?: { reprovado_motivo?: string } } }]
    >;
    const lastAudit = auditCalls[auditCalls.length - 1]?.[0];
    expect(lastAudit?.changes?.before?.reprovado_motivo).toBe(
      'Motivo gravado depois da leitura',
    );
    const approveAuditOptions = (
      auditLogMock.mock.calls as Array<[unknown, { manager?: unknown }?]>
    ).at(-1)?.[1];
    expect(approveAuditOptions?.manager).toBe(manager);
  });

  it('bloqueia aprovacao quando o risco residual e CRITICAL sem evidencia de controle', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      residual_risk: 'CRITICAL',
      control_evidence: false,
      responsavel_id: 'resp-1',
      executantes: [],
      ...buildValidPtChecklists(),
    } as unknown as Pt);
    (companiesRepository.findOne as jest.Mock).mockResolvedValue({
      id: 'company-1',
      pt_approval_rules: {
        blockCriticalRiskWithoutEvidence: true,
        blockWorkerWithoutValidMedicalExam: false,
        blockWorkerWithExpiredBlockingTraining: false,
        requireAtLeastOneExecutante: false,
      },
    });
    (
      workerOperationalStatusService.getByUserIds as jest.Mock
    ).mockResolvedValue([]);

    await expect(service.approve('pt-1', 'approver-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('bloqueia aprovacao quando trabalhador possui treinamento bloqueante vencido', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      residual_risk: 'LOW',
      control_evidence: true,
      responsavel_id: 'resp-1',
      executantes: [],
      ...buildValidPtChecklists(),
    } as unknown as Pt);
    (companiesRepository.findOne as jest.Mock).mockResolvedValue({
      id: 'company-1',
      pt_approval_rules: {
        blockCriticalRiskWithoutEvidence: true,
        blockWorkerWithoutValidMedicalExam: false,
        blockWorkerWithExpiredBlockingTraining: true,
        requireAtLeastOneExecutante: false,
      },
    });
    (
      workerOperationalStatusService.getByUserIds as jest.Mock
    ).mockResolvedValue([
      {
        user: { nome: 'Responsável' },
        medicalExam: { status: 'VALIDO' },
        trainings: { expiredBlocking: [{ nome: 'NR-35 Trabalho em Altura' }] },
      },
    ]);

    let approvalError: unknown;

    try {
      await service.approve('pt-1', 'approver-1');
    } catch (error) {
      approvalError = error;
    }

    expect(approvalError).toBeInstanceOf(BadRequestException);

    if (!(approvalError instanceof BadRequestException)) {
      return;
    }

    const response = approvalError.getResponse() as {
      error?: string;
      message?: string;
      details?: { reasons?: unknown };
    };

    if (
      response.error !== 'PT_APPROVAL_BLOCKED' ||
      !Array.isArray(response.details?.reasons)
    ) {
      throw new Error('Expected PT approval block response payload');
    }

    expect(response.message).toBe(
      'A PT não pode ser aprovada. Corrija as pendências listadas.',
    );
    expect(response.details.reasons).toEqual([
      '1 trabalhador com treinamento obrigatório vencido',
    ]);
    expect(response.details.reasons.join(' ')).not.toContain('Responsável');
    expect(response.details.reasons.join(' ')).not.toContain(
      'NR-35 Trabalho em Altura',
    );
  });

  it('usa plural sem expor nomes ao bloquear por 2 trabalhadores com treinamento vencido e mantém detalhes em workerStatuses', async () => {
    const pt = {
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      residual_risk: 'LOW',
      control_evidence: true,
      responsavel_id: 'resp-1',
      executantes: [{ id: 'exec-1', nome: 'Maria Souza' }],
      ...buildValidPtChecklists(),
    } as unknown as Pt;
    ptsRepository.findOne.mockResolvedValue(pt);
    (companiesRepository.findOne as jest.Mock).mockResolvedValue({
      id: 'company-1',
      pt_approval_rules: {
        blockCriticalRiskWithoutEvidence: false,
        blockWorkerWithoutValidMedicalExam: false,
        blockWorkerWithExpiredBlockingTraining: true,
        requireAtLeastOneExecutante: false,
      },
    });
    (
      workerOperationalStatusService.getByUserIds as jest.Mock
    ).mockResolvedValue([
      {
        user: { id: 'resp-1', nome: 'João Silva' },
        medicalExam: { status: 'VALIDO' },
        trainings: { expiredBlocking: [{ nome: 'NR-35 Trabalho em Altura' }] },
      },
      {
        user: { id: 'exec-1', nome: 'Maria Souza' },
        medicalExam: { status: 'VALIDO' },
        trainings: { expiredBlocking: [{ nome: 'NR-10 Básico' }] },
      },
    ]);
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      { user_id: 'exec-1' },
    ]);

    let approvalError: unknown;
    try {
      await service.approve('pt-1', 'approver-1');
    } catch (error) {
      approvalError = error;
    }

    expect(approvalError).toBeInstanceOf(BadRequestException);
    const response = (approvalError as BadRequestException).getResponse() as {
      error?: string;
      message?: string;
      details?: { reasons?: string[] };
    };
    expect(response.error).toBe('PT_APPROVAL_BLOCKED');
    expect(response.details?.reasons).toEqual([
      '2 trabalhadores com treinamento obrigatório vencido',
    ]);
    expect(response.details?.reasons?.join(' ')).not.toContain('João Silva');
    expect(response.details?.reasons?.join(' ')).not.toContain('Maria Souza');

    const reviewResult = await service.logPreApprovalReview('pt-1', 'user-1', {
      stage: 'preview',
    });
    expect(reviewResult.review.workerStatuses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nome: 'João Silva',
          blocked: true,
          reasons: [expect.stringContaining('NR-35 Trabalho em Altura')],
        }),
        expect.objectContaining({
          nome: 'Maria Souza',
          blocked: true,
          reasons: [expect.stringContaining('NR-10 Básico')],
        }),
      ]),
    );
  });

  describe('conformidade NR-33 (regras opt-in de espaço confinado)', () => {
    const baseConfinedPt = {
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      residual_risk: 'LOW',
      control_evidence: true,
      responsavel_id: 'resp-1',
      executantes: [],
      espaco_confinado: true,
      ...buildValidPtChecklists(),
    };

    const setupCompanyRules = (rules: Record<string, boolean>): void => {
      (companiesRepository.findOne as jest.Mock).mockResolvedValue({
        id: 'company-1',
        pt_approval_rules: {
          blockCriticalRiskWithoutEvidence: false,
          blockWorkerWithoutValidMedicalExam: false,
          blockWorkerWithExpiredBlockingTraining: false,
          requireAtLeastOneExecutante: false,
          ...rules,
        },
      });
      (
        workerOperationalStatusService.getByUserIds as jest.Mock
      ).mockResolvedValue([]);
    };

    const expectApprovalBlockedReason = async (
      match: string,
    ): Promise<void> => {
      let error: unknown;
      try {
        await service.approve('pt-1', 'approver-1');
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(BadRequestException);
      if (!(error instanceof BadRequestException)) return;
      const response = error.getResponse() as {
        error?: string;
        details?: { reasons?: string[] };
      };
      expect(response.error).toBe('PT_APPROVAL_BLOCKED');
      expect(response.details?.reasons).toEqual(
        expect.arrayContaining([expect.stringContaining(match)]),
      );
    };

    it('bloqueia espaço confinado sem leitura atmosférica quando a regra está ligada', async () => {
      ptsRepository.findOne.mockResolvedValue({
        ...baseConfinedPt,
        medicoes_atmosfericas: [],
      } as unknown as Pt);
      setupCompanyRules({
        blockConfinedSpaceWithoutAtmosphericReadings: true,
      });
      await expectApprovalBlockedReason('leitura atmosférica');
    });

    it('bloqueia espaço confinado sem vigia quando a regra está ligada', async () => {
      ptsRepository.findOne.mockResolvedValue({
        ...baseConfinedPt,
        medicoes_atmosfericas: [{ hora: '08:00' }],
        vigia_nome: null,
        vigia_user_id: null,
      } as unknown as Pt);
      setupCompanyRules({ blockConfinedSpaceWithoutWatch: true });
      await expectApprovalBlockedReason('vigia');
    });

    it('bloqueia espaço confinado sem plano de resgate quando a regra está ligada', async () => {
      ptsRepository.findOne.mockResolvedValue({
        ...baseConfinedPt,
        plano_resgate: '',
        contato_emergencia: '',
      } as unknown as Pt);
      setupCompanyRules({ blockConfinedSpaceWithoutRescuePlan: true });
      await expectApprovalBlockedReason('plano de resgate');
    });

    it('bloqueia sem evidência fotográfica inicial quando a regra está ligada', async () => {
      ptsRepository.findOne.mockResolvedValue({
        ...baseConfinedPt,
        espaco_confinado: false,
        fotos_evidencia: [{ fase: 'durante' }],
      } as unknown as Pt);
      setupCompanyRules({ blockWithoutBeforeEvidence: true });
      await expectApprovalBlockedReason('evidência fotográfica');
    });

    it('NÃO bloqueia PT comum (espaco_confinado=false) quando as regras opcionais estão desligadas (default)', async () => {
      ptsRepository.findOne.mockResolvedValue({
        ...baseConfinedPt,
        espaco_confinado: false,
        trabalho_espaco_confinado_checklist: [],
        medicoes_atmosfericas: [],
        vigia_nome: null,
        plano_resgate: '',
        contato_emergencia: '',
        fotos_evidencia: [],
      } as unknown as Pt);
      setupCompanyRules({});
      (ptsRepository.manager as unknown as { transaction: jest.Mock }) = {
        transaction: jest.fn(async (cb: (m: unknown) => Promise<unknown>) =>
          cb({
            query: jest
              .fn()
              .mockResolvedValue([
                { ...baseConfinedPt, espaco_confinado: false },
              ]),
            getRepository: jest.fn(() => ({ update: jest.fn() })),
          }),
        ),
      };
      let blockedByNr33 = false;
      try {
        await service.approve('pt-1', 'approver-1');
      } catch (error) {
        if (error instanceof BadRequestException) {
          const response = error.getResponse() as {
            details?: { reasons?: string[] };
          };
          const reasons = response.details?.reasons || [];
          blockedByNr33 = reasons.some(
            (r) => r.includes('NR-33') || r.includes('evidência fotográfica'),
          );
        }
      }
      expect(blockedByNr33).toBe(false);
    });

    it('bloqueia PET (espaco_confinado=true) por exigências obrigatórias da NR-33 mesmo com flags da empresa ausentes', async () => {
      ptsRepository.findOne.mockResolvedValue({
        ...baseConfinedPt,
        medicoes_atmosfericas: [],
        vigia_nome: null,
        plano_resgate: '',
        contato_emergencia: '',
        fotos_evidencia: [],
      } as unknown as Pt);
      setupCompanyRules({});
      await expectApprovalBlockedReason('NR-33');
    });
  });

  it('bloqueia aprovacao quando ainda existem executantes sem assinatura unica valida', async () => {
    ptsRepository.findOne.mockResolvedValue({
      id: 'pt-1',
      company_id: 'company-1',
      status: PtStatus.PENDENTE,
      pdf_file_key: null,
      residual_risk: 'LOW',
      control_evidence: true,
      responsavel_id: 'resp-1',
      executantes: [
        { id: 'user-1', nome: 'Executor 1' },
        { id: 'user-2', nome: 'Executor 2' },
      ],
    } as unknown as Pt);
    (companiesRepository.findOne as jest.Mock).mockResolvedValue({
      id: 'company-1',
      pt_approval_rules: {
        blockCriticalRiskWithoutEvidence: true,
        blockWorkerWithoutValidMedicalExam: true,
        blockWorkerWithExpiredBlockingTraining: true,
        requireAtLeastOneExecutante: true,
      },
    });
    (
      workerOperationalStatusService.getByUserIds as jest.Mock
    ).mockResolvedValue([
      {
        user: { nome: 'Responsável' },
        medicalExam: { status: 'VALIDO' },
        trainings: { expiredBlocking: [] },
      },
      {
        user: { nome: 'Executor 1' },
        medicalExam: { status: 'VALIDO' },
        trainings: { expiredBlocking: [] },
      },
      {
        user: { nome: 'Executor 2' },
        medicalExam: { status: 'VALIDO' },
        trainings: { expiredBlocking: [] },
      },
    ]);
    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([
      { user_id: 'user-1' },
      { user_id: 'user-1' },
    ]);

    let signatureError: unknown;
    try {
      await service.approve('pt-1', 'approver-1');
    } catch (error) {
      signatureError = error;
    }

    expect(signatureError).toBeInstanceOf(BadRequestException);
    const singleResponse = (
      signatureError as BadRequestException
    ).getResponse() as {
      error?: string;
      message?: string;
      details?: { reasons?: string[] };
    };
    expect(singleResponse.error).toBe('PT_APPROVAL_BLOCKED');
    expect(singleResponse.details?.reasons).toContain(
      '1 executante sem assinatura',
    );
    expect(singleResponse.details?.reasons?.join(' ')).not.toContain(
      'Executor 2',
    );

    (signaturesService.findByDocument as jest.Mock).mockResolvedValue([]);
    let pluralSignatureError: unknown;
    try {
      await service.approve('pt-1', 'approver-1');
    } catch (error) {
      pluralSignatureError = error;
    }

    expect(pluralSignatureError).toBeInstanceOf(BadRequestException);
    const pluralResponse = (
      pluralSignatureError as BadRequestException
    ).getResponse() as {
      error?: string;
      details?: { reasons?: string[] };
    };
    expect(pluralResponse.error).toBe('PT_APPROVAL_BLOCKED');
    expect(pluralResponse.details?.reasons).toContain(
      '2 executantes sem assinatura',
    );
    expect(pluralResponse.details?.reasons?.join(' ')).not.toContain(
      'Executor 1',
    );
    expect(pluralResponse.details?.reasons?.join(' ')).not.toContain(
      'Executor 2',
    );
  });

  describe('aprovação conferida por respostas do checklist no servidor', () => {
    const setupApprovalCompanyAndPt = (ptOverrides: Partial<Pt>) => {
      const basePt = {
        id: 'pt-check-1',
        company_id: 'company-1',
        site_id: 'site-1',
        status: PtStatus.PENDENTE,
        data_hora_fim: new Date(Date.now() + 60_000),
        pdf_file_key: null,
        residual_risk: 'LOW',
        control_evidence: true,
        responsavel_id: 'resp-1',
        executantes: [],
        fotos_evidencia: [],
        ...buildValidPtChecklists(),
        ...ptOverrides,
      } as unknown as Pt;

      ptsRepository.findOne.mockResolvedValue(basePt);
      (companiesRepository.findOne as jest.Mock).mockResolvedValue({
        id: 'company-1',
        pt_approval_rules: {
          blockCriticalRiskWithoutEvidence: false,
          blockWorkerWithExpiredBlockingTraining: false,
          requireAtLeastOneExecutante: false,
        },
      });
      (
        workerOperationalStatusService.getByUserIds as jest.Mock
      ).mockResolvedValue([]);
    };

    const expectApproveBlocked = async (expectedSubstring: string) => {
      let caught: unknown;
      try {
        await service.approve('pt-check-1', 'approver-1');
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(BadRequestException);
      const response = (caught as BadRequestException).getResponse() as {
        error?: string;
        message?: string;
        details?: { reasons?: string[] };
      };
      expect(response.error).toBe('PT_APPROVAL_BLOCKED');
      expect(response.message).toBe(
        'A PT não pode ser aprovada. Corrija as pendências listadas.',
      );
      expect(response.details?.reasons?.join(' ')).toContain(expectedSubstring);
      expect(response.message).not.toContain('SELECT ');
      expect(response.message).not.toContain('proximidade_energia_presente');
      expect(response.details?.reasons?.join(' ')).not.toContain('SELECT ');
      expect(response.details?.reasons?.join(' ')).not.toContain(
        'proximidade_energia_presente',
      );
    };

    it('recusa aprovação quando item de controle tem resposta Não', async () => {
      const lists = buildValidPtChecklists();
      lists.trabalho_altura_checklist = (
        lists.trabalho_altura_checklist ?? []
      ).map((item) =>
        item.id === 'ancoragem'
          ? { ...item, resposta: 'Não', justificativa: 'Ainda assim bloqueia' }
          : item,
      );
      setupApprovalCompanyAndPt({ trabalho_altura: true, ...lists });
      await expectApproveBlocked(
        'Os pontos de ancoragem são adequados, funcionais, em bom estado e com laudos vigentes?',
      );
    });

    it('recusa aprovação quando item obrigatório não está respondido ou falta na lista', async () => {
      const lists = buildValidPtChecklists();
      lists.trabalho_altura_checklist = (
        lists.trabalho_altura_checklist ?? []
      ).map((item) =>
        item.id === 'linha_vida' ? { ...item, resposta: undefined } : item,
      );
      setupApprovalCompanyAndPt({ trabalho_altura: true, ...lists });
      await expectApproveBlocked(
        'A linha de vida ou sistema equivalente está instalado',
      );

      lists.trabalho_altura_checklist = (
        lists.trabalho_altura_checklist ?? []
      ).filter((item) => item.id !== 'linha_vida');
      setupApprovalCompanyAndPt({ trabalho_altura: true, ...lists });
      await expectApproveBlocked(
        'A linha de vida ou sistema equivalente está instalado',
      );
    });

    it('recusa aprovação quando hazard tem resposta Sim sem medida de controle', async () => {
      const lists = buildValidPtChecklists();
      lists.trabalho_quente_checklist = (
        lists.trabalho_quente_checklist ?? []
      ).map((item) =>
        item.id === 'atmosfera_explosiva_possivel'
          ? { ...item, resposta: 'Sim', justificativa: '' }
          : item,
      );
      setupApprovalCompanyAndPt({ trabalho_quente: true, ...lists });
      await expectApproveBlocked(
        'Há possibilidade de atmosfera explosiva no local do serviço?',
      );
    });

    it('recusa aprovação quando Não aplicável não possui motivo', async () => {
      const lists = buildValidPtChecklists();
      lists.trabalho_quente_checklist = (
        lists.trabalho_quente_checklist ?? []
      ).map((item) =>
        item.id === 'vigia_incendio_pos_servico'
          ? { ...item, resposta: 'Não aplicável', justificativa: ' ' }
          : item,
      );
      setupApprovalCompanyAndPt({ trabalho_quente: true, ...lists });
      await expectApproveBlocked('observação/vigia de incêndio');
    });

    it('recusa servico_quente_espaco_confinado=Sim sem categoria Espaço confinado marcada', async () => {
      const lists = buildValidPtChecklists();
      lists.trabalho_quente_checklist = (
        lists.trabalho_quente_checklist ?? []
      ).map((item) =>
        item.id === 'servico_quente_espaco_confinado'
          ? { ...item, resposta: 'Sim' }
          : item,
      );
      setupApprovalCompanyAndPt({
        trabalho_quente: true,
        espaco_confinado: false,
        ...lists,
      });
      await expectApproveBlocked(HOT_WORK_CONFINED_SPACE_CATEGORY_ERROR);
    });

    it('recusa aprovação quando PT contém id legado em checklist ativo', async () => {
      const lists = buildValidPtChecklists();
      lists.trabalho_quente_checklist = [
        ...(lists.trabalho_quente_checklist ?? []),
        {
          id: 'atmosfera_explosiva',
          pergunta: 'Pergunta do modelo antigo',
          resposta: 'Sim',
        },
      ];
      setupApprovalCompanyAndPt({ trabalho_quente: true, ...lists });
      await expectApproveBlocked('Emita uma nova PT');
    });

    it('aceita aprovação quando todas as respostas válidas estão preenchidas', async () => {
      const lists = buildValidPtChecklists();
      lists.trabalho_altura_checklist = (
        lists.trabalho_altura_checklist ?? []
      ).map((item) => {
        if (item.id === 'proximidade_energia_presente') {
          return { ...item, resposta: 'Sim' };
        }
        if (item.id === 'desligamento_nr10_realizado') {
          return { ...item, resposta: 'Sim' };
        }
        if (item.id === 'risco_queda_objetos') {
          return {
            ...item,
            resposta: 'Sim',
            justificativa: 'Rede de proteção e isolamento inferior',
          };
        }
        return item;
      });
      setupApprovalCompanyAndPt({ trabalho_altura: true, ...lists });

      await expect(
        service.approve('pt-check-1', 'approver-1'),
      ).resolves.toMatchObject({ status: PtStatus.APROVADA });
    });

    it('create e update ignoram texto enviado pelo navegador e rejeitam ids desconhecidos ou legados não armazenados', async () => {
      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === User) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            count: jest.fn().mockResolvedValue(1),
          };
        }
        return defaultScopedRepository;
      });
      useCreateTransaction();
      const created = await service.create({
        numero: 'PT-NORM-1',
        titulo: 'PT normalizada',
        data_hora_inicio: '2026-06-16T08:00:00.000Z',
        data_hora_fim: '2026-06-16T18:00:00.000Z',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        trabalho_altura: true,
        trabalho_altura_checklist: [
          {
            id: 'parte_solo',
            pergunta: 'Pergunta alterada pelo navegador',
            resposta: 'Não',
          },
        ],
      } as never);

      expect(created.trabalho_altura_checklist?.[0]?.pergunta).toBe(
        'Parte do trabalho pode ser realizada ao nível do solo?',
      );

      await expect(
        service.create({
          numero: 'PT-BAD-ID',
          titulo: 'PT id inválido',
          data_hora_inicio: '2026-06-16T08:00:00.000Z',
          data_hora_fim: '2026-06-16T18:00:00.000Z',
          site_id: 'site-1',
          responsavel_id: 'user-1',
          trabalho_altura_checklist: [
            { id: 'desconhecido', pergunta: 'Fake', resposta: 'Sim' },
          ],
        } as never),
      ).rejects.toThrow(BadRequestException);
    });

    it('recusa desligamento_nr10_realizado=Não aplicável quando proximidade_energia_presente é Sim', async () => {
      const lists = buildValidPtChecklists();
      lists.trabalho_altura_checklist = (
        lists.trabalho_altura_checklist ?? []
      ).map((item) => {
        if (item.id === 'proximidade_energia_presente') {
          return { ...item, resposta: 'Sim' };
        }
        if (item.id === 'desligamento_nr10_realizado') {
          return {
            ...item,
            resposta: 'Não aplicável',
            justificativa: 'Justificativa indevida para tentativa de bypass',
          };
        }
        return item;
      });
      setupApprovalCompanyAndPt({ trabalho_altura: true, ...lists });
      await expectApproveBlocked('desligamento conforme a NR-10');
    });

    it('create aceita Não aplicável apenas nos dois itens condicionais da análise rápida e rejeita nos demais', async () => {
      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === User) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            count: jest.fn().mockResolvedValue(1),
          };
        }
        return defaultScopedRepository;
      });
      useCreateTransaction();

      const accepted = await service.create({
        numero: 'PT-RR-NA-OK',
        titulo: 'PT análise rápida condicional',
        data_hora_inicio: '2026-06-16T08:00:00.000Z',
        data_hora_fim: '2026-06-16T18:00:00.000Z',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        analise_risco_rapida_checklist: [
          {
            id: 'controle_prevencao_incendio',
            pergunta: 'Qualquer texto',
            secao: 'adicional',
            resposta: 'Não aplicável',
            justificativa: 'Sem risco de incêndio',
          },
        ],
      } as never);

      expect(accepted.analise_risco_rapida_checklist?.[0]?.resposta).toBe(
        'Não aplicável',
      );

      await expect(
        service.create({
          numero: 'PT-RR-NA-BAD',
          titulo: 'PT análise rápida indevida',
          data_hora_inicio: '2026-06-16T08:00:00.000Z',
          data_hora_fim: '2026-06-16T18:00:00.000Z',
          site_id: 'site-1',
          responsavel_id: 'user-1',
          analise_risco_rapida_checklist: [
            {
              id: 'condicoes_ambientais_seguras',
              pergunta: 'Qualquer texto',
              secao: 'basica',
              resposta: 'Não aplicável',
              justificativa: 'Tentativa fora da lista permitida',
            },
          ],
        } as never),
      ).rejects.toThrow(BadRequestException);
    });
  });
  describe('validação temporal — achado M1', () => {
    it('create: rejeita quando data_hora_fim é igual a data_hora_inicio', async () => {
      await expect(
        service.create({
          numero: 'PT-TEMP-01',
          titulo: 'PT com datas iguais',
          data_hora_inicio: '2026-06-15T08:00:00.000Z',
          data_hora_fim: '2026-06-15T08:00:00.000Z',
          site_id: 'site-1',
          responsavel_id: 'user-1',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(ptsSaveMock).not.toHaveBeenCalled();
    });

    it('create: rejeita quando data_hora_fim é anterior a data_hora_inicio', async () => {
      await expect(
        service.create({
          numero: 'PT-TEMP-02',
          titulo: 'PT com datas invertidas',
          data_hora_inicio: '2026-06-15T18:00:00.000Z',
          data_hora_fim: '2026-06-15T08:00:00.000Z',
          site_id: 'site-1',
          responsavel_id: 'user-1',
        }),
      ).rejects.toThrow(
        'A data/hora de término deve ser posterior à data/hora de início.',
      );
      expect(ptsSaveMock).not.toHaveBeenCalled();
    });

    it('create: aceita quando data_hora_fim é posterior a data_hora_inicio', async () => {
      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === User) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            count: jest.fn().mockResolvedValue(1),
          };
        }
        if (entity === Site || entity === Apr) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
          };
        }
        return defaultScopedRepository;
      });
      const { save } = useCreateTransaction();

      await expect(
        service.create({
          numero: 'PT-TEMP-03',
          titulo: 'PT com datas válidas',
          data_hora_inicio: '2026-06-15T08:00:00.000Z',
          data_hora_fim: '2026-06-15T18:00:00.000Z',
          site_id: 'site-1',
          responsavel_id: 'user-1',
        }),
      ).resolves.toBeTruthy();
      expect(save).toHaveBeenCalled();
    });

    it('update: rejeita quando data_hora_fim atualizada é anterior ao data_hora_inicio existente', async () => {
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-temporal',
        company_id: 'company-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        data_hora_inicio: new Date('2026-06-15T08:00:00.000Z'),
        data_hora_fim: new Date('2026-06-15T18:00:00.000Z'),
        site_id: 'site-1',
        responsavel_id: 'user-1',
        apr_id: null,
        auditado_por_id: null,
        executantes: [],
        probability: 2,
        severity: 2,
        exposure: 2,
        residual_risk: 'LOW',
        control_evidence: false,
      } as unknown as Pt);

      await expect(
        service.update('pt-temporal', {
          data_hora_fim: '2026-06-15T06:00:00.000Z',
        }),
      ).rejects.toThrow(
        'A data/hora de término deve ser posterior à data/hora de início.',
      );
      expect(ptsSaveMock).not.toHaveBeenCalled();
    });

    it('update: rejeita quando novo data_hora_inicio é posterior ao data_hora_fim existente', async () => {
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-temporal',
        company_id: 'company-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        data_hora_inicio: new Date('2026-06-15T08:00:00.000Z'),
        data_hora_fim: new Date('2026-06-15T18:00:00.000Z'),
        site_id: 'site-1',
        responsavel_id: 'user-1',
        apr_id: null,
        auditado_por_id: null,
        executantes: [],
        probability: 2,
        severity: 2,
        exposure: 2,
        residual_risk: 'LOW',
        control_evidence: false,
      } as unknown as Pt);

      await expect(
        service.update('pt-temporal', {
          data_hora_inicio: '2026-06-15T20:00:00.000Z',
        }),
      ).rejects.toThrow(
        'A data/hora de término deve ser posterior à data/hora de início.',
      );
      expect(ptsSaveMock).not.toHaveBeenCalled();
    });

    it('update: aceita quando ambas as datas são atualizadas com intervalo válido', async () => {
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-temporal',
        company_id: 'company-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        data_hora_inicio: new Date('2026-06-15T08:00:00.000Z'),
        data_hora_fim: new Date('2026-06-15T18:00:00.000Z'),
        site_id: 'site-1',
        responsavel_id: 'user-1',
        apr_id: null,
        auditado_por_id: null,
        executantes: [],
        probability: 2,
        severity: 2,
        exposure: 2,
        residual_risk: 'LOW',
        control_evidence: false,
      } as unknown as Pt);

      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === User) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            count: jest.fn().mockResolvedValue(1),
          };
        }
        if (entity === Site || entity === Apr) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
          };
        }
        return defaultScopedRepository;
      });

      await expect(
        service.update('pt-temporal', {
          data_hora_inicio: '2026-06-16T08:00:00.000Z',
          data_hora_fim: '2026-06-16T18:00:00.000Z',
        }),
      ).resolves.toBeTruthy();
      const transactionMock = (
        ptsRepository.manager as unknown as { transaction: jest.Mock }
      ).transaction;
      expect(transactionMock).toHaveBeenCalled();
    });
  });

  describe('evidências fotográficas governadas', () => {
    const basePt = () =>
      ({
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        status: PtStatus.APROVADA,
        pdf_file_key: null,
        fotos_evidencia: [],
      }) as unknown as Pt;

    it('anexa foto de evidência em PT aprovada e retorna referência governada sem fileKey cru', async () => {
      ptsRepository.findOne.mockResolvedValue(basePt());

      const result = await service.attachEvidencePhoto(
        'pt-1',
        Buffer.from('fake-image'),
        'antes.jpg',
        'image/jpeg',
        { fase: 'antes', legenda: 'Área isolada' },
        'user-1',
      );

      expect(
        documentStorageService.uploadFileWithCapability,
      ).toHaveBeenCalled();
      expect(result.photoReference.startsWith('gst:pt-photo:')).toBe(true);
      expect(result.fase).toBe('antes');
      expect(result.legenda).toBe('Área isolada');
      expect(JSON.stringify(result)).not.toContain('documents/company-1');
    });

    it('gera a chave da foto usando a obra protegida pelo lock', async () => {
      const initialPt = basePt();
      const lockedPt = { ...initialPt, site_id: 'site-2' };
      ptsRepository.findOne.mockResolvedValue(initialPt);
      const save = jest.fn((input: Pt) => Promise.resolve(input));
      const manager = {
        query: jest.fn((sql: string) =>
          Promise.resolve(sql.includes('pt_executantes') ? [] : [lockedPt]),
        ),
        getRepository: jest.fn((entity: unknown) =>
          entity === PtAccess
            ? { find: jest.fn().mockResolvedValue([]) }
            : {
                create: jest.fn((input: Pt) => input),
                save,
              },
        ),
      };
      (
        ptsRepository as unknown as {
          manager: { transaction: jest.Mock };
        }
      ).manager.transaction.mockImplementationOnce(
        async (callback: (transactionManager: unknown) => Promise<unknown>) =>
          callback(manager),
      );

      await service.attachEvidencePhoto(
        'pt-1',
        Buffer.from('fake-image'),
        'depois.jpg',
        'image/jpeg',
        { fase: 'depois' },
        'user-1',
      );

      expect(documentStorageService.generateDocumentKey).toHaveBeenCalledWith(
        'company-1',
        'pt-photos',
        'pt-1',
        'depois.jpg',
        { folderSegments: ['sites', 'site-2'] },
      );
    });

    it('bloqueia foto quando a PT já possui PDF final governado', async () => {
      ptsRepository.findOne.mockResolvedValue({
        ...basePt(),
        pdf_file_key: 'documents/company-1/pts/pt-1/final.pdf',
      });

      await expect(
        service.attachEvidencePhoto(
          'pt-1',
          Buffer.from('fake'),
          'foto.jpg',
          'image/jpeg',
          { fase: 'depois' },
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(documentStorageService.uploadFile).not.toHaveBeenCalled();
    });

    it('bloqueia foto quando a PT está encerrada', async () => {
      ptsRepository.findOne.mockResolvedValue({
        ...basePt(),
        status: PtStatus.ENCERRADA,
      });

      await expect(
        service.attachEvidencePhoto(
          'pt-1',
          Buffer.from('fake'),
          'foto.jpg',
          'image/jpeg',
          { fase: 'depois' },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('remove o arquivo do storage quando a persistência da foto falha (compensação)', async () => {
      const pt = basePt();
      ptsRepository.findOne.mockResolvedValue(pt);
      const manager = {
        query: jest.fn((sql: string) =>
          Promise.resolve(sql.includes('pt_executantes') ? [] : [pt]),
        ),
        getRepository: jest.fn((entity: unknown) =>
          entity === PtAccess
            ? { find: jest.fn().mockResolvedValue([]) }
            : {
                create: jest.fn((input: Pt) => input),
                save: jest.fn().mockRejectedValue(new Error('db down')),
              },
        ),
      };
      (
        ptsRepository as unknown as {
          manager: { transaction: jest.Mock };
        }
      ).manager.transaction.mockImplementationOnce(
        async (callback: (transactionManager: unknown) => Promise<unknown>) =>
          callback(manager),
      );

      await expect(
        service.attachEvidencePhoto(
          'pt-1',
          Buffer.from('fake'),
          'foto.jpg',
          'image/jpeg',
          { fase: 'antes' },
        ),
      ).rejects.toThrow('db down');
      expect(documentStorageService.deleteFile).toHaveBeenCalled();
    });
  });

  describe('paridade do document_code com o QR do PDF (validação round-trip)', () => {
    const runAttachAndCaptureCode = async (
      ptOverrides: Partial<Pt>,
    ): Promise<string> => {
      const pt = {
        id: 'pt-code-1',
        company_id: 'company-1',
        site_id: 'site-1',
        titulo: 'PT Entrada em espaco confinado',
        status: PtStatus.APROVADA,
        data_hora_inicio: new Date('2026-07-10T08:00:00.000Z'),
        created_at: new Date('2026-07-10T07:00:00.000Z'),
        ...ptOverrides,
      } as unknown as Pt;
      const update = jest.fn();
      const manager = {
        getRepository: jest.fn(() => ({ update })),
      } as unknown as EntityManager;
      ptsRepository.findOne.mockResolvedValue(pt);
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementation(async (input: RegisterFinalDocumentInput) => {
        await input.persistEntityMetadata?.(manager, 'hash-pt');
        return { hash: 'hash-pt', registryEntry: { id: 'registry-pt' } };
      });

      const file = {
        originalname: 'pt-final.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('%PDF-pt'),
      } as Express.Multer.File;

      await service.attachPdf(pt.id, file, 'user-1');

      const calls = (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mock.calls as RegisterFinalDocumentInput[][];
      const call = calls[calls.length - 1]?.[0];
      return call?.documentCode ?? '';
    };

    it('usa o número cru da PT como document_code quando há número', async () => {
      const code = await runAttachAndCaptureCode({
        numero: 'PT-2026-07-10-ECQ-001',
      });
      // Deve ser exatamente igual ao que o frontend imprime no QR
      // (frontend prioriza pt.numero cru — ver ptGenerator.ts).
      expect(code).toBe('PT-2026-07-10-ECQ-001');
    });

    it('trima o número antes de usar como document_code', async () => {
      const code = await runAttachAndCaptureCode({
        numero: '   PT-77   ',
      });
      expect(code).toBe('PT-77');
    });

    it('cai no formato PT-{ano}-{ref} quando não há número', async () => {
      const code = await runAttachAndCaptureCode({
        numero: undefined,
        id: 'abcdef12-3456-7890-abcd-ef1234567890',
      });
      // Espelha buildDocumentCode do frontend: PT-{ano}-{últimos 8 alfanum de id, upper}.
      expect(code).toBe('PT-2026-34567890');
    });

    it('getValidationContext emite token para o portal PT com o mesmo código', async () => {
      const pt = {
        id: 'pt-ctx-1',
        company_id: 'company-1',
        site_id: 'site-1',
        numero: 'PT-2026-07-10-ECQ-001',
        titulo: 'PT',
        status: PtStatus.APROVADA,
        final_pdf_hash_sha256: 'abc123hash',
        data_hora_inicio: new Date('2026-07-10T08:00:00.000Z'),
      } as unknown as Pt;
      ptsRepository.findOne.mockResolvedValue(pt);

      const context = await service.getValidationContext('pt-ctx-1');

      expect(context).toEqual({
        documentCode: 'PT-2026-07-10-ECQ-001',
        finalPdfHash: 'abc123hash',
        token: 'pt-validation-token',
      });
      expect(publicValidationGrantService.issueToken).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'PT-2026-07-10-ECQ-001',
          companyId: 'company-1',
          portal: 'pt_public_validation',
          documentId: 'pt-ctx-1',
        }),
      );
    });

    it('getValidationContext degrada graciosamente quando o token falha', async () => {
      const pt = {
        id: 'pt-ctx-2',
        company_id: 'company-1',
        site_id: 'site-1',
        numero: 'PT-999',
        titulo: 'PT',
        status: PtStatus.APROVADA,
        final_pdf_hash_sha256: null,
        data_hora_inicio: new Date('2026-07-10T08:00:00.000Z'),
      } as unknown as Pt;
      ptsRepository.findOne.mockResolvedValue(pt);
      publicValidationGrantService.issueToken.mockRejectedValueOnce(
        new Error('kill switch'),
      );

      const context = await service.getValidationContext('pt-ctx-2');

      expect(context).toEqual({
        documentCode: 'PT-999',
        finalPdfHash: null,
        token: null,
      });
    });
  });

  describe('geração oficial e prévia em rascunho no servidor', () => {
    const originalFrontendUrl = process.env.FRONTEND_URL;
    const originalNextPublicAppUrl = process.env.NEXT_PUBLIC_APP_URL;

    beforeEach(() => {
      process.env.FRONTEND_URL = 'https://app.sgs.example';
      delete process.env.NEXT_PUBLIC_APP_URL;
      documentStorageService.getSignedUrl = jest
        .fn()
        .mockResolvedValue('https://storage.example/pt-final.pdf');
      documentStorageService.downloadFileBuffer = jest
        .fn()
        .mockResolvedValue(Buffer.from('fake-image'));
    });

    afterEach(() => {
      if (originalFrontendUrl === undefined) {
        delete process.env.FRONTEND_URL;
      } else {
        process.env.FRONTEND_URL = originalFrontendUrl;
      }
      if (originalNextPublicAppUrl === undefined) {
        delete process.env.NEXT_PUBLIC_APP_URL;
      } else {
        process.env.NEXT_PUBLIC_APP_URL = originalNextPublicAppUrl;
      }
    });

    const makeReadyPt = (overrides: Partial<Pt> = {}): Pt =>
      ({
        id: 'pt-gen-1',
        company_id: 'company-1',
        site_id: 'site-1',
        numero: 'PT-2026-GEN-001',
        titulo: 'PT gerada pelo servidor',
        descricao: 'Manutenção em altura com ancoragem certificada',
        status: PtStatus.APROVADA,
        data_hora_inicio: new Date('2026-07-10T01:30:00.000Z'),
        data_hora_fim: new Date('2026-07-10T11:30:00.000Z'),
        created_at: new Date('2026-07-10T01:00:00.000Z'),
        responsavel_id: 'user-resp-1',
        responsavel: { nome: 'Responsável Teste' },
        site: { nome: 'Obra Norte' },
        executantes: [{ id: 'user-exec-1', nome: 'Executante Teste' }],
        trabalho_altura: true,
        probability: 2,
        severity: 2,
        exposure: 1,
        residual_risk: 'LOW',
        control_evidence: true,
        ...overrides,
      }) as unknown as Pt;

    it('generateFinalPdf gera PDF no servidor na primeira chamada com generated=true, token e layout de storage preservado', async () => {
      const pt = makeReadyPt();
      documentStorageService.generateDocumentKey = jest.fn(
        (
          companyId: string,
          moduleName: string,
          entityId: string,
          name: string,
        ) =>
          `documents/${companyId}/${moduleName}/sites/site-1/${entityId}/${name}`,
      );
      ptsRepository.findOne.mockImplementation(() =>
        Promise.resolve({ ...pt }),
      );
      companiesRepository.findOne.mockResolvedValue({
        id: 'company-1',
        razao_social: 'Empresa Teste · CNPJ 12.345.678/0001-90',
        cnpj: '12.345.678/0001-90',
        logo_storage_key: null,
      } as unknown as Company);

      let persistedPdfKey = '';
      const filenameFromKey = (key: string) =>
        key.split('/').pop() || 'pt-final.pdf';
      const update = jest.fn(
        (_id: string, payload: { pdf_file_key?: string }) => {
          if (payload.pdf_file_key) {
            persistedPdfKey = payload.pdf_file_key;
            pt.pdf_file_key = payload.pdf_file_key;
            pt.pdf_folder_path =
              'documents/company-1/pts/sites/site-1/pt-gen-1';
            pt.pdf_original_name = filenameFromKey(payload.pdf_file_key);
          }
          return Promise.resolve({ affected: 1 });
        },
      );
      const manager = {
        getRepository: jest.fn(() => ({ update })),
      } as unknown as EntityManager;
      (
        documentGovernanceService.registerFinalDocument as jest.Mock
      ).mockImplementation(async (input: RegisterFinalDocumentInput) => {
        await input.persistEntityMetadata?.(manager, 'sha256-generated');
        return { hash: 'sha256-generated', registryEntry: { id: 'reg-1' } };
      });

      const first = await service.generateFinalPdf(pt.id, 'user-1');

      expect(first.generated).toBe(true);
      expect(first.hasFinalPdf).toBe(true);
      expect(first.fileKey).toMatch(
        /^documents\/company-1\/pts\/sites\/site-1\/pt-gen-1\/PT_.*\.pdf$/,
      );
      expect(documentStorageService.generateDocumentKey).toHaveBeenCalledWith(
        'company-1',
        'pts',
        'pt-gen-1',
        expect.stringMatching(/^PT_PT-2026-GEN-001_/),
        { folderSegments: ['sites', 'site-1'] },
      );
      expect(persistedPdfKey).toBe(first.fileKey);
      expect(publicValidationGrantService.issueToken).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'PT-2026-GEN-001',
          companyId: 'company-1',
          portal: 'pt_public_validation',
          documentId: pt.id,
        }),
      );
      const uploadCalls = (
        documentStorageService.uploadFileWithCapability as jest.Mock
      ).mock.calls as Array<[unknown, Buffer, string]>;
      const uploadedBuffer = uploadCalls[0]?.[1];
      expect(Buffer.isBuffer(uploadedBuffer)).toBe(true);
      expect(uploadedBuffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      const pdfText = await extractPdfText(uploadedBuffer);
      expect(pdfText).toContain(
        'https://app.sgs.example/validar/PT-2026-GEN-001?token=pt-validation-token',
      );
      expect(pdfText).not.toContain('RASCUNHO');

      const second = await service.generateFinalPdf(pt.id, 'user-1');
      expect(second.generated).toBe(false);
      expect(second.fileKey).toBe(first.fileKey);
      expect(
        documentStorageService.uploadFileWithCapability,
      ).toHaveBeenCalledTimes(1);
      expect(
        documentGovernanceService.registerFinalDocument,
      ).toHaveBeenCalledTimes(1);
    });

    it('generateFinalPdf falha e não emite nada se o token público não puder ser obtido sem expor erro interno', async () => {
      const pt = makeReadyPt();
      ptsRepository.findOne.mockResolvedValue(pt);
      publicValidationGrantService.issueToken.mockResolvedValueOnce(null);

      await expect(service.generateFinalPdf(pt.id, 'user-1')).rejects.toThrow(
        new ServiceUnavailableException(
          'Não foi possível obter o token de validação pública para emitir o PDF final da PT.',
        ),
      );

      const loggerErrorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      publicValidationGrantService.issueToken.mockRejectedValueOnce(
        new Error('secret-grant-connection-refused'),
      );
      try {
        let caught: unknown;
        try {
          await service.generateFinalPdf(pt.id, 'user-1');
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(ServiceUnavailableException);
        const errorMessage =
          caught instanceof Error ? caught.message : String(caught);
        expect(errorMessage).toBe(
          'Não foi possível obter o token de validação pública para emitir o PDF final da PT.',
        );
        expect(errorMessage).not.toContain('secret-grant-connection-refused');
        expect(loggerErrorSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'pt_final_pdf_validation_token_error',
            ptId: pt.id,
            error: 'secret-grant-connection-refused',
          }),
        );
      } finally {
        loggerErrorSpy.mockRestore();
      }

      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
      expect(
        documentGovernanceService.registerFinalDocument,
      ).not.toHaveBeenCalled();
    });

    const buildEvidencePhotoRef = (fileKey: string) =>
      `gst:pt-photo:${Buffer.from(
        JSON.stringify({
          v: 1,
          kind: 'governed-storage',
          scope: 'evidence',
          fileKey,
          originalName: 'evidencia.png',
          mimeType: 'image/png',
          uploadedAt: '2026-07-10T01:10:00.000Z',
          sizeBytes: 12,
        }),
        'utf8',
      ).toString('base64url')}`;

    it('generateFinalPdf recusa emissão antes do token quando foto de evidência falha no download, enquanto rascunho ainda renderiza', async () => {
      const photoRef = buildEvidencePhotoRef(
        'documents/company-1/pts/sites/site-1/pt-gen-1/evidence-0.png',
      );
      const ptWithPhoto = makeReadyPt({
        fotos_evidencia: [
          {
            ref: photoRef,
            fase: 'antes',
            legenda: 'Área isolada',
            uploaded_at: '2026-07-10T01:10:00.000Z',
          },
        ],
      });
      ptsRepository.findOne.mockResolvedValue(ptWithPhoto);
      companiesRepository.findOne.mockResolvedValue({
        id: 'company-1',
        razao_social: 'Empresa Teste',
        logo_storage_key: 'companies/company-1/logo.png',
        logo_content_type: 'image/png',
      } as unknown as Company);
      documentStorageService.downloadFileBuffer = jest
        .fn()
        .mockRejectedValue(new Error('S3 download timeout'));

      await expect(
        service.generateFinalPdf(ptWithPhoto.id, 'user-1'),
      ).rejects.toThrow(
        'Não foi possível carregar as fotos de evidência da PT. Tente emitir o PDF final novamente.',
      );

      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
      expect(
        documentGovernanceService.registerFinalDocument,
      ).not.toHaveBeenCalled();

      const draft = await service.generateDraftPdf(ptWithPhoto.id);
      expect(draft.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
    });

    it('generateFinalPdf trata corrida concorrente quando attachPdf falha com 409 mas a PT já tem pdf_file_key', async () => {
      const initialPt = makeReadyPt();
      const storedKey =
        'documents/company-1/pts/sites/site-1/pt-gen-1/PT_concorrente.pdf';
      let persisted = false;
      ptsRepository.findOne.mockImplementation(() =>
        Promise.resolve(
          persisted
            ? makeReadyPt({
                pdf_file_key: storedKey,
                pdf_folder_path:
                  'documents/company-1/pts/sites/site-1/pt-gen-1',
                pdf_original_name: 'PT_concorrente.pdf',
              })
            : { ...initialPt },
        ),
      );
      companiesRepository.findOne.mockResolvedValue({
        id: 'company-1',
        razao_social: 'Empresa Teste',
        logo_storage_key: null,
      } as unknown as Company);

      const attachSpy = jest
        .spyOn(service, 'attachPdf')
        .mockImplementationOnce(() => {
          persisted = true;
          return Promise.reject(
            new ConflictException(
              'PT com PDF final anexado. Edição bloqueada. Gere uma nova PT para alterar o documento.',
            ),
          );
        });

      try {
        const result = await service.generateFinalPdf(initialPt.id, 'user-1');
        expect(result.generated).toBe(false);
        expect(result.hasFinalPdf).toBe(true);
        expect(result.fileKey).toBe(storedKey);
      } finally {
        attachSpy.mockRestore();
      }
    });

    it('generateFinalPdf falha se origem pública não estiver configurada', async () => {
      delete process.env.FRONTEND_URL;
      delete process.env.NEXT_PUBLIC_APP_URL;
      const pt = makeReadyPt();
      ptsRepository.findOne.mockResolvedValue(pt);

      await expect(service.generateFinalPdf(pt.id, 'user-1')).rejects.toThrow(
        /FRONTEND_URL|Origem pública/i,
      );
      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
    });

    it('generateFinalPdf recusa PT Pendente ou sem obra vinculada', async () => {
      ptsRepository.findOne.mockResolvedValueOnce(
        makeReadyPt({ status: PtStatus.PENDENTE }),
      );
      await expect(
        service.generateFinalPdf('pt-gen-1', 'user-1'),
      ).rejects.toThrow(BadRequestException);

      ptsRepository.findOne.mockResolvedValueOnce(
        makeReadyPt({ site_id: undefined as unknown as string }),
      );
      await expect(
        service.generateFinalPdf('pt-gen-1', 'user-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('generateDraftPdf retorna PDF com watermark RASCUNHO e rodapé não oficial sem gravar nem emitir token', async () => {
      const pt = makeReadyPt({ status: PtStatus.PENDENTE });
      ptsRepository.findOne.mockResolvedValue(pt);
      companiesRepository.findOne.mockResolvedValue({
        id: 'company-1',
        razao_social: 'Empresa Teste',
      } as unknown as Company);

      const result = await service.generateDraftPdf(pt.id);

      expect(result.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(result.filename.endsWith('.pdf')).toBe(true);
      const pdfText = await extractPdfText(result.buffer);
      expect(pdfText).toContain('RASCUNHO');
      expect(pdfText).not.toContain('/validar/');
      expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
      expect(
        documentStorageService.uploadFileWithCapability,
      ).not.toHaveBeenCalled();
      expect(
        documentGovernanceService.registerFinalDocument,
      ).not.toHaveBeenCalled();
    });

    it('generateDraftPdf recusa PT que já possui PDF final emitido', async () => {
      ptsRepository.findOne.mockResolvedValue(
        makeReadyPt({
          status: PtStatus.ENCERRADA,
          pdf_file_key: 'documents/company-1/pts/sites/site-1/pt-1/final.pdf',
        }),
      );

      await expect(service.generateDraftPdf('pt-gen-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('medições atmosféricas (NR-33)', () => {
    const reading = {
      id: 'm1',
      hora: '08:30',
      oxigenio: 20.9,
      inflamaveis_lel: 0,
      co: 2,
      h2s: 0,
      instrumento: 'Detector MX6',
      responsavel: 'Fabio TST',
    };

    it('permite registrar medição em PT aprovada (append-only)', async () => {
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        status: PtStatus.APROVADA,
        pdf_file_key: null,
        medicoes_atmosfericas: [],
      } as unknown as Pt);

      const saved = await service.appendAtmosphericReading(
        'pt-1',
        reading,
        'user-1',
        ['can_manage_pt'],
      );
      expect(saved.medicoes_atmosfericas).toHaveLength(1);
      expect(saved.medicoes_atmosfericas?.[0]).toMatchObject(reading);
    });

    it('recusa medição em PT comum quando permissions está indefinido ou sem can_manage_pt (fail-closed)', async () => {
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        espaco_confinado: false,
        status: PtStatus.APROVADA,
        pdf_file_key: null,
        medicoes_atmosfericas: [],
      } as unknown as Pt);

      await expect(
        service.appendAtmosphericReading('pt-1', reading, 'user-1'),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.appendAtmosphericReading('pt-1', reading, 'user-1', [
          'can_view_pt',
        ]),
      ).rejects.toThrow(ForbiddenException);
    });

    it('bloqueia medição em PT encerrada', async () => {
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        status: PtStatus.ENCERRADA,
        pdf_file_key: null,
      } as unknown as Pt);

      await expect(
        service.appendAtmosphericReading('pt-1', reading),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('encerramento estruturado', () => {
    it('rejeita término real anterior ao início da PT', async () => {
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        status: PtStatus.APROVADA,
        pdf_file_key: null,
        data_hora_inicio: new Date('2026-06-16T08:00:00.000Z'),
      } as unknown as Pt);

      await expect(
        service.finalize('pt-1', 'user-1', {
          condicao_area: 'Limpa e liberada',
          data_hora_real_fim: '2026-06-15T08:00:00.000Z',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('persiste os campos de devolução da área ao encerrar', async () => {
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        status: PtStatus.APROVADA,
        pdf_file_key: null,
        data_hora_inicio: new Date('2026-06-16T08:00:00.000Z'),
      } as unknown as Pt);

      const saved = await service.finalize('pt-1', 'user-9', {
        condicao_area: 'Isolada com pendências',
        data_hora_real_fim: '2026-06-16T17:30:00.000Z',
        observacoes: 'Pendência de limpeza fina.',
      });

      expect(saved.status).toBe(PtStatus.ENCERRADA);
      expect(saved.encerrado_por_id).toBe('user-9');
      expect(saved.condicao_area_encerramento).toBe('Isolada com pendências');
      expect(saved.observacoes_encerramento).toBe('Pendência de limpeza fina.');
      expect(saved.data_hora_real_fim).toEqual(
        new Date('2026-06-16T17:30:00.000Z'),
      );
    });
  });

  describe('auditoria gravada na mesma transação da mutação', () => {
    const captureTransactionManager = () => {
      const transaction = (
        ptsRepository as unknown as { manager: { transaction: jest.Mock } }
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

    const expectAuditUsedManager = (captured: { manager?: unknown }) => {
      const calls = (auditService.log as jest.Mock).mock.calls as Array<
        [unknown, { manager?: unknown } | undefined]
      >;
      expect(calls).toHaveLength(1);
      expect(captured.manager).toBeDefined();
      expect(calls[0]?.[1]?.manager).toBe(captured.manager);
    };

    const approvedPt = () =>
      ({
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        status: PtStatus.APROVADA,
        pdf_file_key: null,
        data_hora_inicio: new Date('2026-06-16T08:00:00.000Z'),
        fotos_evidencia: [],
        medicoes_atmosfericas: [],
      }) as unknown as Pt;

    it('finalize audita com o manager da transação', async () => {
      ptsRepository.findOne.mockResolvedValue(approvedPt());
      const captured = captureTransactionManager();

      await service.finalize('pt-1', 'user-9', {
        condicao_area: 'Limpa e liberada',
        data_hora_real_fim: '2026-06-16T17:30:00.000Z',
      });

      expectAuditUsedManager(captured);
    });

    it('finalize não responde sucesso quando a auditoria falha', async () => {
      ptsRepository.findOne.mockResolvedValue(approvedPt());
      (auditService.log as jest.Mock).mockRejectedValueOnce(
        new Error('audit insert failed'),
      );

      await expect(
        service.finalize('pt-1', 'user-9', {
          condicao_area: 'Limpa e liberada',
          data_hora_real_fim: '2026-06-16T17:30:00.000Z',
        }),
      ).rejects.toThrow('audit insert failed');
    });

    it('appendAtmosphericReading audita com o manager da transação', async () => {
      ptsRepository.findOne.mockResolvedValue(approvedPt());
      const captured = captureTransactionManager();

      await service.appendAtmosphericReading(
        'pt-1',
        {
          id: 'm1',
          hora: '08:30',
          oxigenio: 20.9,
          inflamaveis_lel: 0,
          co: 2,
          h2s: 0,
          instrumento: 'Detector MX6',
          responsavel: 'Fabio TST',
        },
        'user-1',
        ['can_manage_pt'],
      );

      expectAuditUsedManager(captured);
    });

    it('attachEvidencePhoto audita com o manager da transação', async () => {
      ptsRepository.findOne.mockResolvedValue(approvedPt());
      const captured = captureTransactionManager();

      await service.attachEvidencePhoto(
        'pt-1',
        Buffer.from('fake-image'),
        'antes.jpg',
        'image/jpeg',
        { fase: 'antes' },
        'user-1',
      );

      expectAuditUsedManager(captured);
    });

    it('attachEvidencePhoto remove o arquivo enviado quando a auditoria falha', async () => {
      ptsRepository.findOne.mockResolvedValue(approvedPt());
      (auditService.log as jest.Mock).mockRejectedValueOnce(
        new Error('audit insert failed'),
      );

      await expect(
        service.attachEvidencePhoto(
          'pt-1',
          Buffer.from('fake-image'),
          'antes.jpg',
          'image/jpeg',
          { fase: 'antes' },
          'user-1',
        ),
      ).rejects.toThrow('audit insert failed');

      expect(documentStorageService.deleteFile).toHaveBeenCalled();
    });

    it('update audita com o manager da transação', async () => {
      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === User) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            count: jest.fn().mockResolvedValue(1),
          };
        }
        if (entity === Site || entity === Apr) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
          };
        }
        return defaultScopedRepository;
      });
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        data_hora_inicio: new Date('2026-06-16T08:00:00.000Z'),
        data_hora_fim: new Date('2026-06-16T18:00:00.000Z'),
        executantes: [],
      } as unknown as Pt);
      const captured = captureTransactionManager();

      await service.update('pt-1', { titulo: 'PT atualizada' });

      expectAuditUsedManager(captured);
    });
  });

  describe('hardening de anexo_ref no update()', () => {
    it('descarta anexo_ref forjado pelo cliente e restaura o valor persistido', async () => {
      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === User) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            count: jest.fn().mockResolvedValue(1),
          };
        }
        if (entity === Site || entity === Apr) {
          return {
            exist: jest.fn().mockResolvedValue(true),
            findOne: jest.fn().mockResolvedValue({ id: 'site-1' }),
          };
        }
        return defaultScopedRepository;
      });
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'user-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        data_hora_inicio: new Date('2026-06-16T08:00:00.000Z'),
        data_hora_fim: new Date('2026-06-16T18:00:00.000Z'),
        executantes: [],
        trabalho_altura_checklist: [
          {
            id: 'parte_solo',
            pergunta: 'Parte do trabalho pode ser realizada ao nível do solo?',
            anexo_ref: 'gst:pt-checklist-anexo:legitimo',
          },
          {
            id: 'colaboradores_aptos',
            pergunta:
              'Todos os envolvidos são aptos, autorizados e treinados para trabalho em altura?',
          },
        ],
      } as unknown as Pt);

      const saved = await service.update('pt-1', {
        trabalho_altura_checklist: [
          {
            id: 'parte_solo',
            pergunta: 'Pergunta 1 adulterada',
            anexo_ref: 'gst:pt-checklist-anexo:FORJADO',
          },
          {
            id: 'colaboradores_aptos',
            pergunta: 'Pergunta 2 adulterada',
            anexo_ref: 'gst:pt-checklist-anexo:FORJADO2',
          },
        ],
      });

      const items = saved.trabalho_altura_checklist ?? [];
      expect(items[0]?.anexo_ref).toBe('gst:pt-checklist-anexo:legitimo');
      expect(items[1]?.anexo_ref).toBeUndefined();
    });
  });

  describe('anexo de item de checklist', () => {
    it('bloqueia anexo quando a PT não está pendente', async () => {
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        status: PtStatus.APROVADA,
        pdf_file_key: null,
        trabalho_altura_checklist: [{ id: 'item-1', pergunta: 'P1' }],
      } as unknown as Pt);

      await expect(
        service.attachChecklistItemAttachment(
          'pt-1',
          'trabalho_altura_checklist',
          0,
          Buffer.from('fake'),
          'anexo.pdf',
          'application/pdf',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejeita campo de checklist fora da whitelist', async () => {
      await expect(
        service.attachChecklistItemAttachment(
          'pt-1',
          'recomendacoes_gerais_checklist',
          0,
          Buffer.from('fake'),
          'anexo.pdf',
          'application/pdf',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('gera a chave do anexo usando a obra protegida pelo lock', async () => {
      const initialPt = {
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        trabalho_altura_checklist: [{ id: 'item-1', pergunta: 'P1' }],
      } as unknown as Pt;
      const lockedPt = { ...initialPt, site_id: 'site-2' };
      ptsRepository.findOne.mockResolvedValue(initialPt);
      const save = jest.fn((input: Pt) => Promise.resolve(input));
      const manager = {
        query: jest.fn((sql: string) =>
          Promise.resolve(sql.includes('pt_executantes') ? [] : [lockedPt]),
        ),
        getRepository: jest.fn((entity: unknown) =>
          entity === PtAccess
            ? { find: jest.fn().mockResolvedValue([]) }
            : {
                create: jest.fn((input: Pt) => input),
                save,
              },
        ),
      };
      (
        ptsRepository as unknown as {
          manager: { transaction: jest.Mock };
        }
      ).manager.transaction.mockImplementationOnce(
        async (callback: (transactionManager: unknown) => Promise<unknown>) =>
          callback(manager),
      );

      await service.attachChecklistItemAttachment(
        'pt-1',
        'trabalho_altura_checklist',
        0,
        Buffer.from('fake-pdf'),
        'novo.pdf',
        'application/pdf',
        'user-1',
      );

      expect(documentStorageService.generateDocumentKey).toHaveBeenCalledWith(
        'company-1',
        'pt-checklist-anexos',
        'pt-1',
        'novo.pdf',
        { folderSegments: ['sites', 'site-2'] },
      );
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ entity: 'PT', entityId: 'pt-1' }),
        { manager },
      );
    });

    it('não remove o anexo anterior se a gravação da substituição falhar', async () => {
      const previousKey = 'documents/company-1/pt-checklist-anexos/old.pdf';
      const previousRef = `gst:pt-checklist-anexo:${Buffer.from(
        JSON.stringify({
          v: 1,
          kind: 'governed-storage',
          scope: 'checklist-anexo',
          fileKey: previousKey,
          originalName: 'old.pdf',
          mimeType: 'application/pdf',
          uploadedAt: new Date().toISOString(),
        }),
      ).toString('base64url')}`;
      const pt = {
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        trabalho_altura_checklist: [
          { id: 'item-1', pergunta: 'P1', anexo_ref: previousRef },
        ],
      } as unknown as Pt;
      const managerSave = jest.fn().mockRejectedValue(new Error('db down'));
      ptsRepository.findOne.mockResolvedValue(pt);
      (
        ptsRepository as unknown as {
          manager: { transaction: jest.Mock };
        }
      ).manager.transaction.mockImplementationOnce(
        async (callback: (manager: unknown) => Promise<unknown>) =>
          callback({
            query: jest.fn().mockResolvedValue([pt]),
            getRepository: jest.fn((entity: unknown) =>
              entity === PtAccess
                ? { find: jest.fn().mockResolvedValue([]) }
                : {
                    create: jest.fn((input: Pt) => input),
                    save: managerSave,
                  },
            ),
          }),
      );

      await expect(
        service.attachChecklistItemAttachment(
          'pt-1',
          'trabalho_altura_checklist',
          0,
          Buffer.from('fake'),
          'new.pdf',
          'application/pdf',
        ),
      ).rejects.toThrow('db down');

      expect(documentStorageService.deleteFile).not.toHaveBeenCalledWith(
        expect.objectContaining({ key: previousKey }),
      );
    });
  });

  describe('remoção de evidência fotográfica', () => {
    it('preserva a foto no storage se a gravação da remoção falhar', async () => {
      const photoKey = 'documents/company-1/pt-photos/photo.jpg';
      const photoRef = `gst:pt-photo:${Buffer.from(
        JSON.stringify({
          v: 1,
          kind: 'governed-storage',
          scope: 'evidence',
          fileKey: photoKey,
          originalName: 'photo.jpg',
          mimeType: 'image/jpeg',
          uploadedAt: new Date().toISOString(),
        }),
      ).toString('base64url')}`;
      const pt = {
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        fotos_evidencia: [
          {
            ref: photoRef,
            fase: 'antes',
            uploaded_at: new Date().toISOString(),
          },
        ],
      } as unknown as Pt;
      const managerSave = jest.fn().mockRejectedValue(new Error('db down'));
      ptsRepository.findOne.mockResolvedValue(pt);
      (
        ptsRepository as unknown as {
          manager: { transaction: jest.Mock };
        }
      ).manager.transaction.mockImplementationOnce(
        async (callback: (manager: unknown) => Promise<unknown>) =>
          callback({
            query: jest.fn().mockResolvedValue([pt]),
            getRepository: jest.fn((entity: unknown) =>
              entity === PtAccess
                ? { find: jest.fn().mockResolvedValue([]) }
                : {
                    create: jest.fn((input: Pt) => input),
                    save: managerSave,
                  },
            ),
          }),
      );

      await expect(
        service.removeEvidencePhoto('pt-1', 0, 'user-1'),
      ).rejects.toThrow('db down');

      expect(documentStorageService.deleteFile).not.toHaveBeenCalledWith(
        expect.objectContaining({ key: photoKey }),
      );
    });

    it('audita a remoção na mesma transação', async () => {
      const pt = {
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        fotos_evidencia: [
          {
            ref: 'referencia-legada',
            fase: 'antes',
            uploaded_at: new Date().toISOString(),
          },
        ],
      } as unknown as Pt;
      const manager = {
        query: jest.fn().mockResolvedValue([pt]),
        getRepository: jest.fn((entity: unknown) =>
          entity === PtAccess
            ? { find: jest.fn().mockResolvedValue([]) }
            : {
                create: jest.fn((input: Pt) => input),
                save: jest.fn((input: Pt) => Promise.resolve(input)),
              },
        ),
      };
      ptsRepository.findOne.mockResolvedValue(pt);
      (
        ptsRepository as unknown as {
          manager: { transaction: jest.Mock };
        }
      ).manager.transaction.mockImplementationOnce(
        async (callback: (manager: unknown) => Promise<unknown>) =>
          callback(manager),
      );

      await service.removeEvidencePhoto('pt-1', 0, 'user-1');

      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ entity: 'PT', entityId: 'pt-1' }),
        { manager },
      );
    });
  });

  describe('preservação de obra removida do catálogo', () => {
    it('update() mantém a obra removida já vinculada à PT sem revalidar o catálogo', async () => {
      const siteRepo = {
        findOne: jest.fn().mockResolvedValue({
          id: 'site-removed',
          company_id: 'company-1',
          deleted_at: new Date('2026-01-01T00:00:00.000Z'),
        }),
      };
      const prevImpl = getRepositoryMock.getMockImplementation();
      getRepositoryMock.mockImplementation((entity: unknown) =>
        entity === Site ? siteRepo : prevImpl?.(entity),
      );
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-removed',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        probability: 2,
        severity: 2,
        exposure: 2,
        residual_risk: 'LOW',
        control_evidence: false,
        executantes: [],
      } as unknown as Pt);

      const saved = await service.update('pt-1', {
        titulo: 'PT atualizada com obra removida',
        site_id: 'site-removed',
      });

      expect(saved.site_id).toBe('site-removed');
      expect(siteRepo.findOne).not.toHaveBeenCalled();
    });

    it('update() rejeita com 400 ao tentar mover a PT para obra removida do catálogo', async () => {
      const siteRepo = {
        findOne: jest.fn().mockResolvedValue({
          id: 'site-other-removed',
          company_id: 'company-1',
          deleted_at: new Date('2026-01-01T00:00:00.000Z'),
        }),
      };
      const prevImpl = getRepositoryMock.getMockImplementation();
      getRepositoryMock.mockImplementation((entity: unknown) =>
        entity === Site ? siteRepo : prevImpl?.(entity),
      );
      ptsRepository.findOne.mockResolvedValue({
        id: 'pt-1',
        company_id: 'company-1',
        site_id: 'site-1',
        status: PtStatus.PENDENTE,
        pdf_file_key: null,
        probability: 2,
        severity: 2,
        exposure: 2,
        residual_risk: 'LOW',
        control_evidence: false,
        executantes: [],
      } as unknown as Pt);

      await expect(
        service.update('pt-1', {
          site_id: 'site-other-removed',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('PET NR-33 (espaco_confinado = true)', () => {
    const buildPetChecklists = () => ({
      analise_risco_rapida_checklist:
        PT_CHECKLIST_CATALOG.analise_risco_rapida_checklist.map((def) => ({
          id: def.id,
          pergunta: def.pergunta,
          secao: def.secao,
          resposta:
            def.kind === 'hazard' || def.requiresCategoryOnYes ? 'Não' : 'Sim',
        })),
      recomendacoes_gerais_checklist:
        PT_CHECKLIST_CATALOG.recomendacoes_gerais_checklist.map((def) => ({
          id: def.id,
          pergunta: def.pergunta,
          resposta: 'Ciente' as const,
        })),
      trabalho_espaco_confinado_checklist:
        PT_CHECKLIST_CATALOG.trabalho_espaco_confinado_checklist.map((def) => ({
          id: def.id,
          pergunta: def.pergunta,
          resposta:
            def.id === 'espaco_vaporizado_ocorreu'
              ? ('Não' as const)
              : def.id === 'espaco_vaporizado_resfriado'
                ? ('Não aplicável' as const)
                : ('Sim' as const),
          ...(def.id === 'espaco_vaporizado_resfriado'
            ? { justificativa: 'Não foi vaporizado' }
            : {}),
        })),
    });

    const buildFutureDate = (hoursFromNow: number): string =>
      new Date(Date.now() + hoursFromNow * 3_600_000).toISOString();

    const buildValidPetEntity = (overrides: Partial<Pt> = {}): Pt => {
      const now = new Date();
      const inicio = new Date(now.getTime() - 10 * 60_000);
      const fim = new Date(now.getTime() + 6 * 3_600_000);
      return {
        id: 'pet-1',
        numero: 'PET-001',
        titulo: 'Limpeza de tanque TQ-01',
        company_id: 'company-1',
        site_id: 'site-1',
        responsavel_id: 'sup-1',
        status: PtStatus.PENDENTE,
        espaco_confinado: true,
        identificacao_espaco_confinado: 'Tanque TQ-01',
        objetivo_entrada: 'Inspeção interna e limpeza',
        data_hora_inicio: inicio,
        data_hora_fim: fim,
        residual_risk: 'MEDIUM',
        control_description:
          'Ventilação forçada contínua e bloqueio de energia',
        plano_resgate: 'Equipe com tripé e resgatador',
        contato_emergencia: 'Brigada ramal 193',
        supervisores_entrada: [
          {
            id: 'sup-1',
            nome: 'Carlos Supervisor',
            funcao: 'Supervisor NR-33',
          },
        ],
        vigias: [{ id: 'vig-1', nome: 'Bruno Vigia', funcao: 'Vigia' }],
        executantes: [
          { id: 'exec-1', nome: 'Marcos Executor', funcao: 'Caldeireiro' },
        ],
        medicoes_atmosfericas: [
          {
            id: 'med-init-1',
            tipo: 'inicial',
            hora: '08:00',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 0,
            h2s: 0,
            instrumento: 'Detector MX6',
            calibracao_valida_ate: '2099-12-31',
            medido_por_id: 'sup-1',
            responsavel: 'Carlos Supervisor',
            registrado_em: new Date(now.getTime() - 5 * 60_000).toISOString(),
          },
        ],
        prorrogacoes: [],
        fotos_evidencia: [],
        pdf_file_key: null,
        ...buildPetChecklists(),
        ...overrides,
      } as unknown as Pt;
    };

    const setupPetDependencies = (params?: {
      companyRules?: Record<string, unknown>;
      workerStatuses?: Array<Record<string, unknown>>;
      trainings?: Array<{
        user_id: string;
        nr_codigo: string;
        data_conclusao?: Date;
        data_vencimento: Date;
      }>;
      signatures?: Array<{ user_id: string }>;
    }) => {
      (companiesRepository.findOne as jest.Mock).mockResolvedValue({
        id: 'company-1',
        pt_approval_rules: {
          blockWorkerWithoutValidMedicalExam: false,
          ...(params?.companyRules ?? {}),
        },
      });
      (
        workerOperationalStatusService.getByUserIds as jest.Mock
      ).mockResolvedValue(
        params?.workerStatuses ?? [
          {
            userId: 'sup-1',
            user: { id: 'sup-1', nome: 'Carlos Supervisor' },
            medicalExam: {
              status: 'VALIDO',
              resultado: 'apto',
              data_vencimento: '2099-01-01',
            },
            trainings: { expiredBlocking: [] },
          },
          {
            userId: 'vig-1',
            user: { id: 'vig-1', nome: 'Bruno Vigia' },
            medicalExam: {
              status: 'VALIDO',
              resultado: 'apto',
              data_vencimento: '2099-01-01',
            },
            trainings: { expiredBlocking: [] },
          },
          {
            userId: 'exec-1',
            user: { id: 'exec-1', nome: 'Marcos Executor' },
            medicalExam: {
              status: 'VALIDO',
              resultado: 'apto',
              data_vencimento: '2099-01-01',
            },
            trainings: { expiredBlocking: [] },
          },
        ],
      );
      (signaturesService.findByDocument as jest.Mock).mockResolvedValue(
        params?.signatures ?? [
          { user_id: 'sup-1' },
          { user_id: 'vig-1' },
          { user_id: 'exec-1' },
        ],
      );
      const trainingList = params?.trainings ?? [
        {
          user_id: 'sup-1',
          nr_codigo: 'NR-33',
          data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
          data_vencimento: new Date('2099-01-01T00:00:00.000Z'),
        },
        {
          user_id: 'vig-1',
          nr_codigo: 'NR-33',
          data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
          data_vencimento: new Date('2099-01-01T00:00:00.000Z'),
        },
        {
          user_id: 'exec-1',
          nr_codigo: 'NR-33',
          data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
          data_vencimento: new Date('2099-01-01T00:00:00.000Z'),
        },
      ];
      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === Company) return companiesRepository;
        if (entity === Training) {
          return { find: jest.fn().mockResolvedValue(trainingList) };
        }
        if (entity === PtProrrogacao) {
          return {
            create: jest.fn((input: unknown) => input),
            save: jest.fn((input: unknown) =>
              Promise.resolve({ id: 'prorr-1', ...(input as object) }),
            ),
          };
        }
        if (entity === User) {
          return {
            ...defaultScopedRepository,
            findOne: jest.fn().mockResolvedValue({
              id: 'sup-1',
              nome: 'Carlos Supervisor',
            }),
          };
        }
        return defaultScopedRepository;
      });
    };

    it('rejeita afrouxamento dos limites NR-33 nas configurações da empresa e aceita valores mais restritivos', async () => {
      (companiesRepository.findOne as jest.Mock).mockResolvedValue({
        id: 'company-1',
        pt_approval_rules: {},
      });
      (companiesRepository.save as jest.Mock) = jest.fn((c: unknown) =>
        Promise.resolve(c),
      );

      await expect(
        service.updateApprovalRules({ petO2MinPercent: 18 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateApprovalRules({ petO2MaxPercent: 24 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateApprovalRules({ petMaxLelPercent: 12 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateApprovalRules({ petMaxCoPpm: 45 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateApprovalRules({ petMaxH2sPpm: 10 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.updateApprovalRules({ petJornadaHoras: 25 }),
      ).rejects.toThrow(BadRequestException);

      const saved = await service.updateApprovalRules({
        petJornadaHoras: 6,
        petValidadeMedicaoInicialMinutos: 15,
        petO2MinPercent: 20,
        petMaxCoPpm: 25,
      });
      expect(saved).toMatchObject({
        petJornadaHoras: 6,
        petValidadeMedicaoInicialMinutos: 15,
        petO2MinPercent: 20,
        petMaxCoPpm: 25,
      });
    });

    it('recusa criar PET sem identificação/objetivo, com janela acima da jornada ou com vigia repetido como executante', async () => {
      setupPetDependencies({ companyRules: { petJornadaHoras: 8 } });

      await expect(
        service.create({
          numero: 'PET-ERR-1',
          titulo: 'PET sem identificação',
          espaco_confinado: true,
          objetivo_entrada: 'Inspeção',
          data_hora_inicio: '2026-07-01T08:00:00.000Z',
          data_hora_fim: '2026-07-01T14:00:00.000Z',
          site_id: 'site-1',
          responsavel_id: 'sup-1',
          supervisores_entrada: ['sup-1'],
          vigias: ['vig-1'],
          executantes: ['exec-1'],
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create({
          numero: 'PET-ERR-2',
          titulo: 'PET janela 10h',
          espaco_confinado: true,
          identificacao_espaco_confinado: 'Tanque TQ-01',
          objetivo_entrada: 'Inspeção',
          data_hora_inicio: '2026-07-01T08:00:00.000Z',
          data_hora_fim: '2026-07-01T18:00:00.000Z',
          site_id: 'site-1',
          responsavel_id: 'sup-1',
          supervisores_entrada: ['sup-1'],
          vigias: ['vig-1'],
          executantes: ['exec-1'],
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create({
          numero: 'PET-ERR-3',
          titulo: 'PET vigia executante',
          espaco_confinado: true,
          identificacao_espaco_confinado: 'Tanque TQ-01',
          objetivo_entrada: 'Inspeção',
          data_hora_inicio: '2026-07-01T08:00:00.000Z',
          data_hora_fim: '2026-07-01T14:00:00.000Z',
          site_id: 'site-1',
          responsavel_id: 'sup-1',
          supervisores_entrada: ['sup-1'],
          vigias: ['vig-1'],
          executantes: ['vig-1'],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('controla acesso, carimbo de usuário e leituras fora do limite em appendAtmosphericReading', async () => {
      setupPetDependencies();
      ptsRepository.findOne.mockResolvedValue(
        buildValidPetEntity({ medicoes_atmosfericas: [] }),
      );

      await expect(
        service.appendAtmosphericReading(
          'pet-1',
          {
            tipo: 'inicial',
            hora: '08:00',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 0,
            h2s: 0,
            instrumento: 'MX6',
            calibracao_valida_ate: '2099-12-31',
          },
          'vig-1',
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.appendAtmosphericReading(
          'pet-1',
          {
            tipo: 'inicial',
            hora: '08:00',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 0,
            h2s: 0,
            instrumento: 'MX6',
            calibracao_valida_ate: '2020-01-01',
          },
          'sup-1',
        ),
      ).rejects.toThrow(BadRequestException);

      const savedInitial = await service.appendAtmosphericReading(
        'pet-1',
        {
          tipo: 'inicial',
          hora: '08:05',
          oxigenio: 18.5,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'MX6',
          calibracao_valida_ate: '2099-12-31',
          responsavel: 'Nome Forjado',
        },
        'sup-1',
      );
      expect(savedInitial.medicoes_atmosfericas?.[0]).toMatchObject({
        tipo: 'inicial',
        oxigenio: 18.5,
        medido_por_id: 'sup-1',
        responsavel: 'Carlos Supervisor',
      });

      ptsRepository.findOne.mockResolvedValue(
        buildValidPetEntity({ status: PtStatus.APROVADA }),
      );
      const savedDuringByVigia = await service.appendAtmosphericReading(
        'pet-1',
        {
          tipo: 'durante',
          hora: '10:00',
          oxigenio: 20.9,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'MX6',
          calibracao_valida_ate: '2099-12-31',
        },
        'vig-1',
        ['can_view_pt'],
      );
      expect(savedDuringByVigia.medicoes_atmosfericas).toHaveLength(2);

      await expect(
        service.appendAtmosphericReading(
          'pet-1',
          {
            tipo: 'durante',
            hora: '10:10',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 0,
            h2s: 0,
            instrumento: 'MX6',
            calibracao_valida_ate: '2099-12-31',
          },
          'exec-1',
          ['can_view_pt'],
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('exige ASO apto, treinamento NR-33 válido, medição inicial dentro do prazo e assinaturas sem expor nomes na PET', async () => {
      const expectApproveBlockedContaining = async (needle: string) => {
        let caught: unknown;
        try {
          await service.approve('pet-1', 'sup-1');
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(BadRequestException);
        const body = (caught as BadRequestException).getResponse() as {
          error?: string;
          details?: { reasons?: string[] };
        };
        expect(body.error).toBe('PT_APPROVAL_BLOCKED');
        const joined = (body.details?.reasons ?? []).join(' | ');
        expect(joined).toContain(needle);
        expect(joined).not.toContain('Carlos Supervisor');
        expect(joined).not.toContain('Bruno Vigia');
        expect(joined).not.toContain('Marcos Executor');
      };

      setupPetDependencies({
        workerStatuses: [
          {
            userId: 'sup-1',
            user: { id: 'sup-1', nome: 'Carlos Supervisor' },
            medicalExam: { status: 'VALIDO', resultado: 'inapto' },
            trainings: { expiredBlocking: [] },
          },
          {
            userId: 'vig-1',
            user: { id: 'vig-1', nome: 'Bruno Vigia' },
            medicalExam: {
              status: 'VALIDO',
              resultado: 'apto',
              data_vencimento: '2099-01-01',
            },
            trainings: { expiredBlocking: [] },
          },
          {
            userId: 'exec-1',
            user: { id: 'exec-1', nome: 'Marcos Executor' },
            medicalExam: {
              status: 'VALIDO',
              resultado: 'apto',
              data_vencimento: '2099-01-01',
            },
            trainings: { expiredBlocking: [] },
          },
        ],
      });
      ptsRepository.findOne.mockResolvedValue(buildValidPetEntity());
      await expectApproveBlockedContaining('ASO válido com resultado');

      setupPetDependencies({
        trainings: [
          {
            user_id: 'sup-1',
            nr_codigo: 'NR-33',
            data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
            data_vencimento: new Date('2099-01-01T00:00:00.000Z'),
          },
          {
            user_id: 'vig-1',
            nr_codigo: 'NR-33',
            data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
            data_vencimento: new Date(Date.now() - 48 * 3_600_000),
          },
        ],
      });
      ptsRepository.findOne.mockResolvedValue(buildValidPetEntity());
      await expectApproveBlockedContaining('treinamento NR-33 válido');

      setupPetDependencies({ signatures: [{ user_id: 'sup-1' }] });
      ptsRepository.findOne.mockResolvedValue(buildValidPetEntity());
      await expectApproveBlockedContaining('1 vigia sem assinatura');

      setupPetDependencies({
        companyRules: { petValidadeMedicaoInicialMinutos: 10 },
      });
      ptsRepository.findOne.mockResolvedValue(
        buildValidPetEntity({
          medicoes_atmosfericas: [
            {
              id: 'med-old',
              tipo: 'inicial',
              hora: '07:00',
              oxigenio: 20.9,
              inflamaveis_lel: 0,
              co: 0,
              h2s: 0,
              instrumento: 'MX6',
              calibracao_valida_ate: '2099-12-31',
              medido_por_id: 'sup-1',
              responsavel: 'Carlos Supervisor',
              registrado_em: new Date(Date.now() - 45 * 60_000).toISOString(),
            },
          ],
        }),
      );
      await expectApproveBlockedContaining('minutos antes da liberação');

      setupPetDependencies();
      ptsRepository.findOne.mockResolvedValue(buildValidPetEntity());
      const approved = await service.approve('pet-1', 'sup-1', 'Liberada');
      expect(approved.status).toBe(PtStatus.APROVADA);
    });

    it('prorroga PET aprovada apenas por supervisor com leitura recente e limite máximo de 24h', async () => {
      setupPetDependencies();
      const inicio = new Date(Date.now() - 3_600_000);
      const fimAtual = new Date(inicio.getTime() + 6 * 3_600_000);
      const approvedPet = buildValidPetEntity({
        status: PtStatus.APROVADA,
        data_hora_inicio: inicio,
        data_hora_fim: fimAtual,
      });
      ptsRepository.findOne.mockResolvedValue(approvedPet);

      const baseExtendDto = {
        nova_data_hora_fim: new Date(
          inicio.getTime() + 10 * 3_600_000,
        ).toISOString(),
        mesmas_atividades_e_riscos: true,
        intervalos_parada_retomada: '12:00 às 13:00',
        mesmos_trabalhadores_vigias_supervisores: true,
        continuidade_e_substituicoes: 'Mesma equipe',
        monitoramento_continuo_atmosfera: true,
        presenca_continua_vigia: true,
        medidas_prevencao_reavaliadas: true,
        nova_leitura: {
          hora: '14:00',
          oxigenio: 20.9,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'MX6',
          calibracao_valida_ate: '2099-12-31',
        },
      };

      await expect(
        service.extend('pet-1', 'vig-1', baseExtendDto),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.extend('pet-1', 'sup-1', {
          ...baseExtendDto,
          nova_data_hora_fim: buildFutureDate(30),
        }),
      ).rejects.toThrow(BadRequestException);

      const extended = await service.extend('pet-1', 'sup-1', baseExtendDto);
      expect(extended.prorrogacoes).toHaveLength(1);
      expect(extended.data_hora_fim).toEqual(
        new Date(baseExtendDto.nova_data_hora_fim),
      );

      // Recusa prorrogação se algum membro tiver NR-33 vencendo entre o fim atual e o novo fim.
      setupPetDependencies({
        trainings: [
          {
            user_id: 'sup-1',
            nr_codigo: 'NR-33',
            data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
            data_vencimento: new Date('2099-01-01T00:00:00.000Z'),
          },
          {
            user_id: 'vig-1',
            nr_codigo: 'NR-33',
            data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
            data_vencimento: new Date(Date.now() - 24 * 3_600_000),
          },
          {
            user_id: 'exec-1',
            nr_codigo: 'NR-33',
            data_conclusao: new Date('2025-12-01T00:00:00.000Z'),
            data_vencimento: new Date('2099-01-01T00:00:00.000Z'),
          },
        ],
      });
      await expect(
        service.extend('pet-1', 'sup-1', baseExtendDto),
      ).rejects.toThrow(BadRequestException);
    });

    it('exige supervisor e motivo NR-33 ao encerrar PET e restringe PDF final até Encerrada', async () => {
      setupPetDependencies();
      const approvedPet = buildValidPetEntity({ status: PtStatus.APROVADA });
      ptsRepository.findOne.mockResolvedValue(approvedPet);

      await expect(
        service.finalize('pet-1', 'vig-1', {
          condicao_area: 'Limpa e liberada',
          motivo_encerramento: 'Atividades concluídas',
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.finalize('pet-1', 'sup-1', {
          condicao_area: 'Limpa e liberada',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(service.generateFinalPdf('pet-1', 'sup-1')).rejects.toThrow(
        BadRequestException,
      );

      ptsRepository.findOne.mockResolvedValue(
        buildValidPetEntity({ status: PtStatus.EXPIRADA }),
      );
      const finalizedExpired = await service.finalize('pet-1', 'sup-1', {
        condicao_area: 'Isolada com pendências',
        motivo_encerramento: 'Condição não prevista',
      });
      expect(finalizedExpired.status).toBe(PtStatus.ENCERRADA);
      expect(finalizedExpired.motivo_encerramento).toBe(
        'Condição não prevista',
      );
    });

    it('configura orphanedRowAction = disable em PtProrrogacao->Pt e preserva prorrogações em extend/finalize mesmo com array desatualizado', async () => {
      const relation = getMetadataArgsStorage().relations.find(
        (rel) => rel.target === PtProrrogacao && rel.propertyName === 'pt',
      );
      expect(relation?.options?.orphanedRowAction).toBe('disable');

      setupPetDependencies();
      const inicio = new Date(Date.now() - 3_600_000);
      const fimAtual = new Date(inicio.getTime() + 6 * 3_600_000);
      const pet = buildValidPetEntity({
        status: PtStatus.APROVADA,
        data_hora_inicio: inicio,
        data_hora_fim: fimAtual,
        prorrogacoes: [],
      });
      ptsRepository.findOne.mockResolvedValue(pet);

      const extended = await service.extend('pet-1', 'sup-1', {
        nova_data_hora_fim: new Date(
          inicio.getTime() + 10 * 3_600_000,
        ).toISOString(),
        mesmas_atividades_e_riscos: true,
        intervalos_parada_retomada: '12:00 às 13:00',
        mesmos_trabalhadores_vigias_supervisores: true,
        continuidade_e_substituicoes: 'Mesma equipe',
        monitoramento_continuo_atmosfera: true,
        presenca_continua_vigia: true,
        medidas_prevencao_reavaliadas: true,
        nova_leitura: {
          hora: '14:00',
          oxigenio: 20.9,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'MX6',
          calibracao_valida_ate: '2099-12-31',
        },
      });
      expect(extended.prorrogacoes).toHaveLength(1);

      // Mesmo salvando em finalize() com prorrogacoes desatualizado ([]),
      // nenhuma remoção ou UPDATE nulo é tentado sobre PtProrrogacao.
      ptsRepository.findOne.mockResolvedValue(
        buildValidPetEntity({
          status: PtStatus.APROVADA,
          data_hora_inicio: inicio,
          data_hora_fim: extended.data_hora_fim,
          prorrogacoes: [],
        }),
      );
      const finalized = await service.finalize('pet-1', 'sup-1', {
        condicao_area: 'Limpa e liberada',
        motivo_encerramento: 'Atividades concluídas',
      });
      expect(finalized.status).toBe(PtStatus.ENCERRADA);
    });

    it('controla log de entradas e saídas do vigia (regras NR-33, correções, hora do servidor, fechamento e multi-tenant)', async () => {
      setupPetDependencies();
      const accessRows: PtAccess[] = [];
      let accessSeq = 0;
      const inicio = new Date(Date.now() - 3_600_000);
      const fim = new Date(Date.now() + 5 * 3_600_000);
      const baseApprovedPet = buildValidPetEntity({
        status: PtStatus.APROVADA,
        data_hora_inicio: inicio,
        data_hora_fim: fim,
      });

      const accessRepoMock = {
        find: jest.fn(() =>
          Promise.resolve(
            accessRows.map((row) => ({
              ...row,
              executante:
                row.executante_id === 'exec-1'
                  ? {
                      id: 'exec-1',
                      nome: 'Marcos Executor',
                      funcao: 'Soldador',
                    }
                  : null,
              registrado_por:
                row.registrado_por_id === 'vig-1'
                  ? { id: 'vig-1', nome: 'Bruno Vigia', funcao: 'Vigia' }
                  : {
                      id: 'sup-1',
                      nome: 'Carlos Supervisor',
                      funcao: 'Supervisor',
                    },
            })),
          ),
        ),
        create: jest.fn((input: Partial<PtAccess>) => input),
        save: jest.fn((input: Partial<PtAccess>) => {
          const persisted = {
            ...input,
            id: `acesso-${++accessSeq}`,
            registrado_em:
              input.registrado_em instanceof Date
                ? input.registrado_em
                : new Date(),
          } as PtAccess;
          accessRows.push(persisted);
          return Promise.resolve(persisted);
        }),
      };

      const baseImpl = getRepositoryMock.getMockImplementation();
      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === PtAccess) return accessRepoMock;
        return baseImpl ? baseImpl(entity) : defaultScopedRepository;
      });
      ptsRepository.findOne.mockImplementation((options?: unknown) => {
        const where = (options as { where?: { company_id?: string } })?.where;
        if (where?.company_id && where.company_id !== 'company-1') {
          return Promise.resolve(null);
        }
        return Promise.resolve({
          ...baseApprovedPet,
          acessos: [...accessRows],
        });
      });

      // Quem não é vigia nem supervisor da PET recebe 403
      await expect(
        service.recordAccessEvent(
          'pet-1',
          { tipo: 'entrada', executante_id: 'exec-1' },
          'exec-1',
        ),
      ).rejects.toThrow(ForbiddenException);

      // Trabalhador fora da PET recebe 400
      await expect(
        service.recordAccessEvent(
          'pet-1',
          { tipo: 'entrada', executante_id: 'outro-worker' },
          'vig-1',
        ),
      ).rejects.toThrow(BadRequestException);

      // Saída quando está fora é recusada
      await expect(
        service.recordAccessEvent(
          'pet-1',
          { tipo: 'saida', executante_id: 'exec-1' },
          'vig-1',
        ),
      ).rejects.toThrow(BadRequestException);

      // Vigia registra entrada -> headcount = 1 e carimbo do servidor recente
      const afterEntry = await service.recordAccessEvent(
        'pet-1',
        { tipo: 'entrada', executante_id: 'exec-1', observacao: 'Início' },
        'vig-1',
      );
      expect(afterEntry.resumo.headcount).toBe(1);
      expect(afterEntry.resumo.dentro).toHaveLength(1);
      expect(afterEntry.acessos[0].registrado_por_id).toBe('vig-1');
      expect(
        Math.abs(
          Date.now() - new Date(afterEntry.acessos[0].registrado_em).getTime(),
        ),
      ).toBeLessThan(15_000);

      // Entrar duas vezes é recusado
      await expect(
        service.recordAccessEvent(
          'pet-1',
          { tipo: 'entrada', executante_id: 'exec-1' },
          'vig-1',
        ),
      ).rejects.toThrow(BadRequestException);

      // Encerrar enquanto há gente dentro é recusado sem expor nomes
      let finalizeErr: unknown;
      try {
        await service.finalize('pet-1', 'sup-1', {
          condicao_area: 'Limpa e liberada',
          motivo_encerramento: 'Atividades concluídas',
        });
      } catch (err) {
        finalizeErr = err;
      }
      expect(finalizeErr).toBeInstanceOf(BadRequestException);
      expect((finalizeErr as Error).message).toContain(
        '1 trabalhador dentro do espaço confinado',
      );
      expect((finalizeErr as Error).message).not.toContain('Marcos Executor');

      // Supervisor não listado como vigia recebe 403 com orientação NR-33 33.3.3 g
      await expect(
        service.recordAccessEvent(
          'pet-1',
          { tipo: 'parada', motivo: 'Supervisor tentando registrar' },
          'sup-1',
        ),
      ).rejects.toThrow(/NR-33 33\.3\.3 g/);

      // Parada e retomada pelo vigia; abandono bloqueia retomada, anulação e cancelamento/encerramento com trabalhador dentro
      await service.recordAccessEvent(
        'pet-1',
        { tipo: 'parada', motivo: 'Intervalo' },
        'vig-1',
      );
      await service.recordAccessEvent('pet-1', { tipo: 'retomada' }, 'vig-1');
      await service.recordAccessEvent(
        'pet-1',
        { tipo: 'abandono', motivo: 'Alarme' },
        'vig-1',
      );
      await expect(
        service.recordAccessEvent(
          'pet-1',
          { tipo: 'entrada', executante_id: 'exec-1' },
          'vig-1',
        ),
      ).rejects.toThrow(/nova PET/i);
      await expect(
        service.recordAccessEvent('pet-1', { tipo: 'retomada' }, 'vig-1'),
      ).rejects.toThrow(/não pode ser retomada/i);

      // Cancelar (reject) com trabalhador dentro é recusado sem expor nomes
      let cancelErr: unknown;
      try {
        await service.reject('pet-1', 'sup-1', 'Cancelar emergência');
      } catch (err) {
        cancelErr = err;
      }
      expect(cancelErr).toBeInstanceOf(BadRequestException);
      expect((cancelErr as Error).message).toContain(
        '1 trabalhador dentro do espaço confinado',
      );
      expect((cancelErr as Error).message).toContain('antes de cancelar');
      expect((cancelErr as Error).message).not.toContain('Marcos Executor');

      // Saída durante abandono funciona e zera contagem
      const afterExit = await service.recordAccessEvent(
        'pet-1',
        { tipo: 'saida', executante_id: 'exec-1' },
        'vig-1',
      );
      expect(afterExit.resumo.headcount).toBe(0);

      // Correção anula a saída (evento continua armazenado) e trabalhador volta para dentro
      const corrSnapshot = await service.recordAccessEvent(
        'pet-1',
        {
          tipo: 'correcao',
          referencia_acesso_id: afterExit.acessos.at(-1)!.id,
          motivo: 'Saída digitada antes da subida',
        },
        'vig-1',
      );
      expect(corrSnapshot.resumo.headcount).toBe(1);
      expect(corrSnapshot.acessos.some((a) => a.tipo === 'correcao')).toBe(
        true,
      );

      // Registra saída real; encerramento após abandono recusa outro motivo e aceita "Condição não prevista"
      await service.recordAccessEvent(
        'pet-1',
        { tipo: 'saida', executante_id: 'exec-1' },
        'vig-1',
      );
      await expect(
        service.finalize('pet-1', 'sup-1', {
          condicao_area: 'Limpa e liberada',
          motivo_encerramento: 'Atividades concluídas',
        }),
      ).rejects.toThrow(/Condição não prevista/);

      const finalizedOk = await service.finalize('pet-1', 'sup-1', {
        condicao_area: 'Limpa e liberada',
        motivo_encerramento: 'Condição não prevista',
      });
      expect(finalizedOk.status).toBe(PtStatus.ENCERRADA);

      // Fora da janela de validade ou após expirar recusa novas entradas/paradas
      baseApprovedPet.status = PtStatus.EXPIRADA;
      baseApprovedPet.data_hora_fim = new Date(Date.now() - 60_000);
      await expect(
        service.recordAccessEvent(
          'pet-1',
          { tipo: 'parada', motivo: 'Fora do prazo' },
          'vig-1',
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.recordAccessEvent(
          'pet-1',
          { tipo: 'entrada', executante_id: 'exec-1' },
          'vig-1',
        ),
      ).rejects.toThrow(BadRequestException);

      // Outro tenant não vê nem registra acesso
      (tenantService.getTenantId as jest.Mock).mockReturnValue('company-other');
      (tenantService.getContext as jest.Mock).mockReturnValue({
        companyId: 'company-other',
        siteScope: 'all',
        isSuperAdmin: false,
      });
      await expect(service.getAccessLog('pet-1')).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        service.recordAccessEvent(
          'pet-1',
          { tipo: 'parada', motivo: 'Outro tenant' },
          'vig-1',
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('falha ruidosamente quando o repositório PtAccess não está disponível (sem fallback vazio)', async () => {
      setupPetDependencies();
      const baseImpl = getRepositoryMock.getMockImplementation();
      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === PtAccess) return {};
        return baseImpl ? baseImpl(entity) : defaultScopedRepository;
      });
      ptsRepository.findOne.mockResolvedValue(
        buildValidPetEntity({ status: PtStatus.APROVADA }),
      );
      await expect(service.findOne('pet-1')).rejects.toThrow();
    });

    it('permite cancelar PET com 0 trabalhadores dentro e PT comum permanece inalterada', async () => {
      setupPetDependencies();
      const emptyPet = buildValidPetEntity({
        status: PtStatus.APROVADA,
        data_hora_inicio: new Date(Date.now() - 3_600_000),
        data_hora_fim: new Date(Date.now() + 3_600_000),
      });
      ptsRepository.findOne.mockResolvedValue(emptyPet);
      const baseImpl = getRepositoryMock.getMockImplementation();
      getRepositoryMock.mockImplementation((entity: unknown) => {
        if (entity === PtAccess) {
          return { find: jest.fn().mockResolvedValue([]) };
        }
        return baseImpl ? baseImpl(entity) : defaultScopedRepository;
      });

      const canceledPet = await service.reject(
        'pet-1',
        'sup-1',
        'Cancelada sem ninguém dentro',
      );
      expect(canceledPet.status).toBe(PtStatus.CANCELADA);

      const ordinaryPt = {
        ...emptyPet,
        id: 'pt-comum-1',
        espaco_confinado: false,
      };
      ptsRepository.findOne.mockResolvedValue(ordinaryPt);
      const canceledOrdinary = await service.reject(
        'pt-comum-1',
        'sup-1',
        'Cancelamento comum',
      );
      expect(canceledOrdinary.status).toBe(PtStatus.CANCELADA);
    });

    it('PtAccess protege pt contra remoção em cascata com orphanedRowAction disable', () => {
      const relation = getMetadataArgsStorage().relations.find(
        (rel) => rel.target === PtAccess && rel.propertyName === 'pt',
      );
      expect(relation?.options?.orphanedRowAction).toBe('disable');
    });
  });
});
