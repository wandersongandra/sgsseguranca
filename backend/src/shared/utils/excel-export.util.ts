import { BadRequestException } from '@nestjs/common';
import { PassThrough } from 'node:stream';
import { finished } from 'node:stream/promises';
import * as ExcelJS from 'exceljs';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { neutralizeExcelFormulaInjection } from './excel.util';

/** Acima disto a planilha é recusada inteira, e nunca cortada em silêncio. */
export const EXCEL_EXPORT_MAX_ROWS = 50_000;
const DEFAULT_BATCH_SIZE = 500;

/**
 * Lê a consulta em lotes, na ordem dela.
 *
 * Os ids vêm primeiro, de uma vez: um registro criado ou apagado no meio da
 * leitura não repete nem esconde linhas, como aconteceria com OFFSET. A
 * consulta precisa selecionar o `id` da entidade principal.
 */
export async function* readInBatches<Entity extends ObjectLiteral>(
  query: SelectQueryBuilder<Entity>,
  {
    batchSize = DEFAULT_BATCH_SIZE,
    maxRows = EXCEL_EXPORT_MAX_ROWS,
  }: { batchSize?: number; maxRows?: number } = {},
): AsyncGenerator<Entity[]> {
  const idColumn = `${query.alias}.id`;
  const found = await query
    .clone()
    .select(idColumn, 'id')
    .addOrderBy(idColumn, 'ASC')
    .limit(maxRows + 1)
    .getRawMany<{ id: string }>();
  if (found.length > maxRows) {
    throw new BadRequestException(
      `Esta lista passa de ${maxRows.toLocaleString('pt-BR')} registros e não cabe em uma planilha só. Peça ao suporte a exportação por período.`,
    );
  }

  for (let start = 0; start < found.length; start += batchSize) {
    const ids = found.slice(start, start + batchSize).map(({ id }) => id);
    const loaded = await query
      .clone()
      .andWhere(`${idColumn} IN (:...exportIds)`, { exportIds: ids })
      .getMany();
    const byId = new Map(loaded.map((entity) => [String(entity.id), entity]));
    yield ids.flatMap((id) => byId.get(id) ?? []);
  }
}

/**
 * Monta a planilha linha a linha. Só o arquivo já comprimido fica na memória,
 * e uma falha no meio ainda vira erro para quem pediu, em vez de um arquivo
 * incompleto.
 */
export async function batchesToExcelBuffer(
  batches: AsyncIterable<Record<string, unknown>[]>,
  sheetName: string,
): Promise<Buffer> {
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on('data', (chunk: Buffer) => chunks.push(chunk));
  const written = finished(output);

  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: output });
  const worksheet = workbook.addWorksheet(sheetName);
  let keys: string[] | undefined;
  for await (const rows of batches) {
    for (const row of rows) {
      if (!keys) {
        keys = Object.keys(row);
        worksheet.columns = keys.map((key) => ({
          header: key,
          key,
          width: 20,
        }));
      }
      worksheet
        .addRow(keys.map((key) => neutralizeExcelFormulaInjection(row[key])))
        .commit();
    }
  }
  worksheet.commit();
  await workbook.commit();
  await written;
  return Buffer.concat(chunks);
}

/** Exporta a consulta inteira, um lote por vez. */
export function queryToExcelBuffer<Entity extends ObjectLiteral>(
  query: SelectQueryBuilder<Entity>,
  sheetName: string,
  toRows: (
    batch: Entity[],
  ) => Record<string, unknown>[] | Promise<Record<string, unknown>[]>,
  options?: { batchSize?: number; maxRows?: number },
): Promise<Buffer> {
  async function* rows() {
    for await (const batch of readInBatches(query, options)) {
      yield await toRows(batch);
    }
  }
  return batchesToExcelBuffer(rows(), sheetName);
}
