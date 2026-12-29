import api from '@/lib/api';
import { fetchAllPages, PaginatedResponse } from './pagination';
import { omitCompanyId, tenantConfigFromPayload } from './tenantWriteScope';

export interface Epi {
  id: string;
  nome: string;
  ca?: string;
  validade_ca: string | null;
  descricao?: string;
  company_id: string;
  status: boolean;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export const episService = {
  findPaginated: async (opts?: {
    page?: number;
    limit?: number;
    search?: string;
    companyId?: string;
  }): Promise<PaginatedResponse<Epi>> => {
    const headers = opts?.companyId
      ? { 'x-company-id': opts.companyId }
      : undefined;
    const response = await api.get<PaginatedResponse<Epi>>('/epis', {
      params: {
        page: opts?.page ?? 1,
        limit: opts?.limit ?? 20,
        ...(opts?.search ? { search: opts.search } : {}),
      },
      ...(headers ? { headers } : {}),
    });
    return response.data;
  },

  findAll: async (companyId?: string) => {
    return fetchAllPages({
      fetchPage: (page, limit) =>
        episService.findPaginated({
          page,
          limit,
          companyId,
        }),
      limit: 100,
      maxPages: 50,
    });
  },

  findOne: async (id: string) => {
    const response = await api.get<Epi>(`/epis/${id}`);
    return response.data;
  },

  create: async (data: Partial<Epi>) => {
    const payload = omitCompanyId(data);
    const config = tenantConfigFromPayload(data);
    const response = config
      ? await api.post<Epi>('/epis', payload, config)
      : await api.post<Epi>('/epis', payload);
    return response.data;
  },

  update: async (id: string, data: Partial<Epi>) => {
    const payload = omitCompanyId(data);
    const config = tenantConfigFromPayload(data);
    const response = config
      ? await api.patch<Epi>(`/epis/${id}`, payload, config)
      : await api.patch<Epi>(`/epis/${id}`, payload);
    return response.data;
  },

  delete: async (id: string) => {
    await api.delete(`/epis/${id}`);
  },
};
