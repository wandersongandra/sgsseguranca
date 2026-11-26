import { TenantBackupService } from './tenant-backup.service';
import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { DisasterRecoveryExecutionService } from './disaster-recovery-execution.service';
import { PrivilegedDbService } from '../../shared/database/privileged-db.service';

function makePrivilegedDb(selectRows: Array<{ id?: string }>) {
  const client = {
    query: jest
      .fn()
      .mockResolvedValueOnce({ rows: [] }) // BEGIN READ ONLY
      .mockResolvedValueOnce({ rows: [] }) // SET LOCAL app.is_super_admin
      .mockResolvedValueOnce({ rows: selectRows }), // SELECT id FROM companies
  };
  return {
    withRequiredPrivilegedClient: jest.fn(
      (_operation: string, callback: (value: typeof client) => unknown) =>
        callback(client),
    ),
  } as unknown as PrivilegedDbService;
}

describe('TenantBackupService.backupAllActiveTenants — trava de sanidade RLS', () => {
  it('lança erro em vez de reportar sucesso vazio quando zero empresas ativas são encontradas', async () => {
    const dataSource = {} as DataSource;
    const configService = {} as ConfigService;
    const executionService = {} as DisasterRecoveryExecutionService;
    const privilegedDb = makePrivilegedDb([]);

    const service = new TenantBackupService(
      dataSource,
      configService,
      executionService,
      privilegedDb,
    );

    await expect(service.backupAllActiveTenants()).rejects.toThrow(
      /Suspeita de contexto RLS ausente/,
    );
  });

  it('processa normalmente quando empresas ativas são encontradas', async () => {
    const dataSource = {} as DataSource;
    const configService = {} as ConfigService;
    const executionService = {} as DisasterRecoveryExecutionService;
    const privilegedDb = makePrivilegedDb([{ id: 'company-1' }]);

    const service = new TenantBackupService(
      dataSource,
      configService,
      executionService,
      privilegedDb,
    );
    jest.spyOn(service, 'backupTenant').mockResolvedValue({} as never);

    const result = await service.backupAllActiveTenants();

    expect(result.queued).toEqual(['company-1']);
    // eslint-disable-next-line @typescript-eslint/unbound-method
    expect(service.backupTenant).toHaveBeenCalledWith(
      'company-1',
      expect.objectContaining({ triggerSource: 'scheduled_daily' }),
    );
  });
});
