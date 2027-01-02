import * as ExcelJS from 'exceljs';
import { Client } from 'pg';
import { describeFlows, useFlowKit } from './flow-kit';

const ROWS = 20_000;

const privileged = async (sql: string, values: unknown[]) => {
  const client = new Client({
    connectionString: process.env.DATABASE_MIGRATION_URL,
  });
  await client.connect();
  try {
    await client.query(sql, values);
  } finally {
    await client.end();
  }
};

/** Linhas da planilha, sem o cabeçalho, como objetos. */
async function readSheet(file: Buffer): Promise<Record<string, string>[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file as unknown as ExcelJS.Buffer);
  const [header, ...rows] = (
    workbook.worksheets[0].getSheetValues() as string[][]
  ).slice(1);
  return rows.map((row) =>
    Object.fromEntries(
      header.slice(1).map((name, index) => [name, row[index + 1] ?? '']),
    ),
  );
}

/**
 * Uma empresa grande não pode travar a API para as outras, e a planilha não
 * pode perder linhas sem avisar.
 */
describeFlows('Fluxos — exportação de listas grandes', () => {
  const kit = useFlowKit('exportacao-grande');

  const download = async (path: string) => {
    let peak = 0;
    const sample = () => {
      peak = Math.max(peak, process.memoryUsage().heapUsed);
    };
    global.gc?.();
    const before = process.memoryUsage().heapUsed;
    const timer = setInterval(sample, 20);
    const startedAt = Date.now();
    const response = await kit.actors.admin.get(path, {
      expect: 200,
      binary: true,
    });
    clearInterval(timer);
    sample();
    const grownMb = Math.round((peak - before) / 1024 / 1024);
    process.stdout.write(
      `[exportação] ${path}: ${ROWS} linhas, ${Date.now() - startedAt} ms, +${grownMb} MB de memória\n`,
    );
    return readSheet(response.body as unknown as Buffer);
  };

  it('a planilha de não conformidades sai com as 20 mil linhas, na ordem', async () => {
    await privileged(
      `INSERT INTO nonconformities (
         company_id, site_id, codigo_nc, tipo, data_identificacao, local_setor_area,
         atividade_envolvida, responsavel_area, auditor_responsavel, descricao,
         evidencia_observada, condicao_insegura, requisito_nr, requisito_item,
         risco_perigo, risco_associado, risco_nivel, status, created_at)
       SELECT $1, $2, 'NC-GRANDE-' || n, 'Operacional', '2026-05-10', 'Setor',
         'Atividade', 'Responsável', 'Técnico', repeat('descrição ', 50),
         'Evidência', 'Condição', 'NR-12', '12.38', 'Perigo', 'Risco', 'Alto',
         'ABERTA', timestamp '2026-05-10' + n * interval '1 second'
       FROM generate_series(1, ${ROWS}) n`,
      [kit.tenant().companyId, kit.tenant().siteId],
    );
    try {
      const rows = await download('/nonconformities/export/excel');
      const codes = rows
        .map((row) => row['Código NC'])
        .filter((code) => code.startsWith('NC-GRANDE-'));
      expect(codes).toEqual(
        Array.from({ length: ROWS }, (_, n) => `NC-GRANDE-${ROWS - n}`),
      );
      expect(rows[0]).toMatchObject({
        Tipo: 'Operacional',
        'Data de Identificação': '10/05/2026',
      });
    } finally {
      await privileged(
        `DELETE FROM nonconformities WHERE company_id = $1 AND codigo_nc LIKE 'NC-GRANDE-%'`,
        [kit.tenant().companyId],
      );
    }
  });

  it('a planilha de ordens de serviço mantém os empates e o nome da obra', async () => {
    await privileged(
      `INSERT INTO service_orders
         (company_id, site_id, numero, titulo, descricao_atividades, data_emissao)
       SELECT $1, $2, 'OS-GRANDE-' || n, 'Ordem', repeat('atividade ', 50), '2026-05-10'
       FROM generate_series(1, ${ROWS}) n`,
      [kit.tenant().companyId, kit.tenant().siteId],
    );
    try {
      const rows = await download('/service-orders/export/excel');
      const mine = rows.filter((row) => row['Número'].startsWith('OS-GRANDE-'));
      expect(new Set(mine.map((row) => row['Número'])).size).toBe(ROWS);
      expect(mine.every((row) => row['Obra'] !== '')).toBe(true);
    } finally {
      await privileged(
        `DELETE FROM service_orders WHERE company_id = $1 AND numero LIKE 'OS-GRANDE-%'`,
        [kit.tenant().companyId],
      );
    }
  });
});
