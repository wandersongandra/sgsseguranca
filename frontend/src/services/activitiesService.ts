import api from '@/lib/api';
import { fetchAllPages, PaginatedResponse } from './pagination';
import { omitCompanyId, tenantConfigFromPayload } from './tenantWriteScope';

export interface Activity {
  id: string;
  nome: string;
  descricao?: string;
  company_id: string;
  deleted_at?: string | null;
  createdAt: string;
  updatedAt: string;
}

export const activitiesService = {
  findPaginated: async (opts?: {
    page?: number;
    limit?: number;
    search?: string;
    companyId?: string;
  }): Promise<PaginatedResponse<Activity>> => {
    const headers = opts?.companyId
      ? { 'x-company-id': opts.companyId }
      : undefined;
    const response = await api.get<PaginatedResponse<Activity>>('/activities', {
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
        activitiesService.findPaginated({
          page,
          limit,
          companyId,
        }),
      limit: 100,
      maxPages: 50,
    });
  },

  findOne: async (id: string) => {
    const response = await api.get<Activity>(`/activities/${id}`);
    return response.data;
  },

  create: async (data: Partial<Activity>) => {
    const payload = omitCompanyId(data);
    const config = tenantConfigFromPayload(data);
    const response = config
      ? await api.post<Activity>('/activities', payload, config)
      : await api.post<Activity>('/activities', payload);
    return response.data;
  },

  update: async (id: string, data: Partial<Activity>) => {
    const payload = omitCompanyId(data);
    const config = tenantConfigFromPayload(data);
    const response = config
      ? await api.patch<Activity>(`/activities/${id}`, payload, config)
      : await api.patch<Activity>(`/activities/${id}`, payload);
    return response.data;
  },

  delete: async (id: string) => {
    await api.delete(`/activities/${id}`);
  },
};
