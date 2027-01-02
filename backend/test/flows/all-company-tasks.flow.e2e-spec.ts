import { Client } from 'pg';
import { DashboardDocumentAvailabilitySnapshotService } from '../../src/modules/dashboard/dashboard-document-availability-snapshot.service';
import { DashboardDocumentAvailabilityWarmupService } from '../../src/modules/dashboard/dashboard-document-availability-warmup.service';
import { DdsObservabilityAlertsService } from '../../src/modules/dds/dds-observability-alerts.service';
import { describeFlows, useFlowKit } from './flow-kit';

/**
 * A conexão da aplicação só enxerga a empresa de quem pediu. Uma tarefa agendada
 * não tem empresa: se listar todas por essa conexão, recebe zero linhas, sem erro.
 */
describeFlows('Fluxos — tarefas que passam por todas as empresas', () => {
  const kit = useFlowKit('todas-as-empresas');

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.DDS_ALERTS_ENABLED;
    delete process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_COMPANY_LIMIT;
  });

  it('os alertas do DDS chegam a cada empresa ativa', async () => {
    process.env.DDS_ALERTS_ENABLED = 'true';
    const alerts = kit.getService(DdsObservabilityAlertsService);
    const dispatch = jest
      .spyOn(alerts, 'dispatch')
      .mockResolvedValue(undefined as never);

    await alerts.runScheduledDispatch();

    expect(dispatch).toHaveBeenCalledWith(kit.tenant().companyId);
  });

  it('o painel é preparado para a empresa com gente usando', async () => {
    const ensure = jest
      .spyOn(
        kit.getService(DashboardDocumentAvailabilitySnapshotService),
        'ensureSnapshotsAvailable',
      )
      .mockResolvedValue(undefined);

    // Uma vaga só, e uma empresa mais nova em que ninguém entrou.
    process.env.DASHBOARD_DOCUMENT_AVAILABILITY_WARMUP_COMPANY_LIMIT = '1';
    const newer = new Client({
      connectionString: process.env.DATABASE_MIGRATION_URL,
    });
    await newer.connect();
    const { rows } = await newer.query<{ id: string }>(
      `INSERT INTO companies (razao_social, cnpj, endereco, responsavel, created_at)
       VALUES ('Empresa nova', '99000000000900', '-', '-', now() + interval '1 day')
       RETURNING id`,
    );
    try {
      await kit.getService(DashboardDocumentAvailabilityWarmupService).warm();
    } finally {
      await newer.query('DELETE FROM companies WHERE id = $1', [rows[0].id]);
      await newer.end();
    }

    expect(ensure).toHaveBeenCalledTimes(1);

    expect(ensure).not.toHaveBeenCalledWith(
      expect.objectContaining({ companyId: rows[0].id }),
    );
  });
});
