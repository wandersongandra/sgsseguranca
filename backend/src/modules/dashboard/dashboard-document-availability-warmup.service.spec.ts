import { PrivilegedDbService } from '../../shared/database/privileged-db.service';
import { DashboardDocumentAvailabilitySnapshotService } from './dashboard-document-availability-snapshot.service';
import { DashboardDocumentAvailabilityWarmupService } from './dashboard-document-availability-warmup.service';
import { DashboardDocumentPendenciesService } from './dashboard-document-pendencies.service';
import { TenantService } from '../../shared/tenant/tenant.service';

describe('DashboardDocumentAvailabilityWarmupService', () => {
  let service: DashboardDocumentAvailabilityWarmupService;
  const query = jest.fn();
  let snapshotService: Pick<
    DashboardDocumentAvailabilitySnapshotService,
    'ensureSnapshotsAvailable'
  >;
  let documentPendenciesService: Pick<
    DashboardDocumentPendenciesService,
    'warmPreparedBaseCache'
  >;
  const originalConcurrency =
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_CONCURRENCY;
  const originalLimit =
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_COMPANY_LIMIT;
  const originalDelay =
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_DELAY_MS;

  beforeEach(() => {
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_CONCURRENCY = '1';
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_COMPANY_LIMIT = '3';

    query.mockReset().mockResolvedValue({ rows: [] });
    snapshotService = {
      ensureSnapshotsAvailable: jest.fn().mockResolvedValue(undefined),
    };
    documentPendenciesService = {
      warmPreparedBaseCache: jest.fn().mockResolvedValue(undefined),
    };

    const tenantService = {
      run: jest.fn((_ctx: unknown, cb: () => unknown) => cb()),
    } as unknown as TenantService;

    service = new DashboardDocumentAvailabilityWarmupService(
      {
        withRequiredPrivilegedClient: (
          _operation: string,
          run: (client: unknown) => unknown,
        ) => run({ query }),
      } as unknown as PrivilegedDbService,
      snapshotService as DashboardDocumentAvailabilitySnapshotService,
      documentPendenciesService as DashboardDocumentPendenciesService,
      tenantService,
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_CONCURRENCY =
      originalConcurrency;
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_COMPANY_LIMIT =
      originalLimit;
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_DELAY_MS = originalDelay;
  });

  it('primeCompanies deduplica empresas válidas', async () => {
    await service.primeCompanies([
      '550e8400-e29b-41d4-a716-446655440001',
      '550e8400-e29b-41d4-a716-446655440001',
      'invalid-company',
      '550e8400-e29b-41d4-a716-446655440002',
    ]);

    expect(snapshotService.ensureSnapshotsAvailable).toHaveBeenCalledTimes(2);
    expect(
      documentPendenciesService.warmPreparedBaseCache,
    ).toHaveBeenCalledTimes(2);
  });

  it('prepara as empresas na ordem da consulta, até o limite', async () => {
    query.mockResolvedValue({ rows: [{ id: 'usada agora' }, { id: 'nova' }] });

    await service.warm();

    expect(query).toHaveBeenCalledWith(expect.any(String), [3]);
    expect(
      jest
        .mocked(snapshotService.ensureSnapshotsAvailable)
        .mock.calls.map(([{ companyId }]) => companyId),
    ).toEqual(['usada agora', 'nova']);
  });

  it('deduplica execuções concorrentes do warmup', async () => {
    query.mockResolvedValue({ rows: [{ id: 'empresa' }] });

    await Promise.all([service.warm(), service.warm(), service.warm()]);

    expect(
      query.mock.calls.filter(([sql]) => String(sql).startsWith('SELECT')),
    ).toHaveLength(1);
    expect(snapshotService.ensureSnapshotsAvailable).toHaveBeenCalledTimes(1);
  });

  it('cancela warmup agendado ao destruir o módulo', () => {
    jest.useFakeTimers();
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_DELAY_MS = '100';

    service.onApplicationBootstrap();
    service.onModuleDestroy();

    jest.advanceTimersByTime(150);

    expect(query).not.toHaveBeenCalled();
  });
});
