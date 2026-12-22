import api from '@/lib/api';
import { CursorPaginatedResponse, PaginatedResponse, fetchAllPages } from './pagination';
import { omitCompanyId, tenantConfigFromPayload } from './tenantWriteScope';

export interface Training {
  id: string;
  nome: string;
  nr_codigo?: string;
  carga_horaria?: number;
  obrigatorio_para_funcao?: boolean;
  bloqueia_operacao_quando_vencido?: boolean;
  data_conclusao: string;
  data_vencimento: string;
  certificado_url?: string;
  user_id: string;
  company_id: string;
  company?: {
    razao_social?: string;
    cnpj?: string | null;
    logo_url?: string | null;
  };
  auditado_por_id?: string;
  data_auditoria?: string;
  resultado_auditoria?: string;
  notas_auditoria?: string;
  pdf_file_key?: string | null;
  user?: {
    nome: string;
  };
  auditado_por?: {
    nome: string;
  };
}

export interface TrainingLookupUser {
  id: string;
  nome: string;
  funcao: string;
  role: 'admin' | 'manager' | 'user';
  company_id: string;
  site_id?: string;
  profile?: {
    id: string;
    nome: string;
  };
}

export interface TrainingExpirySummary {
  total: number;
  expired: number;
  expiringSoon: number;
  valid: number;
}

export interface TrainingBlockingUser {
  userId: string;
  userName: string;
  trainings: Array<{
    id: string;
    nome: string;
    nr_codigo?: string;
    data_vencimento: string;
  }>;
}

export interface TrainingPdfAccess {
  entityId: string;
  hasFinalPdf: boolean;
  availability: 'not_emitted' | 'ready' | 'registered_without_signed_url';
  message: string;
  degraded: boolean;
  fileKey: string | null;
  folderPath: string | null;
  originalName: string | null;
  fileHash: string | null;
  documentCode: string | null;
  url: string | null;
}

export const trainingsService = {
  findPaginated: async (opts?: { page?: number; limit?: number }): Promise<PaginatedResponse<Training>> => {
    const response = await api.get<PaginatedResponse<Training>>('/trainings', {
      params: { page: opts?.page ?? 1, limit: opts?.limit ?? 20 },
    });
    return response.data;
  },

  findLookupUsers: async (opts?: {
    page?: number;
    limit?: number;
    search?: string;
    companyId?: string;
  }): Promise<PaginatedResponse<TrainingLookupUser>> => {
    const response = await api.get<PaginatedResponse<TrainingLookupUser>>(
      '/trainings/lookups/users',
      {
        params: {
          page: opts?.page ?? 1,
          limit: opts?.limit ?? 20,
          ...(opts?.search ? { search: opts.search } : {}),
        },
        ...(opts?.companyId ? { headers: { 'x-company-id': opts.companyId } } : {}),
      },
    );
    return response.data;
  },

  findByCursor: async (opts?: {
    cursor?: string;
    limit?: number;
  }): Promise<CursorPaginatedResponse<Training>> => {
    const response = await api.get<CursorPaginatedResponse<Training>>(
      '/trainings',
      {
        params: {
          cursor: opts?.cursor,
          limit: opts?.limit ?? 20,
        },
      },
    );
    return response.data;
  },

  findAll: async (): Promise<Training[]> => {
    return fetchAllPages({
      fetchPage: (page, limit) => trainingsService.findPaginated({ page, limit }),
      limit: 100,
      maxPages: 50,
      cacheKey: 'GET:/trainings?page=*&limit=100',
    });
  },

  findAllLookupUsers: async (
    companyId?: string,
    search?: string,
  ): Promise<TrainingLookupUser[]> => {
    return fetchAllPages({
      fetchPage: (page, limit) =>
        trainingsService.findLookupUsers({ page, limit, search, companyId }),
      limit: 100,
      maxPages: 50,
      cacheKey: `GET:/trainings/lookups/users?page=*&limit=100&company_id=${
        companyId || 'all'
      }&search=${search || 'all'}`,
    });
  },

  findOne: async (id: string): Promise<Training> => {
    const response = await api.get(`/trainings/${id}`);
    return response.data;
  },

  getPdfAccess: async (id: string): Promise<TrainingPdfAccess> => {
    const response = await api.get(`/trainings/${id}/pdf`);
    return response.data;
  },

  findByUserId: async (userId: string): Promise<Training[]> => {
    const response = await api.get(`/trainings/user/${userId}`);
    return response.data;
  },

  getExpirySummary: async (): Promise<TrainingExpirySummary> => {
    const response = await api.get('/trainings/expiry/summary');
    return response.data;
  },

  findExpiring: async (days: number = 7): Promise<Training[]> => {
    const response = await api.get('/trainings/expiry/expiring', {
      params: { days },
    });
    return response.data;
  },

  notifyExpiry: async (days: number = 7): Promise<{
    trainings: number;
    notificationsCreated: number;
  }> => {
    const response = await api.post('/trainings/expiry/notify', null, {
      params: { days },
    });
    return response.data;
  },

  getBlockingUsers: async (): Promise<TrainingBlockingUser[]> => {
    const response = await api.get('/trainings/compliance/blocking-users');
    return response.data;
  },

  getComplianceByUser: async (userId: string): Promise<{
    total: number;
    expired: number;
    expiringSoon: number;
    blocked: boolean;
    pendingTrainings: Array<{
      id: string;
      nome: string;
      nr_codigo?: string;
      data_vencimento: string;
    }>;
  }> => {
    const response = await api.get(`/trainings/compliance/user/${userId}`);
    return response.data;
  },

  create: async (data: Partial<Training>): Promise<Training> => {
    const payload = omitCompanyId(data);
    const config = tenantConfigFromPayload(data);
    const response = config
      ? await api.post('/trainings', payload, config)
      : await api.post('/trainings', payload);
    return response.data;
  },

  update: async (id: string, data: Partial<Training>): Promise<Training> => {
    const payload = omitCompanyId(data);
    const config = tenantConfigFromPayload(data);
    const response = config
      ? await api.patch(`/trainings/${id}`, payload, config)
      : await api.patch(`/trainings/${id}`, payload);
    return response.data;
  },

  attachPdf: async (
    id: string,
    file: File,
  ): Promise<{
    trainingId: string;
    hasFinalPdf: boolean;
    availability: 'ready';
    message: string;
    degraded: boolean;
    fileKey: string;
    folderPath: string;
    originalName: string;
    documentCode: string;
    fileHash: string;
  }> => {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post(`/trainings/${id}/pdf/file`, formData);
    return response.data;
  },

  delete: async (id: string): Promise<void> => {
    await api.delete(`/trainings/${id}`);
  },
};
