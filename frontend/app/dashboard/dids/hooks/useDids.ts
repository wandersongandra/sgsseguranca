'use client';
import { logger } from '@/lib/logger';

import { useCallback, useRef, useEffect, useMemo, useState } from 'react';
import { useLatestRequest } from '@/hooks/useLatestRequest';
import { useDebounce } from '@/hooks/useDebounce';
import { ptBR } from 'date-fns/locale';
import { toast } from 'sonner';
import {
  DID_ALLOWED_TRANSITIONS,
  DID_STATUS_LABEL,
  didsService,
  type Did,
  type DidStatus,
} from '@/services/didsService';
import { fetchGovernedPdfBlob } from '@/lib/pdf/fetchGovernedPdfBlob';
import { openPdfForPrint, openUrlInNewTab } from '@/lib/print-utils';
import { buildPdfFilename } from '@/lib/pdf-system/core/format';
import { getFormErrorMessage, showApiError } from '@/lib/error-handler';
import { safeFormatDate } from '@/lib/date/safeFormat';
import { runWithMutationLock } from '@/lib/mutation-lock';
import { formatCountLabel } from '@/lib/count-label';

type UseDidsOptions = {
  canManageDids: boolean;
};

export function useDids({ canManageDids }: UseDidsOptions) {
  const [dids, setDids] = useState<Did[]>([]);
const timerRef = useRef<number | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDebounce(searchTerm);
  const [statusFilter, setStatusFilter] = useState<'all' | DidStatus>('all');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);
  const [busyDidId, setBusyDidId] = useState<string | null>(null);
  const deleteMutationLock = useRef(false);
  const [isMailModalOpen, setIsMailModalOpen] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<{
    name: string;
    filename: string;
    base64?: string;
    storedDocument?: {
      documentId: string;
      documentType: string;
    };
  } | null>(null);

  const beginDidsRequest = useLatestRequest();
  const loadDids = useCallback(async () => {
    const isLatest = beginDidsRequest();
    try {
      setLoading(true);
      setLoadError(null);
      const response = await didsService.findPaginated({
        page,
        limit: 10,
        search: deferredSearchTerm || undefined,
        status: statusFilter === 'all' ? undefined : statusFilter,
      });
      if (!isLatest()) return;
      setDids(response.data);
      setTotal(response.total);
      setLastPage(response.lastPage);
    } catch (error) {
      if (!isLatest()) return;
      setLoadError('Não foi possível carregar a lista do Início do Dia.');
      showApiError(error, 'Erro ao carregar Diálogos do Início do Dia.');
      logger.error(error);
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginDidsRequest, deferredSearchTerm, page, statusFilter]);

  useEffect(() => {

    const timer = timerRef.current;


    return () => {

      if (timer) {

        clearTimeout(timer);

      }

    };

  }, []);

useEffect(() => {
    void loadDids();
  }, [loadDids]);

  useEffect(() => {
    setPage(1);
  }, [deferredSearchTerm, statusFilter]);

  const summary = useMemo(
    () => ({
      total,
      alinhados: dids.filter((item) => item.status === 'alinhado').length,
      executados: dids.filter((item) => item.status === 'executado').length,
      pdfs: dids.filter((item) => Boolean(item.pdf_file_key)).length,
    }),
    [dids, total],
  );

  const getAllowedStatusTransitions = useCallback((did: Did): DidStatus[] => {
    if (did.pdf_file_key) {
      return [];
    }
    return DID_ALLOWED_TRANSITIONS[did.status] || [];
  }, []);

  const buildDidFilename = useCallback(
    (did: Did) => buildPdfFilename('DID', did.titulo || 'did', did.data),
    [],
  );

  const ensureGovernedPdf = useCallback(
    async (did: Did) => {
      const existingAccess = await didsService.getPdfAccess(did.id);
      if (existingAccess.hasFinalPdf || did.pdf_file_key) {
        return existingAccess;
      }

      if (!canManageDids) {
        throw new Error(
          'Você não tem permissão para emitir o PDF final deste documento.',
        );
      }

      if (did.status === 'rascunho') {
        throw new Error(
          'O DID precisa ser movido para "Alinhado" antes da emissão do PDF final.',
        );
      }

      const result = await didsService.generateFinalPdf(did.id);
      if (result.generated) {
        await loadDids();
        if (result.degraded) {
          toast.warning(
            result.message ||
              'PDF final emitido, mas a URL segura não está disponível no momento.',
          );
        } else {
          toast.success(
            'PDF final do Diálogo do Início do Dia emitido e registrado com sucesso.',
          );
        }
      }

      return result;
    },
    [canManageDids, loadDids],
  );

  const handleOpenGovernedPdf = useCallback(
    async (did: Did) => {
      try {
        setBusyDidId(did.id);
        const access = await ensureGovernedPdf(did);
        if (
          !access.hasFinalPdf ||
          access.availability !== 'ready' ||
          !access.url
        ) {
          throw new Error(
            access.message ||
              'O PDF final governado está indisponível; nenhuma cópia local foi gerada.',
          );
        }

        const { blob } = await fetchGovernedPdfBlob(access.url);
        const fileUrl = URL.createObjectURL(blob);
        openUrlInNewTab(fileUrl);
        setTimeout(() => URL.revokeObjectURL(fileUrl), 60_000);
      } catch (error) {
        logger.error(error);
        toast.error(
          getFormErrorMessage(error, {
            fallback:
              'Não foi possível emitir ou abrir o PDF final do documento.',
          }),
        );
      } finally {
        setBusyDidId(null);
      }
    },
    [ensureGovernedPdf],
  );

  const handlePrint = useCallback(
    async (did: Did) => {
      try {
        setBusyDidId(did.id);
        const access = await didsService.getPdfAccess(did.id);
        if (access.hasFinalPdf || did.pdf_file_key) {
          if (
            !access.hasFinalPdf ||
            access.availability !== 'ready' ||
            !access.url
          ) {
            throw new Error(
              access.message ||
                'O PDF final governado está indisponível; nenhuma cópia local foi gerada.',
            );
          }

          const { blob } = await fetchGovernedPdfBlob(access.url);
          const fileUrl = URL.createObjectURL(blob);
          openPdfForPrint(fileUrl, () => {
            toast.info('Pop-up bloqueado. O PDF foi aberto na mesma aba.');
          });
          setTimeout(() => URL.revokeObjectURL(fileUrl), 60_000);
          return;
        }

        const draftBlob = await didsService.downloadDraftPdf(did.id);
        const fileUrl = URL.createObjectURL(draftBlob);
        openPdfForPrint(fileUrl, () => {
          toast.info('Pop-up bloqueado. O PDF foi aberto na mesma aba.');
        });
        setTimeout(() => URL.revokeObjectURL(fileUrl), 60_000);
      } catch (error) {
        logger.error(error);
        showApiError(error, 'Não foi possível gerar o PDF para impressão.');
      } finally {
        setBusyDidId(null);
      }
    },
    [],
  );

  const handleEmail = useCallback(
    async (did: Did) => {
      try {
        setBusyDidId(did.id);
        const currentDid = dids.find((item) => item.id === did.id) || did;
        const hasGovernedPdf = Boolean(currentDid.pdf_file_key);

        if (!canManageDids && !hasGovernedPdf) {
          toast.warning(
            'O envio por e-mail exige um PDF final governado já emitido para este DID.',
          );
          return;
        }

        const access = await didsService.getPdfAccess(currentDid.id);

        if (!access.hasFinalPdf) {
          toast.warning(
            access.message ||
              'O PDF final governado deste DID ainda não está disponível para envio.',
          );
          return;
        }

        if (access.availability !== 'ready' && access.message) {
          toast.warning(
            `${access.message} O envio oficial continuará usando o PDF final governado do DID.`,
          );
        }

        setSelectedDoc({
          name: `DID - ${currentDid.titulo}`,
          filename: access.originalName || buildDidFilename(currentDid),
          storedDocument: {
            documentId: currentDid.id,
            documentType: 'DID',
          },
        });
        setIsMailModalOpen(true);
      } catch (error) {
        logger.error(error);
        toast.error(
          getFormErrorMessage(error, {
            fallback: 'Não foi possível preparar o envio por e-mail do DID.',
          }),
        );
      } finally {
        setBusyDidId(null);
      }
    },
    [buildDidFilename, canManageDids, dids],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      if (!canManageDids) {
        toast.error('Você não tem permissão para excluir este documento.');
        return;
      }

      if (!window.confirm('Tem certeza que deseja excluir este registro?')) {
        return;
      }

      await runWithMutationLock(deleteMutationLock, async () => {
        try {
          setBusyDidId(id);
          await didsService.delete(id);
          toast.success('Registro excluído com sucesso.');
          if (dids.length === 1 && page > 1) {
            setPage((current) => current - 1);
            return;
          }
          await loadDids();
        } catch (error) {
          logger.error(error);
          showApiError(error, 'Não foi possível excluir o registro.');
        } finally {
          setBusyDidId(null);
        }
      });
    },
    [canManageDids, dids.length, loadDids, page],
  );

  const handleStatusChange = useCallback(
    async (did: Did, nextStatus: DidStatus) => {
      if (!canManageDids) {
        toast.error('Você não tem permissão para alterar o status.');
        return;
      }

      try {
        setBusyDidId(did.id);
        const updated = await didsService.updateStatus(did.id, nextStatus);
        setDids((current) =>
          current.map((item) =>
            item.id === did.id ? { ...item, status: updated.status } : item,
          ),
        );
        toast.success(
          `Status atualizado para "${DID_STATUS_LABEL[updated.status]}".`,
        );
      } catch (error) {
        logger.error(error);
        showApiError(error, 'Não foi possível atualizar o status.');
      } finally {
        setBusyDidId(null);
      }
    },
    [canManageDids],
  );

  const formattedToolbarDescription = useMemo(
    () => `${formatCountLabel(total, 'documento encontrado', 'documentos encontrados')} com filtros por título e status.`,
    [total],
  );

  const createdAtLabel = useCallback(
    (did: Did) =>
      did.created_at
        ? `Criado em ${safeFormatDate(did.created_at, 'dd/MM/yyyy', {
            locale: ptBR,
          })}`
        : 'Sem data de criação',
    [],
  );

  return {
    dids,
    loading,
    loadError,
    searchTerm,
    setSearchTerm,
    deferredSearchTerm,
    statusFilter,
    setStatusFilter,
    page,
    setPage,
    total,
    lastPage,
    summary,
    busyDidId,
    isMailModalOpen,
    setIsMailModalOpen,
    selectedDoc,
    setSelectedDoc,
    loadDids,
    handleDelete,
    handlePrint,
    handleEmail,
    handleOpenGovernedPdf,
    handleStatusChange,
    getAllowedStatusTransitions,
    formattedToolbarDescription,
    createdAtLabel,
  };
}
