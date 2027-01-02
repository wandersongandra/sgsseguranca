import type { EntityManager } from 'typeorm';
import { Report } from './entities/report.entity';
import { ReportsService } from './reports.service';

describe('ReportsService.remove', () => {
  const build = (report: Partial<Report>) => {
    const softDelete = jest.fn();
    const removeFinalDocumentReference = jest.fn();
    const service = Object.assign(
      Object.create(ReportsService.prototype) as object,
      {
        findOne: jest.fn().mockResolvedValue(report),
        reportRepository: { softDelete },
        documentGovernanceService: { removeFinalDocumentReference },
      },
    ) as unknown as ReportsService;
    return { service, softDelete, removeFinalDocumentReference };
  };

  it('com PDF, o relatório sai na mesma transação do registro do documento', async () => {
    const { service, softDelete, removeFinalDocumentReference } = build({
      id: 'report-1',
      company_id: 'company-1',
      pdf_file_key: 'reports/report-1.pdf',
    });

    await service.remove('report-1');

    expect(softDelete).not.toHaveBeenCalled();
    const [input] = removeFinalDocumentReference.mock.calls[0] as [
      { removeEntityState: (manager: EntityManager) => Promise<void> },
    ];
    const inTransaction = jest.fn();
    const getRepository = jest.fn(() => ({ softDelete: inTransaction }));
    await input.removeEntityState({
      getRepository,
    } as unknown as EntityManager);
    expect(getRepository).toHaveBeenCalledWith(Report);
    expect(inTransaction).toHaveBeenCalledWith('report-1');
  });

  it('sem PDF, só o relatório é removido', async () => {
    const { service, softDelete, removeFinalDocumentReference } = build({
      id: 'report-1',
    });

    await service.remove('report-1');

    expect(softDelete).toHaveBeenCalledWith('report-1');
    expect(removeFinalDocumentReference).not.toHaveBeenCalled();
  });
});
