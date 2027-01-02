/**
 * Consulta de mentira para as exportações: primeiro entrega os ids, depois os
 * registros, como `readInBatches` pede.
 */
export function excelExportQuery(entities: object[]) {
  const rows = entities.map((entity, index) => ({
    id: `row-${index}`,
    ...entity,
  }));
  const query = {
    alias: 'row',
    clone: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    setParameter: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue(rows.map(({ id }) => ({ id }))),
    getMany: jest.fn().mockResolvedValue(rows),
  };
  return query;
}
