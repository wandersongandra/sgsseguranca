import api from "@/lib/api";
import type { GovernedPdfAccessResponse } from "@/lib/api/generated/governed-contracts.client";
import { fetchAllPages, PaginatedResponse } from "./pagination";
import { DocumentMailDispatchResponse } from "./mailService";
import { documentLabel, saveOrQueue } from "@/lib/offline-write";
import {
  consumeOfflineCache,
  createOfflineCacheContext,
  isOfflineRequestError,
  setOfflineCache,
  CACHE_TTL,
} from "@/lib/offline-cache";

export interface ChecklistItem {
  id?: string;
  item: string; // The question/label
  status:
    | boolean
    | "ok"
    | "nok"
    | "na"
    | "sim"
    | "nao"
    | "Pendente"
    | "Conforme"
    | "Não Conforme";
  tipo_resposta?: "sim_nao" | "conforme" | "texto" | "foto" | "sim_nao_na";
  obrigatorio?: boolean;
  peso?: number;
  resposta?: unknown;
  observacao?: string;
  fotos?: string[];
  topico_id?: string;
  topico_titulo?: string;
  topico_descricao?: string;
  ordem_topico?: number;
  ordem_item?: number;
  barreira_tipo?:
    | "humana"
    | "fisica"
    | "documental"
    | "isolamento"
    | "procedimental"
    | "organizacional";
  peso_barreira?: number;
  limite_ruptura?: number;
  criticidade?: "critico" | "alto" | "medio" | "baixo";
  bloqueia_operacao_quando_nc?: boolean;
  exige_foto_quando_nc?: boolean;
  exige_observacao_quando_nc?: boolean;
  acao_corretiva_imediata?: string;
  subitens?: ChecklistSubitem[];
}

export interface ChecklistSubitem {
  id?: string;
  texto: string;
  ordem?: number;
  resposta?: unknown;
  observacao?: string;
  status?:
    | boolean
    | "ok"
    | "nok"
    | "na"
    | "sim"
    | "nao"
    | "Pendente"
    | "Conforme"
    | "Não Conforme";
}

export interface ChecklistTopic {
  id?: string;
  titulo: string;
  descricao?: string;
  ordem?: number;
  barreira_tipo?:
    | "humana"
    | "fisica"
    | "documental"
    | "isolamento"
    | "procedimental"
    | "organizacional";
  peso_barreira?: number;
  limite_ruptura?: number;
  status_barreira?: "integra" | "degradada" | "rompida";
  controles_rompidos?: number;
  controles_degradados?: number;
  controles_pendentes?: number;
  bloqueia_operacao?: boolean;
  itens?: ChecklistItem[];
}

export interface Checklist {
  id: string;
  titulo: string;
  descricao?: string;
  equipamento?: string;
  maquina?: string;
  foto_equipamento?: string; // internal (governed ref "gst:..." or legacy data:); may be omitted from list/get responses. Use getEquipmentPhotoAccess() for URL.
  data: string;
  status: "Conforme" | "Não Conforme" | "Pendente";
  company_id: string;
  site_id: string;
  inspetor_id: string;
  itens: ChecklistItem[];
  topicos?: ChecklistTopic[];
  is_modelo?: boolean;
  ativo?: boolean;
  categoria?: string;
  periodicidade?: string;
  nivel_risco_padrao?: string;
  auditado_por_id?: string;
  data_auditoria?: string;
  resultado_auditoria?: string;
  notas_auditoria?: string;
  pdf_file_key?: string; // @internal - may be hidden/omitted in responses (governed storage). Do not rely for "has final". Use getPdfAccess().hasFinalPdf instead.
  pdf_folder_path?: string; // @internal - governed ref, hidden
  pdf_original_name?: string; // prefer from ChecklistPdfAccess response
  created_at: string;
  updated_at: string;
  site?: { id?: string; nome: string; company_id?: string; deleted_at?: string | null };
  inspetor?: { nome: string };
  auditado_por?: { nome: string };
  company?: { razao_social: string; logo_url?: string | null };
}

export type ChecklistPdfAccess = GovernedPdfAccessResponse;

export type ChecklistGenerateFinalPdfResult = ChecklistPdfAccess & {
  generated: boolean;
};

export interface ChecklistPhotoAccess {
  entityId: string;
  scope: "equipment" | "item";
  itemIndex: number | null;
  photoIndex: number | null;
  hasGovernedPhoto: true;
  availability: "ready" | "registered_without_signed_url";
  fileKey: string;
  originalName: string;
  mimeType: string;
  url: string | null;
  degraded: boolean;
  message: string | null;
}

export interface ChecklistPhotoAttachResult {
  entityId: string;
  scope: "equipment" | "item";
  itemIndex: number | null;
  photoIndex: number | null;
  storageMode: "governed-storage";
  degraded: false;
  message: string;
  photoReference: string;
  photo: {
    // @internal - fileKey omitted by backend for attach responses (uses governed photoReference for access);
    // kept for shape compat but should not be relied on; raw keys not exposed
    fileKey?: string;
    originalName: string;
    mimeType: string;
  };
  signaturesReset: boolean;
}

export const CHECKLIST_GOVERNED_PHOTO_REF_PREFIX = "gst:checklist-photo:";

const checklistWrite = (
  path: string,
  data: Partial<Checklist>,
  companyId?: string,
) => ({
  path,
  data,
  label: documentLabel("Checklist", data.titulo),
  companyId,
});

export const checklistsService = {
  findPaginated: async (params?: {
    onlyTemplates?: boolean;
    excludeTemplates?: boolean;
    category?: string;
    segment?:
      | "normativos"
      | "operacionais"
      | "equipamentos"
      | "veiculos"
      | "epis";
    page?: number;
    limit?: number;
  }) => {
    const query = {
      onlyTemplates: params?.onlyTemplates ? "true" : undefined,
      excludeTemplates: params?.excludeTemplates ? "true" : undefined,
      category: params?.category?.trim() || undefined,
      segment: params?.segment,
      page: params?.page ?? 1,
      limit: params?.limit ?? 20,
    };
    const cacheKey = `checklists.paginated.${JSON.stringify(query)}`;
    const cacheContext = createOfflineCacheContext();

    try {
      const response = await api.get<PaginatedResponse<Checklist>>(
        "/checklists",
        {
          params: query,
        },
      );
      setOfflineCache(cacheKey, response.data, CACHE_TTL.LIST, cacheContext);
      return response.data;
    } catch (error) {
      if (!isOfflineRequestError(error)) {
        throw error;
      }
      const cached =
        consumeOfflineCache<PaginatedResponse<Checklist>>(cacheKey, cacheContext);
      if (cached) return cached;
      throw error;
    }
  },

  findAll: async (options?: {
    onlyTemplates?: boolean;
    excludeTemplates?: boolean;
    category?: string;
    segment?:
      | "normativos"
      | "operacionais"
      | "equipamentos"
      | "veiculos"
      | "epis";
  }) => {
    const cacheKey = `checklists.all.${JSON.stringify(options || {})}`;
    const cacheContext = createOfflineCacheContext();
    try {
      const data = await fetchAllPages({
        fetchPage: (page, limit) =>
          checklistsService.findPaginated({
            ...options,
            page,
            limit,
          }),
        limit: 100,
        maxPages: 50,
      });
      setOfflineCache(cacheKey, data, CACHE_TTL.LIST, cacheContext);
      return data;
    } catch (error) {
      if (!isOfflineRequestError(error)) {
        throw error;
      }
      const cached = consumeOfflineCache<Checklist[]>(cacheKey, cacheContext);
      if (cached) return cached;
      throw error;
    }
  },

  findTemplates: async () => {
    return checklistsService.findAll({ onlyTemplates: true });
  },

  findModels: async () => {
    return checklistsService.findAll({ onlyTemplates: true });
  },

  findOne: async (id: string) => {
    const cacheKey = `checklists.one.${id}`;
    const cacheContext = createOfflineCacheContext();
    try {
      const response = await api.get<Checklist>(`/checklists/${id}`);
      setOfflineCache(cacheKey, response.data, CACHE_TTL.RECORD, cacheContext);
      return response.data;
    } catch (error) {
      if (!isOfflineRequestError(error)) {
        throw error;
      }
      const cached = consumeOfflineCache<Checklist>(cacheKey, cacheContext);
      if (cached) return cached;
      throw error;
    }
  },

  create: (
    data: Partial<Checklist>,
    companyId?: string,
    documentKey?: string,
  ) =>
    saveOrQueue<Checklist>({
      ...checklistWrite("/checklists", data, companyId),
      documentKey,
    }),

  update: (
    id: string,
    data: Partial<Checklist>,
    companyId?: string,
    baseUpdatedAt?: string,
  ) =>
    saveOrQueue<Checklist>({
      ...checklistWrite("/checklists", data, companyId),
      id,
      baseUpdatedAt,
    }),

  delete: async (id: string) => {
    await api.delete(`/checklists/${id}`);
  },

  sendEmail: async (
    id: string,
    to: string,
  ): Promise<DocumentMailDispatchResponse> => {
    const response = await api.post<DocumentMailDispatchResponse>(
      `/checklists/${id}/send-email`,
      { to },
    );
    return response.data;
  },

  getPdfAccess: async (id: string) => {
    const response = await api.get<ChecklistPdfAccess>(`/checklists/${id}/pdf`);
    return response.data;
  },

  listStoredFiles: async (filters?: {
    company_id?: string;
    year?: number;
    week?: number;
  }) => {
    const response = await api.get("/checklists/files/list", {
      params: filters,
    });
    return response.data;
  },

  downloadWeeklyBundle: async (filters: {
    company_id?: string;
    year: number;
    week: number;
  }) => {
    const response = await api.get("/checklists/files/weekly-bundle", {
      params: filters,
      responseType: "blob",
    });
    return response.data as Blob;
  },

  // Fluxo de modelos reutilizáveis
  getTemplates: async (): Promise<Checklist[]> => {
    return checklistsService.findAll({ onlyTemplates: true });
  },

  getModels: async (): Promise<Checklist[]> => {
    return checklistsService.findAll({ onlyTemplates: true });
  },

  getFilled: async (): Promise<Checklist[]> => {
    return checklistsService.findAll({ excludeTemplates: true });
  },

  fillFromModel: (
    modelId: string,
    data: Partial<Checklist>,
    companyId?: string,
    documentKey?: string,
  ) =>
    saveOrQueue<Checklist>({
      ...checklistWrite(
        `/checklists/fill-from-model/${modelId}`,
        data,
        companyId,
      ),
      documentKey,
    }),

  generateFinalPdf: async (
    id: string,
  ): Promise<ChecklistGenerateFinalPdfResult> => {
    const response = await api.post<ChecklistGenerateFinalPdfResult>(
      `/checklists/${id}/generate-final-pdf`,
    );
    return response.data;
  },

  downloadDraftPdf: async (
    id: string,
  ): Promise<{ blob: Blob; filename: string }> => {
    const response = await api.get<Blob>(`/checklists/${id}/draft-pdf`, {
      responseType: "blob",
    });
    const disposition = String(
      (response.headers as Record<string, unknown> | undefined)?.[
        "content-disposition"
      ] ?? "",
    );
    const match = /filename="?([^";\r\n]+)"?/i.exec(disposition);
    const filename = match?.[1]?.trim() || `checklist-${id}-rascunho.pdf`;
    return { blob: response.data, filename };
  },

  attachEquipmentPhoto: async (
    id: string,
    file: File,
  ): Promise<ChecklistPhotoAttachResult> => {
    const formData = new FormData();
    formData.append("file", file);
    const response = await api.post<ChecklistPhotoAttachResult>(
      `/checklists/${id}/equipment-photo`,
      formData,
      {
        headers: {
          "Content-Type": "multipart/form-data",
        },
      },
    );
    return response.data;
  },

  attachItemPhoto: async (
    id: string,
    itemIndex: number,
    file: File,
  ): Promise<ChecklistPhotoAttachResult> => {
    const formData = new FormData();
    formData.append("file", file);
    const response = await api.post<ChecklistPhotoAttachResult>(
      `/checklists/${id}/items/${itemIndex}/photos`,
      formData,
      {
        headers: {
          "Content-Type": "multipart/form-data",
        },
      },
    );
    return response.data;
  },

  getEquipmentPhotoAccess: async (
    id: string,
  ): Promise<ChecklistPhotoAccess> => {
    const response = await api.get<ChecklistPhotoAccess>(
      `/checklists/${id}/equipment-photo/access`,
    );
    return response.data;
  },

  getItemPhotoAccess: async (
    id: string,
    itemIndex: number,
    photoIndex: number,
  ): Promise<ChecklistPhotoAccess> => {
    const response = await api.get<ChecklistPhotoAccess>(
      `/checklists/${id}/items/${itemIndex}/photos/${photoIndex}/access`,
    );
    return response.data;
  },

  bootstrapActivityTemplates: async () => {
    const response = await api.post<{
      created: number;
      skipped: number;
      templates: Checklist[];
    }>("/checklists/templates/bootstrap");
    return response.data;
  },

  bootstrapPresetModels: async () => {
    const response = await api.post<{
      created: number;
      skipped: number;
      templates: Checklist[];
    }>("/checklists/models/bootstrap");
    return response.data;
  },

  importFromWord: async (file: File): Promise<Checklist> => {
    const formData = new FormData();
    formData.append("file", file);
    const response = await api.post<Checklist>(
      "/checklists/import-word",
      formData,
      {
        headers: { "Content-Type": "multipart/form-data" },
      },
    );
    return response.data;
  },
};
