import { ServiceUnavailableException } from '@nestjs/common';
import { DocumentBundleService } from './document-bundle.service';
import { requestContextStorage } from '../middleware/request-context.middleware';
import type { DocumentStorageService } from './document-storage.service';
import type { StorageObjectOwner } from '../storage/storage-object-reference';
import { extractPdfText } from '../../../test/helpers/pdf-text';

describe('DocumentBundleService', () => {
  it('propaga indisponibilidade de storage quando nenhum pdf pode ser baixado', async () => {
    const documentStorageService: Pick<
      DocumentStorageService,
      'referenceForExistingObject' | 'downloadFileBuffer'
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
      downloadFileBuffer: jest.fn().mockRejectedValue(
        new ServiceUnavailableException({
          error: 'DOCUMENT_STORAGE_UNAVAILABLE',
          message: 'Storage indisponível',
        }),
      ),
    };
    const service = new DocumentBundleService(
      documentStorageService as unknown as DocumentStorageService,
    );

    await expect(
      service.buildWeeklyPdfBundle('APR', { year: 2026, week: 12 }, [
        {
          fileKey: 'documents/company/apr/final.pdf',
          resourceType: 'apr',
          resourceId: 'apr-1',
          title: 'APR final',
        },
      ]),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('renderiza capa na Variante B com razao_social e CNPJ via COMPANY_SUMMARY_SELECT e nunca imprime ID cru', async () => {
    const { PDFDocument } = await import('pdf-lib');
    const samplePdf = await PDFDocument.create();
    samplePdf.addPage();
    const sampleBytes = Buffer.from(await samplePdf.save());

    const documentStorageService: Pick<
      DocumentStorageService,
      'referenceForExistingObject' | 'downloadFileBuffer'
    > = {
      referenceForExistingObject: jest.fn(
        (key: string, owner: StorageObjectOwner, purpose: string) => ({
          tenantId: 'company-1',
          key,
          owner,
          purpose,
          legacy: false,
        }),
      ),
      downloadFileBuffer: jest.fn().mockResolvedValue(sampleBytes),
    };

    const findOneMock = jest.fn().mockResolvedValue({
      id: '550e8400-e29b-41d4-a716-446655440000',
      razao_social: 'EMPRESA SINTETICA LTDA',
      cnpj: '12345678000199',
    });
    const dataSourceMock = {
      getRepository: jest.fn().mockReturnValue({ findOne: findOneMock }),
    };

    const service = new DocumentBundleService(
      documentStorageService as unknown as DocumentStorageService,
      dataSourceMock as unknown as ConstructorParameters<
        typeof DocumentBundleService
      >[1],
    );

    const { buffer } = await service.buildWeeklyPdfBundle(
      'APR',
      {
        companyId: '550e8400-e29b-41d4-a716-446655440000',
        year: 2026,
        week: 51,
      },
      [
        {
          fileKey: 'documents/company-1/apr/final.pdf',
          resourceType: 'apr',
          resourceId: 'apr-1',
          title: 'APR 001',
          date: '2026-12-18',
        },
      ],
    );

    expect(findOneMock).toHaveBeenCalledWith({
      where: { id: '550e8400-e29b-41d4-a716-446655440000' },
      select: { id: true, razao_social: true, cnpj: true },
    });
    const loaded = await PDFDocument.load(buffer);
    expect(loaded.getPageCount()).toBe(2);
    const text = await extractPdfText(buffer);
    expect(text).toContain('APR 001');
    expect(text).not.toContain('550e8400-e29b-41d4-a716-446655440000');
  });

  it('usa na capa a empresa do tenant da requisição, não o company_id da URL', async () => {
    const findOneMock = jest.fn().mockResolvedValue({
      id: 'tenant-company',
      razao_social: 'EMPRESA DO TENANT LTDA',
      cnpj: '12345678000199',
    });
    const service = new DocumentBundleService(
      {} as unknown as DocumentStorageService,
      {
        getRepository: jest.fn().mockReturnValue({ findOne: findOneMock }),
      } as unknown as ConstructorParameters<typeof DocumentBundleService>[1],
    );
    const internals = service as unknown as {
      resolveCompanyFilters(filters: {
        companyId?: string;
        year: number;
        week: number;
      }): Promise<{ companyName?: string }>;
    };
    const resolved = await requestContextStorage.run(
      new Map<string, unknown>([['companyId', 'tenant-company']]),
      () =>
        internals.resolveCompanyFilters({
          companyId: 'other-company',
          year: 2026,
          week: 51,
        }),
    );

    expect(findOneMock).toHaveBeenCalledWith({
      where: { id: 'tenant-company' },
      select: { id: true, razao_social: true, cnpj: true },
    });
    expect(resolved.companyName).toBe('EMPRESA DO TENANT LTDA');
  });

  it('mantém datas de calendário no índice da capa', () => {
    const service = new DocumentBundleService(
      {} as unknown as DocumentStorageService,
    );
    const internals = service as unknown as {
      formatDate(d?: string | Date | null): string;
    };
    const formatDate = (d?: string | Date | null) => internals.formatDate(d);

    expect(formatDate('2026-12-18')).toBe('18/12/2026');
    expect(formatDate(new Date('2026-12-18T00:00:00.000Z'))).toBe('18/12/2026');
    expect(formatDate('2026-12-18T15:00:00.000Z')).toBe('18/12/2026');
    expect(formatDate('2026-12-19T01:30:00.000Z')).toBe('18/12/2026');
    expect(formatDate(null)).toBe('');
  });
});
