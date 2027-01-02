import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import type { SelectQueryBuilder } from 'typeorm';
import { excelExportQuery } from '../../../test/helpers/excel-export-query';
import {
  batchesToExcelBuffer,
  queryToExcelBuffer,
  readInBatches,
} from './excel-export.util';
import { readExcelBuffer } from './excel.util';

type Row = { id: string };
const asQuery = (query: ReturnType<typeof excelExportQuery>) =>
  query as unknown as SelectQueryBuilder<Row>;
const collect = async (source: AsyncIterable<Row[]>) => {
  const batches: string[][] = [];
  for await (const batch of source) batches.push(batch.map(({ id }) => id));
  return batches;
};

describe('readInBatches', () => {
  it('segue a ordem da consulta, mesmo que o lote venha em outra', async () => {
    const query = excelExportQuery([{ id: 'c' }, { id: 'a' }, { id: 'b' }]);
    query.getMany
      .mockResolvedValueOnce([{ id: 'a' }, { id: 'c' }])
      .mockResolvedValueOnce([{ id: 'b' }]);

    await expect(
      collect(readInBatches(asQuery(query), { batchSize: 2 })),
    ).resolves.toEqual([['c', 'a'], ['b']]);
  });

  it('ignora o registro apagado durante a leitura', async () => {
    const query = excelExportQuery([{ id: 'a' }, { id: 'b' }]);
    query.getMany.mockResolvedValue([{ id: 'b' }]);

    await expect(collect(readInBatches(asQuery(query)))).resolves.toEqual([
      ['b'],
    ]);
  });

  it('recusa a lista que passa do limite, em vez de cortar', async () => {
    const query = excelExportQuery([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);

    await expect(
      collect(readInBatches(asQuery(query), { maxRows: 2 })),
    ).rejects.toThrow(BadRequestException);
    expect(query.limit).toHaveBeenCalledWith(3);
    expect(query.getMany).not.toHaveBeenCalled();
  });
});

describe('queryToExcelBuffer', () => {
  it('grava cabeçalho, linhas e textos sem virar fórmula', async () => {
    const query = excelExportQuery([{ id: '1' }, { id: '2' }]);
    const buffer = await queryToExcelBuffer(asQuery(query), 'Lista', (rows) =>
      rows.map(({ id }) => ({ Número: Number(id), Título: '=HOJE()' })),
    );

    const [sheet] = await readExcelBuffer(buffer);
    expect(sheet.sheetName).toBe('Lista');
    expect(sheet.rows).toEqual([
      ['Número', 'Título'],
      [1, "'=HOJE()"],
      [2, "'=HOJE()"],
    ]);
  });

  it('a lista vazia ainda gera uma planilha que abre', async () => {
    const buffer = await queryToExcelBuffer(
      asQuery(excelExportQuery([])),
      'Lista',
      () => [],
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    expect(workbook.worksheets[0].name).toBe('Lista');
  });
});

it('uma falha no meio vira erro, e não um arquivo incompleto', async () => {
  async function* failing() {
    yield await Promise.resolve([{ Número: 1 }]);
    throw new Error('banco fora do ar');
  }
  await expect(batchesToExcelBuffer(failing(), 'Lista')).rejects.toThrow(
    'banco fora do ar',
  );
});
