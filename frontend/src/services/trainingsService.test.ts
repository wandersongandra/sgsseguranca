import api from '@/lib/api';
import { fetchAllPages } from './pagination';
import { trainingsService } from './trainingsService';

jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('./pagination', () => ({
  fetchAllPages: jest.fn(),
}));

describe('trainingsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('consulta lookup de colaboradores com tenant no header', async () => {
    (api.get as jest.Mock).mockResolvedValue({
      data: { data: [], page: 1, limit: 20, total: 0, lastPage: 1 },
    });

    await trainingsService.findLookupUsers({
      page: 2,
      limit: 50,
      search: 'Joao',
      companyId: 'company-1',
    });

    expect(api.get).toHaveBeenCalledWith('/trainings/lookups/users', {
      params: { page: 2, limit: 50, search: 'Joao' },
      headers: { 'x-company-id': 'company-1' },
    });
  });

  it('carrega todos os colaboradores do lookup com cache por empresa', async () => {
    (fetchAllPages as jest.Mock).mockResolvedValue([{ id: 'u-1', nome: 'Ana' }]);

    const result = await trainingsService.findAllLookupUsers('company-2', 'Ana');

    expect(fetchAllPages).toHaveBeenCalledWith(
      expect.objectContaining({
        limit: 100,
        maxPages: 50,
        cacheKey:
          'GET:/trainings/lookups/users?page=*&limit=100&company_id=company-2&search=Ana',
      }),
    );
    expect(result).toEqual([{ id: 'u-1', nome: 'Ana' }]);
  });

  it('envia assinaturas do treinamento via PUT /trainings/:id/signatures e remapeia PIN em HMAC', async () => {
    (api.put as jest.Mock).mockResolvedValue({
      data: { entityId: 'trn-1', replaced: 2 },
    });

    const result = await trainingsService.replaceSignatures(
      'trn-1',
      [
        {
          user_id: 'worker-1',
          signature_data: 'data:image/png;base64,AAAA',
          type: 'drawn',
        },
        {
          user_id: 'tech-1',
          signature_data: '1234',
          type: 'hmac',
        },
      ],
      'company-1',
    );

    expect(api.put).toHaveBeenCalledWith(
      '/trainings/trn-1/signatures',
      {
        signatures: [
          {
            user_id: 'worker-1',
            signature_data: 'data:image/png;base64,AAAA',
            type: 'drawn',
          },
          {
            user_id: 'tech-1',
            signature_data: 'HMAC_PENDING',
            type: 'hmac',
            pin: '1234',
          },
        ],
      },
      { headers: { 'x-company-id': 'company-1' } },
    );
    expect(result).toEqual({ entityId: 'trn-1', replaced: 2 });
  });
});
