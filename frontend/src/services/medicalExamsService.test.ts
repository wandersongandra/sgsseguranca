import api from '@/lib/api';
import { fetchAllPages } from './pagination';
import {
  EXPOSICAO_ANEXO_V_LABEL,
  medicalExamsService,
} from './medicalExamsService';

jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('./pagination', () => ({
  fetchAllPages: jest.fn(),
}));

describe('medicalExamsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('consulta lookup de colaboradores com paginação', async () => {
    (api.get as jest.Mock).mockResolvedValue({
      data: { data: [], page: 1, limit: 20, total: 0, lastPage: 1 },
    });

    await medicalExamsService.findLookupUsers({
      page: 3,
      limit: 25,
      search: 'Maria',
    });

    expect(api.get).toHaveBeenCalledWith('/medical-exams/lookups/users', {
      params: { page: 3, limit: 25, search: 'Maria' },
    });
  });

  it('faz fetch completo do lookup com chave estável', async () => {
    (fetchAllPages as jest.Mock).mockResolvedValue([{ id: 'u-1', nome: 'Maria' }]);

    const result = await medicalExamsService.findAllLookupUsers('Maria');

    expect(fetchAllPages).toHaveBeenCalledWith(
      expect.objectContaining({
        limit: 100,
        maxPages: 50,
        cacheKey: 'GET:/medical-exams/lookups/users?page=*&company_id=all&search=Maria',
      }),
    );
    expect(result).toEqual([{ id: 'u-1', nome: 'Maria' }]);
  });

  it('expõe os rótulos da exposição do Anexo V da NR-7 e envia no create/update', async () => {
    expect(EXPOSICAO_ANEXO_V_LABEL).toEqual({
      nenhuma: 'Nenhuma',
      substancia_quimica_cancerigena:
        'Substância química cancerígena (guarda de 40 anos)',
      radiacao_ionizante: 'Radiação ionizante (guarda de 30 anos)',
    });

    (api.post as jest.Mock).mockResolvedValue({ data: { id: 'exam-1' } });
    (api.patch as jest.Mock).mockResolvedValue({ data: { id: 'exam-1' } });

    await medicalExamsService.create(
      {
        user_id: 'u-1',
        tipo_exame: 'periodico',
        resultado: 'apto',
        data_realizacao: '2026-04-01',
        exposicao_anexo_v: 'substancia_quimica_cancerigena',
      },
      'company-1',
    );
    expect(api.post).toHaveBeenCalledWith(
      '/medical-exams',
      expect.objectContaining({
        exposicao_anexo_v: 'substancia_quimica_cancerigena',
      }),
      { headers: { 'x-company-id': 'company-1' } },
    );

    await medicalExamsService.update(
      'exam-1',
      { exposicao_anexo_v: 'radiacao_ionizante' },
      'company-1',
    );
    expect(api.patch).toHaveBeenCalledWith(
      '/medical-exams/exam-1',
      { exposicao_anexo_v: 'radiacao_ionizante' },
      { headers: { 'x-company-id': 'company-1' } },
    );
  });
});
