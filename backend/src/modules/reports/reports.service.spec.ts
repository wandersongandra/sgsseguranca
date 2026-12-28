import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReportsService } from './reports.service';

describe('ReportsService monthly report rendering', () => {
  let service: ReportsService;
  type ReportsServiceArgs = ConstructorParameters<typeof ReportsService>;

  beforeEach(() => {
    service = new ReportsService(
      {} as ReportsServiceArgs[0],
      {} as ReportsServiceArgs[1],
      {} as ReportsServiceArgs[2],
      {} as ReportsServiceArgs[3],
      {} as ReportsServiceArgs[4],
      {} as ReportsServiceArgs[5],
      {} as ReportsServiceArgs[6],
      {} as ReportsServiceArgs[7],
      {} as ReportsServiceArgs[8],
      {} as ReportsServiceArgs[9],
      {} as ReportsServiceArgs[10],
      { getTenantId: jest.fn() } as unknown as ReportsServiceArgs[11],
      {
        issueToken: jest.fn().mockResolvedValue('token-mock'),
      } as unknown as ReportsServiceArgs[12],
      { findOne: jest.fn() } as unknown as ReportsServiceArgs[13],
    );
  });

  it('renders explicit company metadata and preserves long analysis text', () => {
    const longAnalysis = new Array(120)
      .fill(
        'A analise mensal manteve foco em governanca, documentacao e capacitacao.',
      )
      .join(' ');

    const html = (
      service as unknown as {
        buildMonthlyReportHtml: (data: {
          companyName: string;
          month: number;
          year: number;
          estatisticas: Record<string, number>;
          analise_gandra: string;
        }) => string;
      }
    ).buildMonthlyReportHtml({
      companyName: 'Empresa Teste LTDA',
      month: 3,
      year: 2026,
      estatisticas: {
        aprs_count: 4,
        pts_count: 3,
        dds_count: 5,
        checklists_count: 8,
        trainings_count: 2,
        epis_expired_count: 0,
      },
      analise_gandra: longAnalysis,
    });

    expect(html).toContain('Empresa');
    expect(html).toContain('Empresa Teste LTDA');
    expect(html).toContain(longAnalysis);
    expect(html).toContain('overflow-wrap: anywhere');
  });

  it('reserva a margem do rodapé nos shells mensal oficial e de fallback', () => {
    const internals = service as unknown as {
      monthlyReportTemplate: string;
      buildFallbackMonthlyTemplate: () => string;
    };

    expect(internals.monthlyReportTemplate).toContain('margin: 12mm 15mm 18mm');
    expect(internals.buildFallbackMonthlyTemplate()).toContain(
      'margin: 12mm 15mm 18mm',
    );
    expect(internals.monthlyReportTemplate).not.toContain(
      '<footer class="page-footer">',
    );
    expect(internals.buildFallbackMonthlyTemplate()).not.toContain(
      '<div class="footer">',
    );
  });

  it('empacota o template mensal oficial no caminho resolvido em dist', () => {
    const internals = service as unknown as { monthlyReportTemplate: string };
    const config = JSON.parse(
      readFileSync(resolve(__dirname, '../../../nest-cli.json'), 'utf8'),
    ) as { compilerOptions?: { assets?: string[] } };

    expect(config.compilerOptions?.assets).toContain(
      'modules/reports/templates/**/*',
    );
    expect(internals.monthlyReportTemplate).toContain(
      'Indicadores consolidados do período',
    );
  });

  it('escapes dynamic monthly report content before injecting html', () => {
    const html = (
      service as unknown as {
        buildMonthlyReportHtml: (data: {
          companyName: string;
          month: number;
          year: number;
          estatisticas: Record<string, number>;
          analise_gandra: string;
        }) => string;
      }
    ).buildMonthlyReportHtml({
      companyName: 'Empresa <Teste>',
      month: 3,
      year: 2026,
      estatisticas: {
        aprs_count: 0,
        pts_count: 0,
        dds_count: 0,
        checklists_count: 0,
        trainings_count: 0,
        epis_expired_count: 0,
      },
      analise_gandra: '<script>alert(1)</script>',
    });

    expect(html).toContain('Empresa &lt;Teste&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('tone-danger');
  });

  it('builds a puppeteer footer template with server-side page counters', () => {
    const footerTemplate = (
      service as unknown as {
        buildMonthlyReportFooterTemplate: (companyName: string) => string;
      }
    ).buildMonthlyReportFooterTemplate('Empresa <Teste>');

    expect(footerTemplate).toContain('Empresa &lt;Teste&gt;');
    expect(footerTemplate).toContain('Documento confidencial');
    expect(footerTemplate).toContain('pageNumber');
    expect(footerTemplate).toContain('totalPages');
  });

  it('prints the same validation URL that the QR encodes, token included', async () => {
    const previousOrigin = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://sgs.test.invalid/base';

    try {
      const internals = service as unknown as {
        buildMonthlyReportValidationMarkup: (report: {
          id: string;
          company_id: string;
          ano: number;
          mes: number;
        }) => Promise<string>;
        publicValidationGrantService: {
          issueToken: jest.Mock;
        };
      };
      const markup = await internals.buildMonthlyReportValidationMarkup({
        id: '12345678-1234-4234-8234-123456789012',
        company_id: 'company-synthetic',
        ano: 2026,
        mes: 12,
      });

      expect(markup).toContain('data:image/png;base64,');
      expect(markup).toContain('RPT-2026-12-12345678');
      // The public endpoint rejects a code without its token, so the printed
      // URL must carry it, exactly like the URL inside the QR.
      expect(markup).toContain(
        'https://sgs.test.invalid/validar/RPT-2026-12-12345678?token=token-mock',
      );
      expect(
        internals.publicValidationGrantService.issueToken,
      ).toHaveBeenCalledWith({
        code: 'RPT-2026-12-12345678',
        companyId: 'company-synthetic',
        documentId: '12345678-1234-4234-8234-123456789012',
        portal: 'report_public_validation',
        expiresInSeconds: 2_592_000,
      });
    } finally {
      if (previousOrigin === undefined) {
        delete process.env.FRONTEND_URL;
      } else {
        process.env.FRONTEND_URL = previousOrigin;
      }
    }
  });

  it('throws clear error before storing when public app origin is missing', async () => {
    const previous = {
      frontend: process.env.FRONTEND_URL,
      nextPublic: process.env.NEXT_PUBLIC_APP_URL,
      app: process.env.APP_URL,
    };
    delete process.env.FRONTEND_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;

    try {
      const internals = service as unknown as {
        buildMonthlyReportValidationMarkup: (report: {
          id: string;
          company_id: string;
          ano: number;
          mes: number;
        }) => Promise<string>;
      };

      await expect(
        internals.buildMonthlyReportValidationMarkup({
          id: '12345678-1234-4234-8234-123456789012',
          company_id: 'company-synthetic',
          ano: 2026,
          mes: 12,
        }),
      ).rejects.toThrow(/origem pública/i);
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

  it('renders the validation block in the official monthly template', () => {
    const validationMarkup =
      '<div class="validation-inline">Código sintético</div>';
    const html = (
      service as unknown as {
        buildMonthlyReportHtml: (data: {
          companyName: string;
          month: number;
          year: number;
          estatisticas: Record<string, number>;
          analise_gandra: string;
          validationMarkup: string;
        }) => string;
      }
    ).buildMonthlyReportHtml({
      companyName: 'Empresa Teste LTDA',
      month: 3,
      year: 2026,
      estatisticas: {
        aprs_count: 1,
        pts_count: 0,
        dds_count: 0,
        checklists_count: 0,
        trainings_count: 0,
        epis_expired_count: 0,
      },
      analise_gandra: 'Resumo sintético.',
      validationMarkup,
    });

    expect(html).toContain(validationMarkup);
    expect(html).not.toContain('{{validation_block}}');
  });

  it('builds a monthly range with inclusive start and exclusive next month', async () => {
    const queryBuilder = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(7),
    };
    const repository = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    };

    const count = await (
      service as unknown as {
        countByMonth: (
          repo: typeof repository,
          alias: string,
          dateColumn: 'data_conclusao',
          companyId: string,
          year: number,
          month: number,
        ) => Promise<number>;
      }
    ).countByMonth(
      repository,
      'training',
      'data_conclusao',
      'company-1',
      2026,
      3,
    );

    expect(count).toBe(7);
    expect(repository.createQueryBuilder).toHaveBeenCalledWith('training');
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'training.company_id = :companyId',
      { companyId: 'company-1' },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'training.data_conclusao IS NOT NULL',
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'training.data_conclusao >= :monthStart',
      { monthStart: '2026-03-01' },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'training.data_conclusao < :nextMonth',
      { nextMonth: '2026-04-01' },
    );
    // New: soft-delete filter for integrity (from corrections)
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'training.deleted_at IS NULL',
    );
  });

  it('rejects invalid monthly ranges before querying the repository', async () => {
    const repository = {
      createQueryBuilder: jest.fn(),
    };

    await expect(
      (
        service as unknown as {
          countByMonth: (
            repo: typeof repository,
            alias: string,
            dateColumn: 'data_conclusao',
            companyId: string,
            year: number,
            month: number,
          ) => Promise<number>;
        }
      ).countByMonth(
        repository,
        'training',
        'data_conclusao',
        'company-1',
        2026,
        13,
      ),
    ).rejects.toThrow('Mês do relatório mensal deve estar entre 1 e 12.');

    expect(repository.createQueryBuilder).not.toHaveBeenCalled();
  });

  /* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call */
  // === NEW TESTS FOR IMPLEMENTED CORRECTIONS ===

  it('sets generated_by when building monthly report record', async () => {
    const fakeReport = {
      id: 'r-123',
      titulo: 'test',
      mes: 3,
      ano: 2026,
      estatisticas: {},
      company_id: 'c-1',
      generated_by: null,
    };

    const reportRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockReturnValue(fakeReport),
      save: jest.fn().mockResolvedValue({
        ...fakeReport,
        generated_by: 'user-42',
      }),
    };

    // Inject minimal mocks for private method access
    (service as any).reportRepository = reportRepo;
    (service as any).getTenantContextOrThrow = jest.fn().mockReturnValue({
      siteId: undefined,
      siteScope: 'all',
      isSuperAdmin: true,
    });
    (service as any).countByMonth = jest.fn().mockResolvedValue(0);

    const result = await (service as any).buildMonthlyReportRecord(
      'c-1',
      2026,
      3,
      'user-42',
    );

    expect(reportRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ generated_by: 'user-42' }),
    );
    expect(result.generated_by).toBe('user-42');
  });

  it('throws on companyId mismatch in generateMonthlyReport', async () => {
    (service as any).getTenantContextOrThrow = jest.fn().mockReturnValue({
      companyId: 'real-company',
      siteId: undefined,
      siteScope: 'all',
      isSuperAdmin: false,
    });

    await expect(
      (service as any).generateMonthlyReport('wrong-company', 2026, 3),
    ).rejects.toThrow('Company context mismatch for report generation');
  });

  it('includes deleted_at IS NULL in countByMonth for all entities', async () => {
    const queryBuilder = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(5),
    };
    const repository = {
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    };

    await (service as any).countByMonth(
      repository,
      'apr',
      'data_inicio',
      'company-1',
      2026,
      3,
      undefined,
    );

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'apr.deleted_at IS NULL',
    );
  });
});
