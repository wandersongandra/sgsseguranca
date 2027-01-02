"use client";
import { logger } from "@/lib/logger";
import { extractApiErrorMessage, showApiError } from "@/lib/error-handler";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLatestRequest } from "@/hooks/useLatestRequest";
import { useDebounce } from "@/hooks/useDebounce";
import { toast } from "sonner";
import { PaginationControls } from "@/components/PaginationControls";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { catsService, CatRecord } from "@/services/catsService";
import { sitesService, Site } from "@/services/sitesService";
import { usersService, User } from "@/services/usersService";
import { openUrlInNewTab } from "@/lib/print-utils";
import { fetchGovernedPdfBlob } from "@/lib/pdf/fetchGovernedPdfBlob";
import { base64ToPdfFile } from "@/lib/pdf/pdfFile";
import {
  canIssueCatFinalPdf,
  resolveCatPdfAccess,
} from "@/lib/pdf/catGovernedPdfAccess";
import { useAuth } from "@/context/AuthContext";
import { formatCatalogOptionLabel, mergeSelectedRemovedOption } from "@/lib/removedCatalogOptions";
import { Permission } from '@/lib/permissions';
import { useCachedFetch } from "@/hooks/useCachedFetch";
import { CACHE_KEYS } from "@/lib/cache/cacheKeys";
import {
  Eye,
  FileDown,
  Mail,
  Pencil,
  Plus,
  ShieldCheck,
  Upload,
} from "lucide-react";
import {
  safeToLocaleString,
  toInputDateTimeValue,
  toIsoStringValue,
} from "@/lib/date/safeFormat";
import { ResponsiveDataList } from "@/components/ui/responsive-data-list";
import { Button } from "@/components/ui/button";
import { ModalBody, ModalFooter, ModalFrame, ModalHeader } from "@/components/ui/modal-frame";
import { CatMobileCard } from "./CatMobileCard";
const SendMailModal = dynamic(
  () =>
    import("@/components/SendMailModal").then((module) => module.SendMailModal),
  { ssr: false },
);

const SUMMARY_CACHE_TTL_MS = 60_000;
const LOOKUP_CACHE_TTL_MS = 5 * 60 * 1000;

export default function CatsPage() {
  const { loading: authLoading, hasPermission } = useAuth();
  const canViewCats = hasPermission(Permission.CAN_VIEW_CATS);
  const canManageCats = hasPermission(Permission.CAN_MANAGE_CATS);
  const catsSummaryCache = useCachedFetch(
    CACHE_KEYS.catsSummary,
    catsService.getSummary,
    SUMMARY_CACHE_TTL_MS,
  );
  const sitesLookupCache = useCachedFetch(
    CACHE_KEYS.catsSitesLookup,
    sitesService.findPaginated,
    LOOKUP_CACHE_TTL_MS,
  );
  const workersLookupCache = useCachedFetch(
    CACHE_KEYS.catsWorkersLookup,
    usersService.findPaginated,
    LOOKUP_CACHE_TTL_MS,
  );
  const [cats, setCats] = useState<CatRecord[]>([]);
  const [workerOptions, setWorkerOptions] = useState<User[]>([]);
  const [selectedWorker, setSelectedWorker] = useState<User | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [storedSite, setStoredSite] = useState<Site | null>(null);
  const [sitesLoaded, setSitesLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [workerSearch, setWorkerSearch] = useState("");
  const [siteSearch, setSiteSearch] = useState("");
  const deferredWorkerSearch = useDebounce(workerSearch);
  const deferredSiteSearch = useDebounce(siteSearch);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  const handlePrevPage = useCallback(() => {
    setPage((current) => Math.max(1, current - 1));
  }, [setPage]);

  const handleNextPage = useCallback(() => {
    setPage((current) => Math.min(lastPage, current + 1));
  }, [lastPage, setPage]);
  const [summary, setSummary] = useState({
    total: 0,
    aberta: 0,
    investigacao: 0,
    fechada: 0,
  });
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatNumber, setEditingCatNumber] = useState<string | null>(null);
  const [mailModalOpen, setMailModalOpen] = useState(false);
  const [workflowModal, setWorkflowModal] = useState<{ cat: CatRecord; mode: "investigate" | "close" } | null>(null);
  const [workflowPrimary, setWorkflowPrimary] = useState("");
  const [workflowSecondary, setWorkflowSecondary] = useState("");
  const [workflowSaving, setWorkflowSaving] = useState(false);
  const [mailPayload, setMailPayload] = useState<{
    name: string;
    filename: string;
    base64?: string;
    storedDocument?: {
      documentId: string;
      documentType: string;
    };
  } | null>(null);
  const [form, setForm] = useState({
    data_ocorrencia: toInputDateTimeValue(new Date()),
    tipo: "tipico",
    gravidade: "moderada",
    descricao: "",
    local_ocorrencia: "",
    worker_id: "",
    site_id: "",
    acao_imediata: "",
  });

  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const sitesMap = useMemo(
    () => new Map(sites.map((item) => [item.id, item.nome])),
    [sites],
  );
  const availableWorkers = useMemo(() => {
    if (!selectedWorker) {
      return workerOptions;
    }

    return [
      selectedWorker,
      ...workerOptions.filter((item) => item.id !== selectedWorker.id),
    ];
  }, [selectedWorker, workerOptions]);

  const beginCatsRequest = useLatestRequest();
  const loadCats = useCallback(async () => {
    const isLatest = beginCatsRequest();
    if (!canViewCats) {
      setCats([]);
      setTotal(0);
      setLastPage(1);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const catsPage = await catsService.findPaginated({ page, limit: 20 });
      if (!isLatest()) return;
      setCats(catsPage.data);
      setTotal(catsPage.total);
      setLastPage(catsPage.lastPage);
    } catch (error) {
      if (!isLatest()) return;
      logger.error("Erro ao carregar CATs:", error);
      showApiError(error, "Erro ao carregar fluxo de CAT.");
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginCatsRequest, canViewCats, page]);

  const loadSummary = useCallback(async () => {
    if (!canViewCats) {
      setSummary({
        total: 0,
        aberta: 0,
        investigacao: 0,
        fechada: 0,
      });
      return;
    }

    try {
      const summaryData = await catsSummaryCache.fetch();
      setSummary(summaryData);
    } catch (error) {
      logger.error("Erro ao carregar resumo de CATs:", error);
    }
  }, [canViewCats, catsSummaryCache]);

  useEffect(() => {
    void loadCats();
  }, [loadCats]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const beginSitesRequest = useLatestRequest();
  useEffect(() => {
    if (!canManageCats) {
      setSites([]);
      setSitesLoaded(false);
      return;
    }

    const loadSites = async () => {
      const isLatest = beginSitesRequest();
      try {
        const cachedSitesPage = await sitesLookupCache.fetch({
          page: 1,
          limit: 25,
          search: deferredSiteSearch || undefined,
        });
        if (!isLatest()) return;
        let nextSites = cachedSitesPage.data;
        if (
          form.site_id &&
          !nextSites.some((item) => item.id === form.site_id)
        ) {
          try {
            const selectedSite = await sitesService.findOne(form.site_id);
            nextSites = dedupeById([selectedSite, ...nextSites]);
          } catch {
            nextSites = dedupeById(nextSites);
          }
        } else {
          nextSites = dedupeById(nextSites);
        }
        if (!isLatest()) return;
        setSites(nextSites);
        setSitesLoaded(true);
      } catch (error) {
        if (!isLatest()) return;
        logger.error("Erro ao carregar obras/setores:", error);
        showApiError(error, "Erro ao carregar obras/setores.");
      }
    };

    void loadSites();
  }, [beginSitesRequest, canManageCats, deferredSiteSearch, form.site_id, sitesLookupCache]);

  const beginWorkersRequest = useLatestRequest();
  useEffect(() => {
    if (!canManageCats) {
      setWorkerOptions([]);
      return;
    }

    const loadWorkers = async () => {
      const isLatest = beginWorkersRequest();
      try {
        const workersPage = await workersLookupCache.fetch({
          page: 1,
          limit: 20,
          search: deferredWorkerSearch || undefined,
        });
        if (!isLatest()) return;
        setWorkerOptions(workersPage.data);
      } catch (error) {
        if (!isLatest()) return;
        logger.error("Erro ao carregar colaboradores da CAT:", error);
        showApiError(error, "Erro ao carregar colaboradores.");
      }
    };

    void loadWorkers();
  }, [beginWorkersRequest, canManageCats, deferredWorkerSearch, workersLookupCache]);

  const resetCatForm = useCallback(() => {
    setStoredSite(null);
    setForm({
      data_ocorrencia: toInputDateTimeValue(new Date()),
      tipo: "tipico",
      gravidade: "moderada",
      descricao: "",
      local_ocorrencia: "",
      worker_id: "",
      site_id: "",
      acao_imediata: "",
    });
    setSelectedWorker(null);
    setWorkerSearch("");
    setEditingCatId(null);
    setEditingCatNumber(null);
  }, []);

  const handleSubmitForm = async () => {
    if (!canManageCats) {
      toast.error("Você não tem permissão para gerenciar CAT.");
      return;
    }

    if (!form.descricao.trim()) {
      toast.error("Descrição da CAT é obrigatória.");
      return;
    }

    const occurrenceAt = toIsoStringValue(form.data_ocorrencia);
    if (!occurrenceAt) {
      toast.error("Data da ocorrência inválida.");
      return;
    }

    const payload = {
      data_ocorrencia: occurrenceAt,
      tipo: form.tipo as CatRecord["tipo"],
      gravidade: form.gravidade as CatRecord["gravidade"],
      descricao: form.descricao,
      local_ocorrencia: form.local_ocorrencia || undefined,
      worker_id: form.worker_id || undefined,
      site_id: form.site_id || undefined,
      acao_imediata: form.acao_imediata || undefined,
    };

    try {
      setCreating(true);
      if (editingCatId) {
        await catsService.update(editingCatId, payload);
        toast.success("CAT atualizada com sucesso.");
      } else {
        await catsService.create(payload);
        toast.success("CAT aberta com sucesso.");
      }
      catsSummaryCache.invalidate();
      resetCatForm();
      if (page !== 1) {
        setPage(1);
        return;
      }
      await loadCats();
      void loadSummary();
    } catch (error) {
      logger.error("Erro ao salvar CAT:", error);
      showApiError(error, "Não foi possível salvar a CAT.");
    } finally {
      setCreating(false);
    }
  };

  const handleStartInvestigation = (cat: CatRecord) => {
    if (!canManageCats) {
      toast.error("Você não tem permissão para investigar CAT.");
      return;
    }
    setWorkflowPrimary(cat.investigacao_detalhes || "");
    setWorkflowSecondary(cat.causa_raiz || "");
    setWorkflowModal({ cat, mode: "investigate" });
  };

  const handleClose = (cat: CatRecord) => {
    if (!canManageCats) {
      toast.error("Você não tem permissão para fechar CAT.");
      return;
    }
    setWorkflowPrimary(cat.plano_acao_fechamento || "");
    setWorkflowSecondary(cat.licoes_aprendidas || "");
    setWorkflowModal({ cat, mode: "close" });
  };

  const confirmWorkflow = async () => {
    if (!workflowModal || !workflowPrimary.trim()) return;
    const { cat, mode } = workflowModal;
    try {
      setWorkflowSaving(true);
      if (mode === "investigate") {
        await catsService.startInvestigation(cat.id, {
          investigacao_detalhes: workflowPrimary.trim(),
          causa_raiz: workflowSecondary.trim() || undefined,
        });
      } else {
        await catsService.close(cat.id, {
          plano_acao_fechamento: workflowPrimary.trim(),
          licoes_aprendidas: workflowSecondary.trim() || undefined,
        });
      }
      catsSummaryCache.invalidate();
      toast.success(mode === "investigate" ? "CAT movida para investigação." : "CAT fechada com sucesso.");
      setWorkflowModal(null);
      await loadCats();
      void loadSummary();
    } catch (error) {
      logger.error("Erro ao atualizar fluxo da CAT:", error);
      toast.error(
        await extractApiErrorMessage(
          error,
          "Falha ao atualizar o fluxo da CAT.",
        ),
      );
      const status = (error as { response?: { status?: number } })?.response
        ?.status;
      if (status === 409) {
        // Outra operação alterou a CAT: o modal continua aberto para não perder
        // o texto digitado, e a lista é recarregada com o estado atual.
        void loadCats();
      }
    } finally {
      setWorkflowSaving(false);
    }
  };

  const handleUploadAttachment = async (catId: string, file?: File) => {
    if (!canManageCats) {
      toast.error("Você não tem permissão para anexar arquivos na CAT.");
      return;
    }

    if (!file) {
      return;
    }
    try {
      await catsService.uploadAttachment(catId, file, "geral");
      toast.success("Anexo enviado.");
      await loadCats();
    } catch (error) {
      logger.error("Erro ao enviar anexo:", error);
      showApiError(error, "Falha ao anexar arquivo na CAT.");
    } finally {
      const input = fileInputRefs.current[catId];
      if (input) {
        input.value = "";
      }
    }
  };

  const handleOpenAttachment = async (catId: string, attachmentId: string) => {
    try {
      const access = await catsService.getAttachmentAccess(catId, attachmentId);
      openUrlInNewTab(access.url);
    } catch (error) {
      logger.error("Erro ao abrir anexo:", error);
      showApiError(error, "Não foi possível abrir o anexo.");
    }
  };

  const handleOpenGovernedPdf = async (cat: CatRecord) => {
    try {
      const access = await catsService.getPdfAccess(cat.id);
      const resolution = resolveCatPdfAccess(access, Boolean(cat.pdf_file_key));
      if (resolution.kind !== "stored") {
        toast.error(resolution.message);
        return;
      }

      const { blob } = await fetchGovernedPdfBlob(resolution.url);
      openUrlInNewTab(URL.createObjectURL(blob));
    } catch (error) {
      logger.error("Erro ao abrir PDF final governado da CAT:", error);
      showApiError(error, "Não foi possível abrir o PDF final governado da CAT.");
    }
  };

  const handleIssueFinalPdf = async (cat: CatRecord) => {
    if (!canManageCats) {
      toast.error("Você não tem permissão para emitir o PDF final governado.");
      return;
    }

    try {
      const access = await catsService.getPdfAccess(cat.id);
      const hasStoredFileKey = Boolean(cat.pdf_file_key);
      const resolution = resolveCatPdfAccess(access, hasStoredFileKey);
      if (resolution.kind === "stored") {
        const { blob } = await fetchGovernedPdfBlob(resolution.url);
        openUrlInNewTab(URL.createObjectURL(blob));
        return;
      }

      if (!canIssueCatFinalPdf(access, hasStoredFileKey)) {
        toast.error(resolution.message);
        return;
      }

      const fullCat = await catsService.findOne(cat.id);
      const { generateCatPdf } = await import("@/lib/pdf/catGenerator");
      const result = await generateCatPdf(fullCat, {
        save: false,
        output: "base64",
        draftWatermark: false,
      });
      if (!result?.base64) {
        throw new Error("Falha ao emitir o PDF final da CAT.");
      }

      const filename = `${(cat.numero || `cat-${cat.id}`).replace(
        /[^\w.-]+/g,
        "-",
      )}.pdf`;
      const issued = await catsService.attachFinalPdf(
        cat.id,
        base64ToPdfFile(result.base64, filename),
      );
      if (issued.degraded) {
        toast.warning(issued.message);
      } else {
        toast.success(issued.message);
      }
      await loadCats();

      const issuedAccess = await catsService.getPdfAccess(cat.id);
      const issuedResolution = resolveCatPdfAccess(
        issuedAccess,
        Boolean(issued.fileKey),
      );
      if (issuedResolution.kind !== "stored") {
        toast.error(issuedResolution.message);
        return;
      }

      const { blob } = await fetchGovernedPdfBlob(issuedResolution.url);
      openUrlInNewTab(URL.createObjectURL(blob));
    } catch (error) {
      logger.error("Erro ao emitir PDF final governado da CAT:", error);
      toast.error(
        error instanceof Error
          ? error.message
          : "Não foi possível emitir o PDF final governado da CAT.",
      );
    }
  };

  const handlePrepareEmail = async (cat: CatRecord) => {
    try {
      const access = await catsService.getPdfAccess(cat.id);
      const resolution = resolveCatPdfAccess(access, Boolean(cat.pdf_file_key));
      if (resolution.kind !== "stored") {
        toast.error(resolution.message);
        return;
      }

      setMailPayload({
        name: `CAT ${cat.numero}`,
        filename: access.originalName || `${cat.numero || `cat-${cat.id}`}.pdf`,
        storedDocument: {
          documentId: cat.id,
          documentType: "CAT",
        },
      });
      setMailModalOpen(true);
    } catch (error) {
      logger.error("Erro ao preparar envio de e-mail da CAT:", error);
      showApiError(error, "Não foi possível preparar o envio por e-mail da CAT.");
    }
  };

  const handleDownloadPdf = async (cat: CatRecord) => {
    try {
      const source = await catsService.downloadPdf(cat.id);
      toast.success(
        source === "stored"
          ? "PDF final governado pronto para download."
          : "Prévia local da CAT, com marca d'água, pronta para download.",
      );
    } catch (error) {
      logger.error("Erro ao disponibilizar PDF da CAT:", error);
      toast.error(
        error instanceof Error
          ? error.message
          : "Não foi possível disponibilizar o PDF da CAT.",
      );
    }
  };

  const handleEdit = (cat: CatRecord) => {
    if (!canManageCats) {
      toast.error("Você não tem permissão para editar CAT.");
      return;
    }
    if (cat.status === "fechada") {
      toast.error("CAT fechada não pode ser editada.");
      return;
    }

    setEditingCatId(cat.id);
    setEditingCatNumber(cat.numero);
    setForm({
      data_ocorrencia: toDateTimeLocalValue(cat.data_ocorrencia),
      tipo: cat.tipo,
      gravidade: cat.gravidade,
      descricao: cat.descricao || "",
      local_ocorrencia: cat.local_ocorrencia || "",
      worker_id: cat.worker_id || "",
      site_id: cat.site_id || "",
      acao_imediata: cat.acao_imediata || "",
    });
    if (cat.worker) {
      setSelectedWorker(cat.worker as User);
    }
    setStoredSite(
      cat.site
        ? {
            id: cat.site.id || cat.site_id || "",
            nome: cat.site.nome,
            company_id: cat.company_id,
            deleted_at: cat.site.deleted_at ?? null,
            created_at: "",
            updated_at: "",
          }
        : null,
    );
  };

  if (authLoading) {
    return (
      <div className="ds-system-scope">
        <div className="ds-surface-card p-4">
          <p className="text-sm text-[var(--ds-color-text-secondary)]">
            Carregando permissões...
          </p>
        </div>
      </div>
    );
  }

  if (!canViewCats) {
    return (
      <div className="ds-system-scope">
        <div className="ds-surface-card p-4">
          <h1 className="text-2xl font-bold text-[var(--ds-color-text-primary)]">
            CAT - Acidente de Trabalho
          </h1>
          <p className="mt-2 text-sm text-[var(--ds-color-text-secondary)]">
            Você não tem permissão para visualizar o fluxo de CAT.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="ds-system-scope space-y-6">
      <div className="ds-surface-card p-4">
        <h1 className="text-2xl font-bold text-[var(--ds-color-text-primary)]">
          CAT - Acidente de Trabalho
        </h1>
        <p className="text-[var(--ds-color-text-secondary)]">
          Fluxo completo: abertura, investigação, fechamento e anexos.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi title="Total" value={summary.total} />
        <Kpi title="Abertas" value={summary.aberta} />
        <Kpi title="Em investigação" value={summary.investigacao} />
        <Kpi title="Fechadas" value={summary.fechada} />
      </div>

      {canManageCats ? (
        <div className="ds-surface-card p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-[var(--ds-color-text-secondary)]">
            {editingCatId
              ? `Editar CAT ${editingCatNumber || ""}`
              : "Abrir CAT"}
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
            <input
              type="datetime-local"
              value={form.data_ocorrencia}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  data_ocorrencia: e.target.value,
                }))
              }
              className="rounded-md border px-3 py-2 text-sm"
            />
            <select
              value={form.tipo}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, tipo: e.target.value }))
              }
              className="rounded-md border px-3 py-2 text-sm"
            >
              <option value="tipico">Típico</option>
              <option value="trajeto">Trajeto</option>
              <option value="doenca_ocupacional">Doença ocupacional</option>
              <option value="outros">Outros</option>
            </select>
            <select
              value={form.gravidade}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, gravidade: e.target.value }))
              }
              className="rounded-md border px-3 py-2 text-sm"
            >
              <option value="leve">Leve</option>
              <option value="moderada">Moderada</option>
              <option value="grave">Grave</option>
              <option value="fatal">Fatal</option>
            </select>
            <select
              value={form.worker_id}
              onChange={(e) => {
                const value = e.target.value;
                setSelectedWorker(
                  availableWorkers.find((item) => item.id === value) || null,
                );
                setForm((prev) => ({ ...prev, worker_id: value }));
              }}
              className="rounded-md border px-3 py-2 text-sm"
            >
              <option value="">Colaborador</option>
              {availableWorkers.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.nome}
                </option>
              ))}
            </select>
            <select
              value={form.site_id}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, site_id: e.target.value }))
              }
              className="rounded-md border px-3 py-2 text-sm"
            >
              <option value="">Obra/Setor</option>
              {mergeSelectedRemovedOption(
                sites,
                storedSite,
                form.site_id,
                sitesLoaded,
              ).map((item) => (
                <option key={item.id} value={item.id}>
                  {formatCatalogOptionLabel(item.nome, item.isRemoved)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handleSubmitForm()}
              disabled={creating}
              className="flex items-center justify-center rounded-md bg-[var(--ds-color-action-primary)] px-3 py-2 text-sm font-medium text-white hover:bg-[var(--ds-color-action-primary-hover)] disabled:opacity-60"
            >
              <Plus className="mr-2 h-4 w-4" />
              {creating
                ? "Salvando..."
                : editingCatId
                  ? "Salvar alterações"
                  : "Abrir"}
            </button>
            {editingCatId ? (
              <button
                type="button"
                onClick={resetCatForm}
                className="rounded-md border px-3 py-2 text-sm text-[var(--ds-color-text-secondary)] hover:bg-[var(--ds-color-surface-muted)]"
              >
                Cancelar edição
              </button>
            ) : null}
            <input
              type="text"
              value={workerSearch}
              onChange={(e) => setWorkerSearch(e.target.value)}
              placeholder="Buscar colaborador"
              className="rounded-md border px-3 py-2 text-sm md:col-span-2"
            />
            <input
              type="text"
              value={siteSearch}
              onChange={(e) => setSiteSearch(e.target.value)}
              placeholder="Buscar obra/setor"
              className="rounded-md border px-3 py-2 text-sm md:col-span-2"
            />
            <input
              type="text"
              value={form.local_ocorrencia}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  local_ocorrencia: e.target.value,
                }))
              }
              placeholder="Local da ocorrência"
              className="rounded-md border px-3 py-2 text-sm md:col-span-1"
            />
            <input
              type="text"
              value={form.acao_imediata}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, acao_imediata: e.target.value }))
              }
              placeholder="Ação imediata"
              className="rounded-md border px-3 py-2 text-sm md:col-span-1"
            />
            <input
              type="text"
              value={form.descricao}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, descricao: e.target.value }))
              }
              placeholder="Descrição da ocorrência"
              className="rounded-md border px-3 py-2 text-sm md:col-span-6"
            />
          </div>
        </div>
      ) : null}

      <div className="ds-surface-card">
        <ResponsiveDataList
          items={cats}
          getKey={(cat) => cat.id}
          loading={loading ? <p className="p-6 text-center text-sm">Carregando CATs...</p> : undefined}
          empty={<p className="p-6 text-center text-sm text-[var(--ds-color-text-secondary)]">Nenhuma CAT registrada.</p>}
          mobileClassName="space-y-3 p-3"
          mobile={(cat) => (
            <CatMobileCard
              cat={cat}
              location={cat.local_ocorrencia || cat.site?.nome || sitesMap.get(cat.site_id || "") || "-"}
              canManage={canManageCats}
              onOpenAttachment={(catId, attachmentId) => void handleOpenAttachment(catId, attachmentId)}
              onUploadAttachment={(catId, file) => void handleUploadAttachment(catId, file)}
              onLocalPdf={(item) => void handleDownloadPdf(item)}
              onGovernedPdf={(item) =>
                void (item.pdf_file_key
                  ? handleOpenGovernedPdf(item)
                  : handleIssueFinalPdf(item))
              }
              onEmail={(item) => void handlePrepareEmail(item)}
              onEdit={handleEdit}
              onInvestigate={handleStartInvestigation}
              onClose={handleClose}
            />
          )}
          desktop={() => (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Número</TableHead>
              <TableHead>Data</TableHead>
              <TableHead>Colaborador</TableHead>
              <TableHead>Local</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Anexos</TableHead>
              <TableHead className="text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="py-8 text-center text-[var(--ds-color-text-secondary)]"
                >
                  Carregando CATs...
                </TableCell>
              </TableRow>
            ) : cats.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="py-8 text-center text-[var(--ds-color-text-secondary)]"
                >
                  Nenhuma CAT registrada.
                </TableCell>
              </TableRow>
            ) : (
              cats.map((cat) => (
                <TableRow key={cat.id}>
                  <TableCell className="font-medium">{cat.numero}</TableCell>
                  <TableCell>
                    {safeToLocaleString(
                      cat.data_ocorrencia,
                      "pt-BR",
                      undefined,
                      "—",
                    )}
                  </TableCell>
                  <TableCell>{cat.worker?.nome || "-"}</TableCell>
                  <TableCell>
                    {cat.local_ocorrencia ||
                      cat.site?.nome ||
                      sitesMap.get(cat.site_id || "") ||
                      "-"}
                  </TableCell>
                  <TableCell>{cat.status}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      {(cat.attachments || []).slice(0, 2).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() =>
                            void handleOpenAttachment(cat.id, item.id)
                          }
                          className="rounded border border-[var(--ds-color-border-default)] px-2 py-0.5 text-xs text-[var(--ds-color-text-primary)] hover:bg-[var(--ds-color-primary-subtle)]"
                        >
                          <Eye className="mr-1 inline h-3 w-3" />
                          {item.file_name}
                        </button>
                      ))}
                      {cat.attachments && cat.attachments.length > 2 && (
                        <span className="text-xs text-[var(--ds-color-text-secondary)]">
                          +{cat.attachments.length - 2}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-2">
                      {canManageCats ? (
                        <>
                          <input
                            type="file"
                            aria-label="Selecionar anexo da CAT"
                            ref={(el) => {
                              fileInputRefs.current[cat.id] = el;
                            }}
                            className="hidden"
                            onChange={(event) =>
                              void handleUploadAttachment(
                                cat.id,
                                event.target.files?.[0],
                              )
                            }
                          />
                          <button
                            type="button"
                            className="rounded border px-2 py-1 text-xs text-[var(--ds-color-text-secondary)] hover:bg-[var(--ds-color-surface-muted)]"
                            onClick={() =>
                              fileInputRefs.current[cat.id]?.click()
                            }
                          >
                            <Upload className="mr-1 inline h-3 w-3" />
                            Anexar
                          </button>
                        </>
                      ) : null}
                      <button
                        type="button"
                        className="rounded border px-2 py-1 text-xs text-[var(--ds-color-text-secondary)] hover:bg-[var(--ds-color-surface-muted)]"
                        onClick={() => void handleDownloadPdf(cat)}
                      >
                        <FileDown className="mr-1 inline h-3 w-3" />
                        Baixar PDF
                      </button>
                      <button
                        type="button"
                        className="rounded border px-2 py-1 text-xs text-[var(--ds-color-text-primary)] hover:bg-[var(--ds-color-primary-subtle)]"
                        onClick={() =>
                          void (cat.pdf_file_key
                            ? handleOpenGovernedPdf(cat)
                            : handleIssueFinalPdf(cat))
                        }
                        disabled={!cat.pdf_file_key && !canManageCats}
                        title={
                          cat.pdf_file_key
                            ? "Abrir PDF final governado"
                            : canManageCats
                              ? "Emitir o PDF final governado uma única vez"
                              : "PDF final indisponível; solicite emissão autorizada"
                        }
                      >
                        <ShieldCheck className="mr-1 inline h-3 w-3 text-[var(--ds-color-success)]" />
                        {cat.pdf_file_key
                          ? "PDF final"
                          : canManageCats
                            ? "Emitir final"
                            : "Final indisponível"}
                      </button>
                      <button
                        type="button"
                        className="rounded border px-2 py-1 text-xs text-[var(--ds-color-text-secondary)] hover:bg-[var(--ds-color-surface-muted)]"
                        onClick={() => void handlePrepareEmail(cat)}
                      >
                        <Mail className="mr-1 inline h-3 w-3" />
                        E-mail
                      </button>
                      {canManageCats && cat.status !== "fechada" ? (
                        <button
                          type="button"
                          className="rounded border px-2 py-1 text-xs text-[var(--ds-color-text-secondary)] hover:bg-[var(--ds-color-surface-muted)]"
                          onClick={() => handleEdit(cat)}
                        >
                          <Pencil className="mr-1 inline h-3 w-3" />
                          Editar
                        </button>
                      ) : null}
                      {canManageCats && cat.status !== "fechada" && (
                        <button
                          type="button"
                          className="rounded border px-2 py-1 text-xs text-[var(--ds-color-text-primary)] hover:bg-[var(--ds-color-primary-subtle)]"
                          onClick={() => void handleStartInvestigation(cat)}
                        >
                          Investigar
                        </button>
                      )}
                      {canManageCats && cat.status !== "fechada" && (
                        <button
                          type="button"
                          className="rounded border px-2 py-1 text-xs text-[var(--ds-color-success)] hover:bg-[var(--ds-color-success-subtle)]"
                          onClick={() => void handleClose(cat)}
                        >
                          Fechar
                        </button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
          )}
        />
        {!loading && cats.length > 0 ? (
          <PaginationControls
            page={page}
            lastPage={lastPage}
            total={total}
            onPrev={handlePrevPage}
            onNext={handleNextPage}
          />
        ) : null}
      </div>

      {mailPayload ? (
        <SendMailModal
          isOpen={mailModalOpen}
          onClose={() => {
            setMailModalOpen(false);
            setMailPayload(null);
          }}
          documentName={mailPayload.name}
          filename={mailPayload.filename}
          base64={mailPayload.base64}
          storedDocument={mailPayload.storedDocument}
        />
      ) : null}
      <ModalFrame isOpen={Boolean(workflowModal)} onClose={() => !workflowSaving && setWorkflowModal(null)} shellClassName="max-w-lg">
        <form onSubmit={(event) => { event.preventDefault(); void confirmWorkflow(); }}>
          <ModalHeader title={workflowModal?.mode === "close" ? `Fechar CAT ${workflowModal.cat.numero}` : `Investigar CAT ${workflowModal?.cat.numero || ""}`} description="Registre as informações para manter a rastreabilidade." onClose={() => !workflowSaving && setWorkflowModal(null)} />
          <ModalBody className="space-y-4"><div><label htmlFor="cat-workflow-primary" className="mb-1 block text-sm font-medium">{workflowModal?.mode === "close" ? "Plano de ação *" : "Detalhes da investigação *"}</label><textarea id="cat-workflow-primary" required rows={4} value={workflowPrimary} onChange={(e) => setWorkflowPrimary(e.target.value)} className="min-h-24 w-full rounded-md border p-3" /></div><div><label htmlFor="cat-workflow-secondary" className="mb-1 block text-sm font-medium">{workflowModal?.mode === "close" ? "Lições aprendidas" : "Causa raiz"}</label><textarea id="cat-workflow-secondary" rows={3} value={workflowSecondary} onChange={(e) => setWorkflowSecondary(e.target.value)} className="w-full rounded-md border p-3" /></div></ModalBody>
          <ModalFooter><Button variant="outline" onClick={() => setWorkflowModal(null)} disabled={workflowSaving}>Cancelar</Button><Button type="submit" loading={workflowSaving} disabled={!workflowPrimary.trim()}>{workflowModal?.mode === "close" ? "Fechar CAT" : "Iniciar investigação"}</Button></ModalFooter>
        </form>
      </ModalFrame>
    </div>
  );
}

function Kpi({ title, value }: { title: string; value: number }) {
  return (
    <div className="ds-surface-card p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ds-color-text-secondary)]">
        {title}
      </p>
      <p className="mt-1 text-2xl font-bold text-[var(--ds-color-text-primary)]">
        {value}
      </p>
    </div>
  );
}

function dedupeById<T extends { id: string }>(items: T[]) {
  return Array.from(new Map(items.map((item) => [item.id, item])).values());
}

function toDateTimeLocalValue(value?: string) {
  return toInputDateTimeValue(value, toInputDateTimeValue(new Date()));
}
