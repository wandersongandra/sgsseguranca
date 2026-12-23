import { Role } from '../../src/modules/auth/enums/roles.enum';
import {
  attachFinalPdfAndValidate,
  describeFlows,
  isoIn,
  useFlowKit,
} from './flow-kit';

type PtBody = { id: string; status: string; numero?: string };

describeFlows('Fluxos — Permissão de Trabalho (PT)', () => {
  const kit = useFlowKit('pt');
  let ptId: string;

  const basePt = (numero: string) => ({
    numero,
    titulo: `PT sintética ${numero}`,
    descricao: 'Manutenção em altura com dados sintéticos',
    data_hora_inicio: isoIn(0),
    data_hora_fim: isoIn(1),
    site_id: kit.tenant().siteId,
    responsavel_id: kit.user(Role.TST).id,
    executantes: [kit.user(Role.TRABALHADOR).id],
    trabalho_altura: true,
    probability: 2,
    severity: 2,
    exposure: 1,
    residual_risk: 'LOW',
  });

  it('emite a PT como Pendente', async () => {
    const created = await kit.actors.tst.post<PtBody>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PT',
      body: basePt('PT-FLOW-001'),
    });
    expect(created.body.status).toBe('Pendente');
    ptId = created.body.id;
  });

  it('nega leitura da PT a outra empresa e aprovação ao trabalhador', async () => {
    await kit.actors.adminB.get(`/pts/${ptId}`, {
      expect: [403, 404],
      kind: 'deny',
    });
    await kit.actors.worker.post(`/pts/${ptId}/approve`, {
      expect: 403,
      kind: 'deny',
      body: {},
    });
  });

  it('coleta a assinatura do executante (aceita 150.000 caracteres e recusa 400.001)', async () => {
    await kit.actors.tst.put(`/pts/${ptId}/signatures`, {
      expect: 400,
      kind: 'deny',
      body: {
        signatures: [
          {
            user_id: kit.user(Role.TRABALHADOR).id,
            signature_data: 'A'.repeat(400_001),
            type: 'drawn',
          },
        ],
      },
    });
    const largeSignature = `data:image/png;base64,${'A'.repeat(150_000 - 22)}`;
    await kit.actors.tst.put(`/pts/${ptId}/signatures`, {
      expect: [200, 201],
      kind: 'transition',
      body: {
        signatures: [
          {
            user_id: kit.user(Role.TRABALHADOR).id,
            signature_data: largeSignature,
            type: 'drawn',
          },
        ],
      },
    });
  });

  it('aprova a PT mesmo com um registro filho sendo gravado', async () => {
    // A checagem de FK de um filho gravado ao mesmo tempo (executante) segura
    // KEY SHARE na linha da PT; a aprovação não pode falhar por isso.
    const lock = await kit.holdKeyShareLock(
      'pts',
      ptId,
      kit.actors.admin.companyId,
    );
    try {
      const approved = await kit.actors.admin.post<PtBody>(
        `/pts/${ptId}/approve`,
        { expect: [200, 201], kind: 'transition', body: {} },
      );
      expect(approved.body.status).toBe('Aprovada');
    } finally {
      await lock.release();
    }
  });

  it('encerra a PT com a condição da área', async () => {
    const finalized = await kit.actors.admin.post<PtBody>(
      `/pts/${ptId}/finalize`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: {
          condicao_area: 'Limpa e liberada',
          observacoes: 'Sem pendências',
        },
      },
    );
    expect(finalized.body.status).toBe('Encerrada');
  });

  it('emite o PDF final e valida no portal público', async () => {
    const context = await kit.actors.tst.get<{
      documentCode: string;
      token: string | null;
    }>(`/pts/${ptId}/validation-context`, { expect: 200 });
    expect(context.body.token).toHaveLength(43);
    expect(context.body.token).not.toContain('.');

    await attachFinalPdfAndValidate(kit, kit.actors.tst, {
      base: '/pts',
      id: ptId,
      document: 'PT',
    });
  });

  it('cancela uma segunda PT com motivo', async () => {
    const created = await kit.actors.tst.post<PtBody>('/pts', {
      expect: 201,
      kind: 'issue',
      document: 'PT',
      body: basePt('PT-FLOW-002'),
    });
    await kit.actors.admin.post(`/pts/${created.body.id}/reject`, {
      expect: 400,
      kind: 'deny',
      body: { reason: '' },
    });
    const rejected = await kit.actors.admin.post<PtBody>(
      `/pts/${created.body.id}/reject`,
      {
        expect: [200, 201],
        kind: 'transition',
        body: { reason: 'Condição climática impede a execução' },
      },
    );
    expect(rejected.body.status).toBe('Cancelada');
  });

  it('lista, exporta e consulta indicadores de PT', async () => {
    await kit.actors.admin.get('/pts', { expect: 200 });
    await kit.actors.admin.get('/pts/export/excel', { expect: 200 });
    await kit.actors.admin.get('/pts/analytics/overview', { expect: 200 });
  });

  it('não registra erro de banco durante os fluxos de PT', () => {
    kit.expectNoQueryErrors();
  });
});
