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
    await kit.actors.admin.get('/auth/me', { expect: 200 });
    const ensure = jest
      .spyOn(
        kit.getService(DashboardDocumentAvailabilitySnapshotService),
        'ensureSnapshotsAvailable',
      )
      .mockResolvedValue(undefined);

    await kit.getService(DashboardDocumentAvailabilityWarmupService).warm();

    expect(ensure).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: kit.tenant().companyId }),
    );
  });
});
