import { DeepPartial, IsNull, Repository } from 'typeorm';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PhotographicReportsService } from './photographic-reports.service';
import {
  PhotographicReport,
  PhotographicReportStatus,
} from './entities/photographic-report.entity';
import { PhotographicReportDay } from './entities/photographic-report-day.entity';
import { PhotographicReportImage } from './entities/photographic-report-image.entity';
import {
  PhotographicReportExport,
  PhotographicReportExportType,
} from './entities/photographic-report-export.entity';
import { CreatePhotographicReportDto } from './dto/create-photographic-report.dto';
import { RequestContext } from '../../shared/middleware/request-context.middleware';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import type { StorageObjectOwner } from '../../shared/storage/storage-object-reference';

type ReportRepoMock = Pick<
  Repository<PhotographicReport>,
  'create' | 'save' | 'delete' | 'softDelete' | 'findOne' | 'createQueryBuilder'
>;
type DayRepoMock = Pick<
  Repository<PhotographicReportDay>,
  'create' | 'save' | 'findOne' | 'delete'
>;
type ImageRepoMock = Pick<
  Repository<PhotographicReportImage>,
  'save' | 'findOne' | 'find' | 'delete'
>;
type ExportRepoMock = Pick<Repository<PhotographicReportExport>, 'save'>;
type DeleteFileMock = jest.MockedFunction<DocumentStorageService['deleteFile']>;
type PhotographicReportResponse = Awaited<
  ReturnType<PhotographicReportsService['findOne']>
>;

describe('PhotographicReportsService', () => {
  const reportRepository: jest.Mocked<ReportRepoMock> = {
    create: jest.fn(),
    save: jest.fn(),
    delete: jest.fn(),
    softDelete: jest.fn(),
    findOne: jest.fn(),
    createQueryBuilder: jest.fn(),
  };
  const dayRepository: jest.Mocked<DayRepoMock> = {
    create: jest.fn(),
    save: jest.fn(),
    findOne: jest.fn(),
    delete: jest.fn(),
  };
  const imageRepository: jest.Mocked<ImageRepoMock> = {
    save: jest.fn(),
    findOne: jest.fn(),
    find: jest.fn(),
    delete: jest.fn(),
  };
  const exportRepository: jest.Mocked<ExportRepoMock> = {
    save: jest.fn(),
  };
  const tenantService = {
    getTenantId: jest.fn(() => 'company-1'),
  };
  const documentStorageService: Pick<
    DocumentStorageService,
    'referenceForExistingObject' | 'deleteFile'
  > = {
    referenceForExistingObject: jest.fn(
      (key: string, owner: StorageObjectOwner, purpose: string) => ({
        tenantId: 'company-1',
        key,
        owner,
        purpose,
        legacy: !key.startsWith('documents/company-1/'),
      }),
    ),
    deleteFile: jest.fn().mockResolvedValue(undefined) as DeleteFileMock,
  };
  const deleteFileMock = documentStorageService.deleteFile as DeleteFileMock;
  const documentGovernanceService = {
    removeFinalDocumentReference: jest.fn().mockResolvedValue(undefined),
  };
  const documentRegistryService = {
    findByDocument: jest.fn(),
  };
  const pdfService = {
    generateFromHtml: jest.fn(),
  };
  const aiAnalysisService = {
    analyzePhotographicReportImage: jest.fn(),
    summarizePhotographicReport: jest.fn(),
  };
  const fileInspectionService = {
    inspect: jest.fn(),
  };
  const publicValidationGrantService = {
    issueToken: jest.fn().mockResolvedValue('token-de-teste'),
  };
  const signaturesService = {
    findByDocument: jest.fn().mockResolvedValue([]),
  };
  const auditService = {
    log: jest.fn().mockResolvedValue(undefined),
  };

  let service: PhotographicReportsService;
  let reportQueryBuilder: {
    leftJoinAndSelect: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    orderBy: jest.Mock;
    skip: jest.Mock;
    take: jest.Mock;
    loadRelationCountAndMap: jest.Mock;
    getManyAndCount: jest.Mock;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    signaturesService.findByDocument.mockResolvedValue([]);
    (reportRepository as unknown as { manager?: unknown }).manager = undefined;
    dayRepository.findOne.mockResolvedValue(null);
    dayRepository.delete.mockResolvedValue({ affected: 0, raw: [] });
    imageRepository.find.mockResolvedValue([]);
    imageRepository.delete.mockResolvedValue({ affected: 0, raw: [] });
    reportQueryBuilder = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      loadRelationCountAndMap: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    reportRepository.createQueryBuilder.mockReturnValue(
      reportQueryBuilder as never,
    );
    service = new PhotographicReportsService(
      reportRepository as unknown as Repository<PhotographicReport>,
      dayRepository as unknown as Repository<PhotographicReportDay>,
      imageRepository as unknown as Repository<PhotographicReportImage>,
      exportRepository as unknown as Repository<PhotographicReportExport>,
      tenantService as never,
      documentStorageService as never,
      documentGovernanceService as never,
      documentRegistryService as never,
      pdfService as never,
      aiAnalysisService as never,
      fileInspectionService as never,
      { findOne: jest.fn().mockResolvedValue(null) } as never,
      publicValidationGrantService as never,
      signaturesService as never,
      { sendStoredDocument: jest.fn().mockResolvedValue(undefined) } as never,
      { add: jest.fn().mockResolvedValue(undefined) } as never,
      auditService as never,
    );
  });

  it('remove() apaga imagens do storage e soft-deleta relatório sem exportação', async () => {
    const report = {
      id: 'report-1',
      company_id: 'company-1',
      status: PhotographicReportStatus.RASCUNHO,
      deleted_at: null,
      images: [
        {
          id: 'image-a-1',
          image_url: 'companies/company-1/report-1/images/a.jpg',
        },
        {
          id: 'image-a-2',
          image_url: 'companies/company-1/report-1/images/a.jpg',
        },
        {
          id: 'image-b-1',
          image_url: 'companies/company-1/report-1/images/b.jpg',
        },
      ],
      exports: [],
    } as unknown as PhotographicReport;

    reportRepository.findOne.mockResolvedValue(report);
    reportRepository.softDelete.mockResolvedValue({
      affected: 1,
      raw: [],
      generatedMaps: [],
    });

    await service.remove('report-1');

    expect(reportRepository.findOne).toHaveBeenCalledWith({
      where: { id: 'report-1', company_id: 'company-1', deleted_at: IsNull() },
      relations: {
        days: true,
        images: { reportDay: true },
        exports: true,
      },
    });
    expect(
      documentStorageService.referenceForExistingObject,
    ).toHaveBeenCalledWith(
      'companies/company-1/report-1/images/a.jpg',
      {
        resourceType: 'photographic-report-image',
        resourceId: 'image-a-1',
      },
      'p1-document-storage-deleteFile',
    );
    expect(
      documentStorageService.referenceForExistingObject,
    ).toHaveBeenCalledWith(
      'companies/company-1/report-1/images/b.jpg',
      {
        resourceType: 'photographic-report-image',
        resourceId: 'image-b-1',
      },
      'p1-document-storage-deleteFile',
    );
    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'company-1',
        key: 'companies/company-1/report-1/images/a.jpg',
        purpose: 'p1-document-storage-deleteFile',
      }),
    );
    expect(documentStorageService.deleteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'company-1',
        key: 'companies/company-1/report-1/images/b.jpg',
        purpose: 'p1-document-storage-deleteFile',
      }),
    );
    expect(
      documentGovernanceService.removeFinalDocumentReference,
    ).toHaveBeenCalled();
    expect(reportRepository.softDelete).toHaveBeenCalledWith('report-1');
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'DELETE',
        entity: 'PhotographicReport',
        entityId: 'report-1',
        companyId: 'company-1',
      }),
    );
  });

  it('remove() preserva os arquivos quando a auditoria falha', async () => {
    reportRepository.findOne.mockResolvedValue({
      id: 'report-1',
      company_id: 'company-1',
      status: PhotographicReportStatus.RASCUNHO,
      deleted_at: null,
      images: [
        {
          id: 'image-a-1',
          image_url: 'companies/company-1/report-1/images/a.jpg',
        },
      ],
      exports: [],
    } as unknown as PhotographicReport);
    auditService.log.mockRejectedValueOnce(new Error('audit insert failed'));

    await expect(service.remove('report-1')).rejects.toThrow(
      'audit insert failed',
    );

    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it('removeImage() preserva o arquivo quando a auditoria falha', async () => {
    reportRepository.findOne.mockResolvedValue({
      id: 'report-1',
      company_id: 'company-1',
      status: PhotographicReportStatus.RASCUNHO,
      deleted_at: null,
      days: [],
      images: [],
      exports: [],
    } as unknown as PhotographicReport);
    imageRepository.findOne.mockResolvedValue({
      id: 'image-a-1',
      image_url: 'companies/company-1/report-1/images/a.jpg',
    } as unknown as PhotographicReportImage);
    Object.assign(imageRepository, {
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      find: jest.fn().mockResolvedValue([]),
    });
    auditService.log.mockRejectedValueOnce(new Error('audit insert failed'));

    await expect(service.removeImage('report-1', 'image-a-1')).rejects.toThrow(
      'audit insert failed',
    );

    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it.each([
    PhotographicReportStatus.FINALIZADO,
    PhotographicReportStatus.EXPORTADO,
  ])('não remove foto de relatório %s', async (status) => {
    const report = {
      id: 'report-1',
      company_id: 'company-1',
      status,
      deleted_at: null,
      days: [],
      images: [],
      exports: [],
    } as unknown as PhotographicReport;
    reportRepository.findOne.mockResolvedValue(report);
    imageRepository.findOne.mockResolvedValue({
      id: 'image-1',
      report_id: 'report-1',
      company_id: 'company-1',
      image_url: 'companies/company-1/report-1/images/image.jpg',
    } as unknown as PhotographicReportImage);

    await expect(
      service.removeImage('report-1', 'image-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(imageRepository.delete).not.toHaveBeenCalled();
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it.each([
    PhotographicReportStatus.FINALIZADO,
    PhotographicReportStatus.EXPORTADO,
  ])('não remove dia de relatório %s', async (status) => {
    reportRepository.findOne.mockResolvedValue({
      id: 'report-1',
      company_id: 'company-1',
      status,
      deleted_at: null,
      days: [],
      images: [],
      exports: [],
    } as unknown as PhotographicReport);
    dayRepository.findOne.mockResolvedValue({
      id: 'day-1',
      report_id: 'report-1',
      company_id: 'company-1',
    } as unknown as PhotographicReportDay);

    await expect(service.removeDay('report-1', 'day-1')).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(dayRepository.delete).not.toHaveBeenCalled();
  });

  it('bloqueia remoção de dias e fotos do relatório depois de uma assinatura', async () => {
    reportRepository.findOne.mockResolvedValue({
      id: 'report-1',
      company_id: 'company-1',
      status: PhotographicReportStatus.EM_EDICAO,
      deleted_at: null,
      days: [],
      images: [],
      exports: [],
    } as unknown as PhotographicReport);
    imageRepository.findOne.mockResolvedValue({
      id: 'image-1',
      report_id: 'report-1',
      company_id: 'company-1',
      image_url: 'companies/company-1/report-1/images/image.jpg',
    } as unknown as PhotographicReportImage);
    dayRepository.findOne.mockResolvedValue({
      id: 'day-1',
      report_id: 'report-1',
      company_id: 'company-1',
    } as unknown as PhotographicReportDay);
    signaturesService.findByDocument.mockResolvedValue([{ id: 'sig-1' }]);

    await expect(service.removeImage('report-1', 'image-1')).rejects.toThrow(
      'Relatório assinado não pode ser alterado',
    );
    await expect(service.removeDay('report-1', 'day-1')).rejects.toThrow(
      'Relatório assinado não pode ser alterado',
    );

    expect(imageRepository.delete).not.toHaveBeenCalled();
    expect(dayRepository.delete).not.toHaveBeenCalled();
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
  });

  it('bloqueia remove() quando o relatório já tem exportação final', async () => {
    const report = {
      id: 'report-1',
      company_id: 'company-1',
      status: PhotographicReportStatus.EXPORTADO,
      deleted_at: null,
      images: [],
      exports: [{ file_url: 'companies/company-1/report-1/exports/r1.pdf' }],
    } as unknown as PhotographicReport;

    reportRepository.findOne.mockResolvedValue(report);

    await expect(service.remove('report-1')).rejects.toThrow(
      BadRequestException,
    );
    expect(documentStorageService.deleteFile).not.toHaveBeenCalled();
    expect(reportRepository.softDelete).not.toHaveBeenCalled();
  });

  it('update() bloqueia transição direta de status fora dos fluxos dedicados', async () => {
    reportRepository.findOne.mockResolvedValue({
      id: 'report-1',
      status: PhotographicReportStatus.RASCUNHO,
      company_id: 'company-1',
      deleted_at: null,
      days: [],
      images: [],
      exports: [],
    } as unknown as PhotographicReport);

    await expect(
      service.update('report-1', {
        status: PhotographicReportStatus.FINALIZADO,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(reportRepository.save).not.toHaveBeenCalled();
  });

  it('bloqueia atualização do relatório depois de uma assinatura registrada', async () => {
    const report = {
      id: 'report-1',
      company_id: 'company-1',
      client_name: 'Cliente sintético',
      project_name: 'Obra sintética',
      activity_type: 'Inspeção',
      start_date: '2026-12-06',
      responsible_name: 'Responsável sintético',
      contractor_company: 'Empresa sintética',
      status: PhotographicReportStatus.EM_EDICAO,
      created_at: new Date('2026-12-06T12:00:00.000Z'),
      updated_at: new Date('2026-12-06T12:00:00.000Z'),
      deleted_at: null,
      days: [],
      images: [],
      exports: [],
    } as unknown as PhotographicReport;
    reportRepository.findOne.mockResolvedValue(report);
    signaturesService.findByDocument.mockResolvedValue([{ id: 'sig-1' }]);

    await expect(
      service.update('report-1', { location: 'Local alterado' }),
    ).rejects.toThrow('Relatório assinado não pode ser alterado');

    expect(reportRepository.save).not.toHaveBeenCalled();
  });

  it('bloqueia exclusão do relatório depois de uma assinatura registrada', async () => {
    reportRepository.findOne.mockResolvedValue({
      id: 'report-1',
      company_id: 'company-1',
      status: PhotographicReportStatus.RASCUNHO,
      deleted_at: null,
      images: [],
      exports: [],
    } as unknown as PhotographicReport);
    signaturesService.findByDocument.mockResolvedValue([{ id: 'sig-1' }]);

    await expect(service.remove('report-1')).rejects.toThrow(
      'Relatório assinado não pode ser alterado',
    );

    expect(reportRepository.softDelete).not.toHaveBeenCalled();
  });

  it('serializa duas mutações concorrentes pelo lock pessimista do relatório', async () => {
    let firstTransactionActive = false;
    let releaseFirst!: () => void;
    let firstEntered!: () => void;
    const firstEnteredPromise = new Promise<void>((resolve) => {
      firstEntered = resolve;
    });
    const report = {
      id: 'report-1',
      company_id: 'company-1',
      status: PhotographicReportStatus.AGUARDANDO_ANALISE,
      deleted_at: null,
      days: [],
      images: [],
      exports: [],
    } as unknown as PhotographicReport;
    const transactionReportRepository = {
      findOne: jest.fn().mockResolvedValue(report),
    };

    (reportRepository as unknown as { manager: unknown }).manager = {
      transaction: jest.fn(async (callback: (manager: unknown) => unknown) => {
        if (firstTransactionActive) {
          const error = new Error('row lock unavailable') as Error & {
            code?: string;
          };
          error.code = '55P03';
          throw error;
        }
        firstTransactionActive = true;
        try {
          return await callback({
            getRepository: () => transactionReportRepository,
          });
        } finally {
          firstTransactionActive = false;
        }
      }),
    };
    transactionReportRepository.findOne.mockImplementationOnce(async () => {
      firstEntered();
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      return report;
    });

    const privateService = service as unknown as {
      withReportMutationLock: (
        reportId: string,
        companyId: string,
        audit: { action: string; event: string },
        apply: (
          report: PhotographicReport,
          manager: unknown,
        ) => Promise<unknown>,
      ) => Promise<unknown>;
    };
    const audit = { action: 'UPDATE', event: 'teste' };
    const firstMutation = privateService.withReportMutationLock(
      'report-1',
      'company-1',
      audit,
      () => Promise.resolve('first'),
    );
    await firstEnteredPromise;

    await expect(
      privateService.withReportMutationLock(
        'report-1',
        'company-1',
        audit,
        () => Promise.resolve('second'),
      ),
    ).rejects.toThrow('Outra operação está finalizando');

    releaseFirst();
    await expect(firstMutation).resolves.toBe('first');
    expect(transactionReportRepository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        lock: { mode: 'for_no_key_update', onLocked: 'nowait' },
      }),
    );
  });

  describe('create()', () => {
    const reportDraft = {
      id: 'report-1',
      company_id: 'company-1',
      start_date: '2026-05-16',
      deleted_at: null,
      created_at: new Date('2026-05-16T10:00:00.000Z'),
      updated_at: new Date('2026-05-16T10:00:00.000Z'),
      days: [],
      images: [],
      exports: [],
      status: PhotographicReportStatus.RASCUNHO,
    } as unknown as PhotographicReport;

    const createDto = {
      client_name: 'Cliente X',
      project_name: 'Obra Y',
      activity_type: 'Inspecao visual',
      start_date: '2026-05-16',
      start_time: '08:00',
      end_time: '17:00',
      responsible_name: 'TST',
      contractor_company: 'Prestadora Z',
      created_by: 'forged-user',
    } as unknown as CreatePhotographicReportDto;

    /** Transação de teste que registra a ordem das gravações e o desfecho. */
    const useTransaction = (options?: { failDaySave?: Error }) => {
      const events: string[] = [];
      const reportSave = jest.fn((entity: PhotographicReport) => {
        events.push('report');
        return Promise.resolve({ ...reportDraft, ...entity });
      });
      const daySave = jest.fn(() => {
        events.push('day');
        return options?.failDaySave
          ? Promise.reject(options.failDaySave)
          : Promise.resolve({ id: 'day-1' });
      });
      const innerManager = {
        getRepository: (entity: unknown) =>
          entity === PhotographicReport
            ? { save: reportSave }
            : {
                create: (input: DeepPartial<PhotographicReportDay>) => input,
                save: daySave,
              },
      };
      (reportRepository as unknown as { manager: unknown }).manager = {
        transaction: jest.fn(
          async (callback: (manager: unknown) => Promise<unknown>) => {
            try {
              const result = await callback(innerManager);
              events.push('commit');
              return result;
            } catch (error) {
              events.push('rollback');
              throw error;
            }
          },
        ),
      };
      auditService.log.mockImplementation(() => {
        events.push('audit');
        return Promise.resolve(undefined);
      });
      return { events, daySave };
    };

    beforeEach(() => {
      reportRepository.create.mockImplementation(
        (input: DeepPartial<PhotographicReport>) =>
          ({ ...reportDraft, ...input }) as PhotographicReport,
      );
      reportRepository.findOne.mockResolvedValue(reportDraft);
    });

    it('usa apenas o usuário autenticado como created_by', async () => {
      useTransaction();
      jest.spyOn(RequestContext, 'getUserId').mockReturnValue('auth-user-1');

      await service.create(createDto);

      const payload = reportRepository.create.mock.calls[0]?.[0];
      expect(payload).toBeDefined();
      expect(payload?.created_by).toBe('auth-user-1');
      expect(payload?.created_by).not.toBe('forged-user');
    });

    it('grava o relatório e o dia inicial na mesma transação', async () => {
      const { events } = useTransaction();

      await service.create(createDto);

      expect(events).toEqual(['report', 'day', 'audit', 'commit']);
    });

    it('desfaz o relatório quando o dia inicial não pode ser gravado', async () => {
      const { events } = useTransaction({
        failDaySave: new Error('day insert failed'),
      });

      await expect(service.create(createDto)).rejects.toThrow(
        'day insert failed',
      );

      expect(events).toEqual(['report', 'day', 'rollback']);
      expect(reportRepository.findOne).not.toHaveBeenCalled();
    });
  });

  it('findPaginated rejeita search inválido em vez de estourar 500', async () => {
    await expect(
      service.findPaginated({
        page: 1,
        limit: 10,
        search: ['forged'] as unknown as string,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(reportQueryBuilder.getManyAndCount).not.toHaveBeenCalled();
  });

  describe('updateImage', () => {
    /**
     * Monta o mínimo para exercitar updateImage: um relatório com uma imagem,
     * ambos resolvidos pelos mocks de repositório.
     */
    function arrangeImage(
      overrides: Partial<PhotographicReportImage> = {},
    ): PhotographicReportImage {
      const image = {
        id: 'image-1',
        company_id: 'company-1',
        report_id: 'report-1',
        report_day_id: null,
        image_url: 'key/foto.jpg',
        image_order: 1,
        manual_caption: null,
        ai_title: null,
        ai_description: null,
        ai_positive_points: null,
        ai_technical_assessment: null,
        ai_condition_classification: null,
        ai_recommendations: null,
        photo_conditions: null,
        is_nonconformity: false,
        recommended_action: null,
        action_deadline: null,
        action_responsible: null,
        created_at: new Date('2026-08-08T10:00:00.000Z'),
        updated_at: new Date('2026-08-08T10:00:00.000Z'),
        ...overrides,
      } as unknown as PhotographicReportImage;

      const report = {
        id: 'report-1',
        company_id: 'company-1',
        status: PhotographicReportStatus.AGUARDANDO_ANALISE,
        days: [],
        images: [image],
        exports: [],
      } as unknown as PhotographicReport;

      reportRepository.findOne.mockResolvedValue(report);
      // updateImage resolve a foto por imageRepository.findOne, não pela
      // coleção carregada no relatório.
      imageRepository.findOne.mockResolvedValue(image);
      imageRepository.save.mockImplementation((entity) =>
        Promise.resolve(entity as PhotographicReportImage),
      );
      reportRepository.save.mockImplementation((entity) =>
        Promise.resolve(entity as PhotographicReport),
      );
      deleteFileMock.mockResolvedValue(undefined);

      return image;
    }

    /**
     * REGRESSÃO: `photo_conditions` era declarado no DTO, devolvido pelo
     * mapeamento e enviado pelo PhotoCard, mas não tinha branch de escrita em
     * updateImage — todo checkbox marcado era descartado em silêncio. Este
     * teste é a trava contra a recorrência.
     */
    it('persiste photo_conditions em vez de descartar', async () => {
      const image = arrangeImage();

      await service.updateImage('report-1', 'image-1', {
        photo_conditions: [
          'EPIs em uso pelos trabalhadores',
          'Área devidamente sinalizada',
        ],
      });

      expect(image.photo_conditions).toEqual([
        'EPIs em uso pelos trabalhadores',
        'Área devidamente sinalizada',
      ]);
      expect(imageRepository.save).toHaveBeenCalledWith(image);
    });

    it('bloqueia edição de foto depois de uma assinatura registrada', async () => {
      arrangeImage();
      signaturesService.findByDocument.mockResolvedValue([{ id: 'sig-1' }]);

      await expect(
        service.updateImage('report-1', 'image-1', {
          manual_caption: 'legenda alterada',
        }),
      ).rejects.toThrow('Relatório assinado não pode ser alterado');

      expect(imageRepository.save).not.toHaveBeenCalled();
    });

    it('não toca photo_conditions quando o campo não vem no payload', async () => {
      const image = arrangeImage({
        photo_conditions: ['Risco identificado na imagem'],
      });

      await service.updateImage('report-1', 'image-1', {
        manual_caption: 'nova legenda',
      });

      expect(image.photo_conditions).toEqual(['Risco identificado na imagem']);
    });

    it('persiste a marcação de não conformidade com ação, prazo e responsável', async () => {
      const image = arrangeImage();

      await service.updateImage('report-1', 'image-1', {
        is_nonconformity: true,
        recommended_action: 'Instalar barreira rígida no corredor.',
        action_deadline: '2026-09-01',
        action_responsible: 'Equipe de manutenção',
      });

      expect(image.is_nonconformity).toBe(true);
      expect(image.recommended_action).toBe(
        'Instalar barreira rígida no corredor.',
      );
      expect(image.action_deadline).toBe('2026-09-01');
      expect(image.action_responsible).toBe('Equipe de manutenção');
    });

    it('permite desmarcar a não conformidade sem reenviar a ação', async () => {
      const image = arrangeImage({
        is_nonconformity: true,
        recommended_action: 'Ação anterior',
      });

      await service.updateImage('report-1', 'image-1', {
        is_nonconformity: false,
      });

      expect(image.is_nonconformity).toBe(false);
      // A ação permanece: os campos são independentes de propósito.
      expect(image.recommended_action).toBe('Ação anterior');
    });
  });

  describe('normalização de NRs', () => {
    // `normalizeApplicableNrs` é privado; o cast dá acesso ao método sem
    // afrouxar a visibilidade na produção.
    type NrNormalizer = (
      values?: Array<string | null | undefined> | null,
    ) => string[] | null;

    function getNormalizer(): NrNormalizer {
      const withPrivate = service as unknown as {
        normalizeApplicableNrs: NrNormalizer;
      };
      return withPrivate.normalizeApplicableNrs.bind(service) as NrNormalizer;
    }

    it('descarta NR desconhecida em vez de rejeitar o relatório inteiro', () => {
      expect(getNormalizer()(['NR-35', 'NR-999', 'NR-06'])).toEqual([
        'NR-35',
        'NR-06',
      ]);
    });

    it('remove duplicatas e normaliza para maiúsculas', () => {
      expect(getNormalizer()(['nr-35', 'NR-35', ' NR-06 '])).toEqual([
        'NR-35',
        'NR-06',
      ]);
    });

    it('devolve null quando nenhuma NR sobrevive à filtragem', () => {
      expect(getNormalizer()(['NR-999', 'inexistente'])).toBeNull();
    });

    it('devolve null para lista vazia ou ausente', () => {
      expect(getNormalizer()([])).toBeNull();
      expect(getNormalizer()(null)).toBeNull();
      expect(getNormalizer()(undefined)).toBeNull();
    });
  });

  describe('exportPdf()', () => {
    it('emite o PDF oficial após exportação Word sem reabrir o relatório', async () => {
      const updatedAt = new Date('2026-12-04T12:00:00.000Z');
      const image = { id: 'image-1', updated_at: updatedAt };
      const wordExport = {
        id: 'word-export-1',
        export_type: PhotographicReportExportType.WORD,
        file_url: 'documents/company-1/report-1/word.docx',
      };
      const report = {
        id: 'report-1',
        company_id: 'company-1',
        client_name: 'Cliente sintético',
        project_name: 'Obra sintética',
        activity_type: 'Inspeção',
        start_date: '2026-12-04',
        end_date: null,
        status: PhotographicReportStatus.EXPORTADO,
        updated_at: updatedAt,
        days: [],
        images: [image],
        exports: [wordExport],
        final_pdf_hash_sha256: null,
        pdf_generated_at: null,
      };
      const lockedReport = {
        ...report,
        pdf_file_key: null,
      } as unknown as PhotographicReport;
      const pdfBuffer = Buffer.from('synthetic official pdf');

      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue(report as unknown as PhotographicReportResponse);
      reportRepository.findOne.mockResolvedValue(lockedReport);
      jest
        .spyOn(
          service as unknown as {
            buildPdfBuffer: (value: unknown) => Promise<Buffer>;
          },
          'buildPdfBuffer',
        )
        .mockResolvedValue(pdfBuffer);

      Object.assign(documentStorageService, {
        generateDocumentKey: jest
          .fn()
          .mockReturnValue(
            'documents/company-1/photographic-report/report-1/final.pdf',
          ),
        createReference: jest.fn((reference: unknown) => reference),
        uploadFileWithCapability: jest.fn().mockResolvedValue({}),
      });
      const registerFinalDocument = jest.fn().mockResolvedValue(undefined);
      Object.assign(documentGovernanceService, { registerFinalDocument });
      const updateReport = jest.fn().mockResolvedValue({ affected: 1 });
      Object.assign(reportRepository, { update: updateReport });
      Object.assign(exportRepository, {
        create: jest.fn((entity: unknown) => entity),
      });
      exportRepository.save.mockResolvedValue({} as PhotographicReportExport);

      await expect(service.exportPdf('report-1')).resolves.toMatchObject({
        buffer: pdfBuffer,
      });
      expect(registerFinalDocument).toHaveBeenCalledTimes(1);
      expect(updateReport).toHaveBeenCalledWith(
        { id: 'report-1', company_id: 'company-1' },
        { status: PhotographicReportStatus.EXPORTADO },
      );
    });

    it('reusa os bytes do PDF oficial armazenado em vez de renderizá-lo novamente', async () => {
      const report = {
        id: 'report-1',
        company_id: 'company-1',
        status: PhotographicReportStatus.EXPORTADO,
        images: [{ id: 'image-1' }],
        exports: [
          {
            id: 'pdf-export-1',
            export_type: PhotographicReportExportType.PDF,
            file_url: 'documents/company-1/report-1/final.pdf',
          },
        ],
        final_pdf_hash_sha256: 'synthetic-hash',
        pdf_generated_at: '2026-12-04T12:00:00.000Z',
      };
      const storedBuffer = Buffer.from('stored official pdf');

      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue(report as unknown as PhotographicReportResponse);
      const downloadSpy = jest
        .spyOn(service, 'downloadExport')
        .mockResolvedValue({
          buffer: storedBuffer,
          fileName: 'official.pdf',
          mimeType: 'application/pdf',
        });
      const buildPdfSpy = jest.spyOn(
        service as unknown as {
          buildPdfBuffer: (value: unknown) => Promise<Buffer>;
        },
        'buildPdfBuffer',
      );

      await expect(service.exportPdf('report-1')).resolves.toEqual({
        buffer: storedBuffer,
        fileName: 'official.pdf',
      });
      expect(downloadSpy).toHaveBeenCalledWith('report-1', 'pdf-export-1');
      expect(buildPdfSpy).not.toHaveBeenCalled();
    });

    it('falha antes de armazenar o PDF oficial quando a origem pública não está configurada', async () => {
      const previous = {
        frontend: process.env.FRONTEND_URL,
        nextPublic: process.env.NEXT_PUBLIC_APP_URL,
        app: process.env.APP_URL,
      };
      delete process.env.FRONTEND_URL;
      delete process.env.NEXT_PUBLIC_APP_URL;
      delete process.env.APP_URL;

      try {
        await expect(
          (
            service as unknown as {
              buildPublicValidationPresentation: (
                report: { id: string; company_id: string },
                code: string,
              ) => Promise<unknown>;
            }
          ).buildPublicValidationPresentation(
            { id: 'report-1', company_id: 'company-1' },
            'RFP-2026-0001',
          ),
        ).rejects.toThrow(/origem pública/i);
        expect(publicValidationGrantService.issueToken).not.toHaveBeenCalled();
      } finally {
        if (previous.frontend === undefined) delete process.env.FRONTEND_URL;
        else process.env.FRONTEND_URL = previous.frontend;
        if (previous.nextPublic === undefined)
          delete process.env.NEXT_PUBLIC_APP_URL;
        else process.env.NEXT_PUBLIC_APP_URL = previous.nextPublic;
        if (previous.app === undefined) delete process.env.APP_URL;
        else process.env.APP_URL = previous.app;
      }
    });
  });
});
