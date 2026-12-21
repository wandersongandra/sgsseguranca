import {
  describeFlows,
  downloadFinalPdf,
  expectPrintedValidationUrlValid,
  expectRenderedPdf,
  useFlowKit,
} from './flow-kit';

type QueuedReport = {
  jobId: string;
  statusUrl: string;
};

type PdfJobStatus = {
  state: string;
};

type ReportRecord = {
  id: string;
  ano: number;
  mes: number;
  pdf_file_key?: string | null;
};

type ReportPage = {
  data: ReportRecord[];
};

const wait = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

describeFlows('Fluxos — relatório mensal oficial', () => {
  const kit = useFlowKit('relatorio-mensal');

  it('gera o PDF pelo worker, registra e baixa o documento final', async () => {
    const now = new Date();
    const periodIndex =
      now.getUTCFullYear() * 12 +
      now.getUTCMonth() +
      Number(process.env.FLOWS_REPEAT_INDEX || 0);
    const ano = Math.floor(periodIndex / 12);
    const mes = (periodIndex % 12) + 1;
    const startedAt = Date.now();

    const queued = await kit.actors.admin.post<QueuedReport>(
      '/reports/generate',
      {
        expect: [200, 201],
        kind: 'issue',
        document: 'Relatório mensal oficial',
        body: { ano, mes },
      },
    );
    expect(queued.body.jobId).toBeTruthy();
    expect(queued.body.statusUrl).toBeTruthy();

    const deadline = Date.now() + 240_000;
    let jobState = 'waiting';
    while (Date.now() < deadline) {
      const status = await kit.actors.admin.get<PdfJobStatus>(
        queued.body.statusUrl,
        { expect: 200, kind: 'validate' },
      );
      jobState = status.body.state;
      if (jobState === 'completed') break;
      if (jobState === 'failed') {
        throw new Error('worker falhou ao gerar o relatório mensal sintético');
      }
      await wait(1_000);
    }
    if (jobState !== 'completed') {
      throw new Error(`timeout aguardando o worker (state=${jobState})`);
    }

    const reports = await kit.actors.admin.get<ReportPage>('/reports', {
      expect: 200,
      kind: 'read',
      query: { page: 1, limit: 50 },
    });
    const report = reports.body.data.find(
      (item) => item.ano === ano && item.mes === mes && item.pdf_file_key,
    );
    expect(report).toBeDefined();

    const pdf = await downloadFinalPdf(kit, kit.actors.admin, {
      accessPath: `/reports/${report!.id}/pdf`,
      document: 'Relatório mensal oficial',
      gallery: {
        filename: 'relatorio-mensal-api.pdf',
        endpoint: 'POST /reports/generate → worker PDF → GET /reports/:id/pdf',
        elapsedMs: Date.now() - startedAt,
      },
    });
    await expectRenderedPdf(pdf);
    const validationContext = await kit.actors.admin.get<{
      token?: string | null;
    }>(`/reports/${report!.id}/validation-context`, {
      expect: 200,
      kind: 'read',
    });
    await expectPrintedValidationUrlValid(kit, pdf, {
      document: 'Relatório mensal oficial',
      fallbackToken: validationContext.body.token,
    });
  });
});
