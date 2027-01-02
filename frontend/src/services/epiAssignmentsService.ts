import api from '@/lib/api';
import { fetchAllPages, PaginatedResponse } from './pagination';
import type { GovernedPdfAccessResponse } from '@/lib/api/generated/governed-contracts.client';

export type EpiAssignmentStatus = 'entregue' | 'devolvido' | 'substituido';

export interface EpiSignatureStamp {
  signer_user_id?: string;
  signer_name?: string;
  signature_data: string;
  signature_type: string;
  signature_hash: string;
  timestamp_token: string;
  timestamp_issued_at: string;
  timestamp_authority: string;
}

export interface EpiAssignment {
  id: string;
  company_id: string;
  epi_id: string;
  user_id: string;
  site_id?: string;
  contract_id?: string;
  ca?: string;
  validade_ca?: string;
  quantidade: number;
  status: EpiAssignmentStatus;
  entregue_em: string;
  devolvido_em?: string;
  motivo_devolucao?: string;
  observacoes?: string;
  assinatura_entrega: EpiSignatureStamp;
  assinatura_devolucao?: EpiSignatureStamp;
  created_by_id?: string;
  updated_by_id?: string;
  created_at: string;
  updated_at: string;
  pdf_file_key?: string | null;
  pdf_folder_path?: string | null;
  pdf_original_name?: string | null;
  final_pdf_hash_sha256?: string | null;
  pdf_generated_at?: string | null;
  document_code?: string | null;
  epi?: { id: string; nome: string };
  user?: { id: string; nome: string };
}

export interface EpiLookupUser {
  id: string;
  nome: string;
  funcao: string;
  role: 'admin' | 'manager' | 'user';
  company_id: string;
  site_id?: string;
}

export interface EpiLookupItem {
  id: string;
  nome: string;
  ca: string;
  validade_ca: string | null;
  company_id: string;
}

export interface EpiSignatureInput {
  signature_data: string;
  signature_type: string;
  signer_name?: string;
}

export const epiAssignmentsService = {
  findPaginated: async (params?: {
    page?: number;
    limit?: number;
    status?: EpiAssignmentStatus;
    user_id?: string;
    epi_id?: string;
  }) => {
    const response = await api.get<PaginatedResponse<EpiAssignment>>(
      '/epi-assignments',
      {
        params: {
          page: params?.page ?? 1,
          limit: params?.limit ?? 20,
          ...(params?.status ? { status: params.status } : {}),
          ...(params?.user_id ? { user_id: params.user_id } : {}),
          ...(params?.epi_id ? { epi_id: params.epi_id } : {}),
        },
      },
    );
    return response.data;
  },

  findAll: async (params?: {
    status?: EpiAssignmentStatus;
    user_id?: string;
    epi_id?: string;
  }) => {
    return fetchAllPages({
      fetchPage: (page, limit) =>
        epiAssignmentsService.findPaginated({
          page,
          limit,
          status: params?.status,
          user_id: params?.user_id,
          epi_id: params?.epi_id,
        }),
      limit: 100,
      maxPages: 50,
    });
  },

  findLookupUsers: async (params?: {
    page?: number;
    limit?: number;
    search?: string;
  }): Promise<PaginatedResponse<EpiLookupUser>> => {
    const response = await api.get<PaginatedResponse<EpiLookupUser>>(
      '/epi-assignments/lookups/users',
      {
        params,
      },
    );
    return response.data;
  },

  findAllLookupUsers: async (search?: string): Promise<EpiLookupUser[]> => {
    return fetchAllPages({
      // Sem busca, o servidor devolve 1.000 por página; com busca, 100.
      fetchPage: (page) =>
        epiAssignmentsService.findLookupUsers({ page, search }),
      limit: search ? 100 : 1000,
      maxPages: 50,
      cacheKey: `GET:/epi-assignments/lookups/users?page=*&search=${
        search || 'all'
      }`,
    });
  },

  findLookupEpis: async (params?: {
    page?: number;
    limit?: number;
    search?: string;
  }): Promise<PaginatedResponse<EpiLookupItem>> => {
    const response = await api.get<PaginatedResponse<EpiLookupItem>>(
      '/epi-assignments/lookups/epis',
      {
        params,
      },
    );
    return response.data;
  },

  findAllLookupEpis: async (search?: string): Promise<EpiLookupItem[]> => {
    return fetchAllPages({
      fetchPage: (page, limit) =>
        epiAssignmentsService.findLookupEpis({ page, limit, search }),
      limit: 100,
      maxPages: 50,
      cacheKey: `GET:/epi-assignments/lookups/epis?page=*&limit=100&search=${
        search || 'all'
      }`,
    });
  },

  findOne: async (id: string) => {
    const response = await api.get<EpiAssignment>(`/epi-assignments/${id}`);
    return response.data;
  },

  getSummary: async () => {
    const response = await api.get<{
      total: number;
      entregue: number;
      devolvido: number;
      substituido: number;
      caExpirado: number;
    }>('/epi-assignments/summary');
    return response.data;
  },

  getPdfAccess: async (id: string): Promise<GovernedPdfAccessResponse> => {
    const response = await api.get<GovernedPdfAccessResponse>(
      `/epi-assignments/${id}/pdf`,
    );
    return response.data;
  },

  generateFinalPdf: async (
    id: string,
  ): Promise<GovernedPdfAccessResponse & { generated: boolean; degraded: boolean }> => {
    const response = await api.post<
      GovernedPdfAccessResponse & { generated: boolean; degraded: boolean }
    >(`/epi-assignments/${id}/generate-final-pdf`);
    return response.data;
  },

  create: async (payload: {
    epi_id: string;
    user_id: string;
    site_id?: string;
    contract_id?: string;
    quantidade?: number;
    observacoes?: string;
    assinatura_entrega: EpiSignatureInput;
  }) => {
    const response = await api.post<EpiAssignment>('/epi-assignments', payload);
    return response.data;
  },

  update: async (id: string, payload: Partial<EpiAssignment>) => {
    const response = await api.patch<EpiAssignment>(`/epi-assignments/${id}`, payload);
    return response.data;
  },

  returnAssignment: async (
    id: string,
    payload: {
      assinatura_devolucao: EpiSignatureInput;
      motivo_devolucao?: string;
      observacoes?: string;
    },
  ) => {
    const response = await api.post<EpiAssignment>(
      `/epi-assignments/${id}/return`,
      payload,
    );
    return response.data;
  },

  replaceAssignment: async (
    id: string,
    payload: {
      motivo_substituicao: string;
      observacoes?: string;
    },
  ) => {
    const response = await api.post<EpiAssignment>(
      `/epi-assignments/${id}/replace`,
      payload,
    );
    return response.data;
  },
};
