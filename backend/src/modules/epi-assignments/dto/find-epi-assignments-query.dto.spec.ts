import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { FindEpiAssignmentsQueryDto } from './find-epi-assignments-query.dto';

describe('FindEpiAssignmentsQueryDto', () => {
  const check = (query: Record<string, unknown>) => {
    const dto = plainToInstance(FindEpiAssignmentsQueryDto, query);
    return { dto, errors: validateSync(dto).map((error) => error.property) };
  };

  it.each([{}, { page: undefined, limit: undefined }, { page: '', limit: '' }])(
    'sem página nem limite, usa o padrão: %j',
    (query) => {
      const { dto, errors } = check(query);
      expect(errors).toEqual([]);
      expect(dto.page).toBeUndefined();
      expect(dto.limit).toBeUndefined();
    },
  );

  it('converte números e recusa valores inválidos', () => {
    expect(check({ page: '2', limit: '50' }).dto).toMatchObject({
      page: 2,
      limit: 50,
    });
    expect(check({ page: '0', limit: '101' }).errors).toEqual([
      'page',
      'limit',
    ]);
    expect(check({ page: 'abc' }).errors).toEqual(['page']);
  });
});
