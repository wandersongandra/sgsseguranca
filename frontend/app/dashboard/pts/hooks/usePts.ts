'use client';
import { logger } from '@/lib/logger';

import { useState, useRef, useEffect, useCallback } from 'react';
import { useDebounce } from '@/hooks/useDebounce';
import {
  getPtApprovalBlockedPayload,
  Pt,
  PtApprovalBlockedPayload,
  PtApprovalRules,
  PtAnalyticsOverview,
  PtCondicaoArea,
  PtExtensionPayload,
  PtMotivoEncerramentoPet,
  ptsService,
} from '@/services/ptsService';
import { aiService } from '@/services/aiService';
import { signaturesService } from '@/services/signaturesService';
import { usersService } from '@/services/usersService';
import { toast } from 'sonner';
import { handleApiError } from '@/lib/error-handler';
import { openPdfForPrint, openUrlInNewTab } from '@/lib/print-utils';
import { isAiEnabled } from '@/lib/featureFlags';
import { fetchGovernedPdfBlob } from '@/lib/pdf/fetchGovernedPdfBlob';
import {
  canIssueInitialPtFinalPdf,
  hasStoredPtFinalPdf,
  resolvePtPdfActionAccess,
  type ReadyPtPdfAccess,
} from '@/lib/pdf/ptGovernedPdfAccess';
import { selectedTenantStore } from '@/lib/selectedTenantStore';
import { siteStore } from '@/lib/siteStore';
import {
  evaluatePtChecklistReadiness,
  type PtChecklistReadinessSummary,
} from '@/lib/pt-checklist-rules';
import { formatCountLabel } from '@/lib/count-label';
import { PT_BLOCKER_KEY_TO_FOCUS, type PtFocusTarget } from '../components/pt-approval-focus';
import type {
  PtApprovalChecklistState,
  PtApprovalReview,
  PtApprovalWorkerReview,
} from '../components/PtApprovalReviewPanel';

interface Insight {
  type: 'warning' | 'success' | 'info';
  title: string;
  message: string;
  action: string;
}

function buildBasicApprovalBlockers(
  pt: Pt,
  selectedRiskTypes: string[],
  checklistReadiness: PtChecklistReadinessSummary,
  selectedExecutantesCount: number,
  pendingSignatures: number,
): { blockers: string[]; blockerTargets: Record<string, PtFocusTarget> } {
  const blockers: string[] = [];
  const blockerTargets: Record<string, PtFocusTarget> = {};
  const pushBlocker = (message: string, target: PtFocusTarget) => {
    blockers.push(message);
    blockerTargets[message] = target;
  };

  if (!pt.company_id) {
    pushBlocker('Selecionar a empresa da PT.', PT_BLOCKER_KEY_TO_FOCUS.company);
  }
  if (!pt.site_id) {
    pushBlocker('Selecionar a obra/site da PT.', PT_BLOCKER_KEY_TO_FOCUS.site);
  }
  if (!pt.responsavel_id) {
    pushBlocker('Definir o responsável pela liberação.', PT_BLOCKER_KEY_TO_FOCUS.responsavel);
  }
  if (!String(pt.titulo || '').trim()) {
    pushBlocker('Informar um título claro da atividade.', PT_BLOCKER_KEY_TO_FOCUS.title);
  }
  if (selectedRiskTypes.length === 0) {
    pushBlocker(
      'Marcar pelo menos um tipo de trabalho crítico ou confirmar que a PT é geral.',
      PT_BLOCKER_KEY_TO_FOCUS.risk_types,
    );
  }
  for (const blocker of checklistReadiness.blockers) {
    const isRapidRisk = blocker.startsWith('Análise de Risco Rápida:');
    pushBlocker(
      blocker,
      isRapidRisk ? PT_BLOCKER_KEY_TO_FOCUS.rapid_risk : PT_BLOCKER_KEY_TO_FOCUS.checklist_question,
    );
  }
  if (selectedExecutantesCount === 0) {
    pushBlocker('Selecionar ao menos um executante.', PT_BLOCKER_KEY_TO_FOCUS.executantes);
  }
  if (pendingSignatures > 0) {
    pushBlocker(
      `${formatCountLabel(pendingSignatures, 'assinatura pendente', 'assinaturas pendentes')}.`,
      PT_BLOCKER_KEY_TO_FOCUS.pending_signatures,
    );
  }
  return { blockers, blockerTargets };
}

function createEmptyApprovalChecklist(): PtApprovalChecklistState {
  return {
    reviewedReadiness: false,
    reviewedWorkers: false,
    confirmedRelease: false,
  };
}

function buildPreApprovalAuditPayload(
  stage: 'preview' | 'approval_requested',
  checklist?: PtApprovalChecklistState,
) {
  return {
    stage,
    ...(checklist ? { checklist } : {}),
  };
}

function reportUnavailableFinalPtPdf(ptId: string, cause: string) {
  const message = [
    `PT ${ptId}: ${cause}.`,
    'Tente novamente mais tarde ou contate o responsável pela obra.',
    'No canteiro, uma cópia gerada localmente não deve ser usada.',
  ].join(' ');
  toast.error(message);
}

async function getPtPdfActionAccessOrReport(
  pt: Pick<Pt, 'id' | 'status' | 'pdf_file_key' | 'espaco_confinado'>,
): Promise<{ mode: 'stored'; access: ReadyPtPdfAccess } | { mode: 'draft' } | null> {
  let access: Awaited<ReturnType<typeof ptsService.getPdfAccess>>;
  try {
    access = await ptsService.getPdfAccess(pt.id);
  } catch {
    reportUnavailableFinalPtPdf(
      pt.id,
      'Falha transitória na consulta ao endpoint autorizado GET /pts/:id/pdf',
    );
    return null;
  }

  const resolution = resolvePtPdfActionAccess(
    pt.status,
    pt.pdf_file_key,
    access,
    pt.espaco_confinado,
  );
  if (resolution.mode === 'stored' || resolution.mode === 'draft') {
    return resolution;
  }

  reportUnavailableFinalPtPdf(
    pt.id,
    `${resolution.message}; disponibilidade: ${access.availability}`,
  );
  return null;
}

export function usePts() {
  const [pts, setPts] = useState<Pt[]>([]);
  const timerRef = useRef<number | undefined>(undefined);
  const listRequestGenerationRef = useRef(0);
  const scopeGenerationRef = useRef(0);
  const [scopeRevision, setScopeRevision] = useState(0);
  const mutationLocksRef = useRef(new Set<string>());
  const acquireMutation = useCallback((key: string) => {
    if (mutationLocksRef.current.has(key)) {
      return false;
    }
    mutationLocksRef.current.add(key);
    return true;
  }, []);
  const releaseMutation = useCallback((key: string) => {
    mutationLocksRef.current.delete(key);
  }, []);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDebounce(searchTerm);
  const [statusFilter, setStatusFilter] = useState('');
  const [insights, setInsights] = useState<Insight[]>([]);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [approvalIssuesById, setApprovalIssuesById] = useState<
    Record<string, PtApprovalBlockedPayload>
  >({});
  const [approvalRules, setApprovalRules] = useState<PtApprovalRules | null>(null);
  const [overviewMetrics, setOverviewMetrics] = useState<PtAnalyticsOverview | null>(null);
  const [approvalRulesLoading, setApprovalRulesLoading] = useState(true);
  const [approvalReviewLoadingId, setApprovalReviewLoadingId] = useState<string | null>(null);
  const [finalizingId, setFinalizingId] = useState<string | null>(null);
  const [closingPt, setClosingPt] = useState<Pt | null>(null);
  const [extendingId, setExtendingId] = useState<string | null>(null);
  const [extendingPt, setExtendingPt] = useState<Pt | null>(null);
  const [approvalReviewById, setApprovalReviewById] = useState<Record<string, PtApprovalReview>>(
    {},
  );
  const [approvalChecklistById, setApprovalChecklistById] = useState<
    Record<string, PtApprovalChecklistState>
  >({});

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [emittingPdfId, setEmittingPdfId] = useState<string | null>(null);

  // Estados para o modal de e-mail
  const [isMailModalOpen, setIsMailModalOpen] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<{
    name: string;
    filename: string;
    storedDocument?: {
      documentId: string;
      documentType: string;
    };
  } | null>(null);

  useEffect(() => {
    const getScopeKey = () => {
      const tenant = selectedTenantStore.get();
      const site = siteStore.get();
      return [tenant?.companyId || '', site?.companyId || '', site?.siteId || ''].join(':');
    };

    let previousScopeKey = getScopeKey();
    const invalidateScope = () => {
      const nextScopeKey = getScopeKey();
      if (nextScopeKey === previousScopeKey) return;

      previousScopeKey = nextScopeKey;
      scopeGenerationRef.current += 1;
      listRequestGenerationRef.current += 1;
      setPts([]);
      setTotal(0);
      setLastPage(1);
      setLoading(true);
      setLoadError(null);
      setInsights([]);
      setApprovalRules(null);
      setOverviewMetrics(null);
      setApprovalIssuesById({});
      setApprovalReviewById({});
      setApprovalChecklistById({});
      setApprovalReviewLoadingId(null);
      setApprovalRulesLoading(true);
      setApprovingId(null);
      setRejectingId(null);
      setRejectTargetId(null);
      setFinalizingId(null);
      setClosingPt(null);
      setExtendingId(null);
      setExtendingPt(null);
      setConfirmDeleteId(null);
      setDeleteLoading(false);
      setEmittingPdfId(null);
      setIsMailModalOpen(false);
      setSelectedDoc(null);
      setPage(1);
      setScopeRevision((current) => current + 1);
    };

    const unsubscribeTenant = selectedTenantStore.subscribe(invalidateScope);
    const unsubscribeSite = siteStore.subscribe(invalidateScope);

    return () => {
      unsubscribeTenant();
      unsubscribeSite();
    };
  }, []);

  const buildPtFilename = useCallback(
    (pt: Pt) => `PT_${String(pt.numero || pt.titulo || pt.id).replace(/\s+/g, '_')}.pdf`,
    [],
  );

  const loadPts = useCallback(async () => {
    const requestGeneration = ++listRequestGenerationRef.current;

    try {
      setLoading(true);
      setLoadError(null);
      const pageResult = await ptsService.findPaginated({
        page,
        limit,
        search: deferredSearchTerm || undefined,
        status: statusFilter || undefined,
      });

      if (requestGeneration !== listRequestGenerationRef.current) return;
      setPts(pageResult.data);
      setTotal(pageResult.total);
      setLastPage(pageResult.lastPage);
    } catch (error) {
      if (requestGeneration !== listRequestGenerationRef.current) return;
      setLoadError('Não foi possível carregar a lista de PTs.');
      handleApiError(error, 'PTs');
    } finally {
      if (requestGeneration === listRequestGenerationRef.current) {
        setLoading(false);
      }
    }
  }, [page, limit, deferredSearchTerm, statusFilter]);

  const loadOverview = useCallback(async () => {
    const scopeGeneration = scopeGenerationRef.current;
    try {
      const overview = await ptsService.getAnalyticsOverview();
      if (scopeGeneration !== scopeGenerationRef.current) return;
      setOverviewMetrics(overview);
    } catch (error) {
      if (scopeGeneration !== scopeGenerationRef.current) return;
      logger.error('Erro ao carregar overview analítico de PTs:', error);
      setOverviewMetrics(null);
    }
  }, []);

  const loadInsights = useCallback(async () => {
    if (!isAiEnabled()) return;
    const scopeGeneration = scopeGenerationRef.current;
    try {
      const result = await aiService.getInsights();
      if (scopeGeneration !== scopeGenerationRef.current) return;
      const ptInsights = result.insights.filter(
        (i: Insight) =>
          i.action.includes('/pts') ||
          i.title.toLowerCase().includes('pt') ||
          i.title.toLowerCase().includes('risco'),
      );
      setInsights(ptInsights);
    } catch (error) {
      if (scopeGeneration !== scopeGenerationRef.current) return;
      logger.error('Erro ao carregar insights:', error);
    }
  }, []);

  const loadApprovalRules = useCallback(async () => {
    const scopeGeneration = scopeGenerationRef.current;
    try {
      setApprovalRulesLoading(true);
      const rules = await ptsService.getApprovalRules();
      if (scopeGeneration !== scopeGenerationRef.current) return;
      setApprovalRules(rules);
    } catch (error) {
      if (scopeGeneration !== scopeGenerationRef.current) return;
      logger.error('Erro ao carregar regras de aprovação da PT:', error);
      setApprovalRules(null);
    } finally {
      if (scopeGeneration === scopeGenerationRef.current) {
        setApprovalRulesLoading(false);
      }
    }
  }, []);

  // Reset page when filters change
  useEffect(() => {
    const timer = timerRef.current;

    return () => {
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, []);

  useEffect(() => {
    setPage(1);
  }, [deferredSearchTerm, statusFilter]);

  useEffect(() => {
    loadPts();
  }, [loadPts, scopeRevision]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, scopeRevision]);

  useEffect(() => {
    loadInsights();
  }, [loadInsights, scopeRevision]);

  useEffect(() => {
    loadApprovalRules();
  }, [loadApprovalRules, scopeRevision]);

  const handleDelete = useCallback((id: string) => {
    setConfirmDeleteId(id);
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!confirmDeleteId) return;
    const mutationKey = `delete:${confirmDeleteId}`;
    if (!acquireMutation(mutationKey)) return;
    setDeleteLoading(true);
    try {
      await ptsService.delete(confirmDeleteId);
      await loadPts();
      void loadOverview();
      toast.success('PT excluída com sucesso!');
      setConfirmDeleteId(null);
    } catch (error) {
      handleApiError(error, 'PTs');
    } finally {
      releaseMutation(mutationKey);
      setDeleteLoading(false);
    }
  }, [acquireMutation, confirmDeleteId, loadOverview, loadPts, releaseMutation]);

  const dismissApprovalIssue = useCallback((id: string) => {
    setApprovalIssuesById((current) => {
      if (!current[id]) {
        return current;
      }

      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);

  const dismissApprovalReview = useCallback((id: string) => {
    setApprovalReviewById((current) => {
      if (!current[id]) {
        return current;
      }

      const next = { ...current };
      delete next[id];
      return next;
    });

    setApprovalChecklistById((current) => {
      if (!current[id]) {
        return current;
      }

      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);

  const updateApprovalChecklist = useCallback(
    (id: string, key: keyof PtApprovalChecklistState, checked: boolean) => {
      setApprovalChecklistById((current) => ({
        ...current,
        [id]: {
          ...(current[id] || createEmptyApprovalChecklist()),
          [key]: checked,
        },
      }));
    },
    [],
  );

  const buildWorkerReview = useCallback(
    async (pt: Pt): Promise<{ workers: PtApprovalWorkerReview[]; warnings: string[] }> => {
      const team = [
        pt.responsavel_id
          ? {
              id: pt.responsavel_id,
              nome: pt.responsavel?.nome || 'Responsável da PT',
              roleLabel: 'Responsável',
            }
          : null,
        ...(Array.isArray(pt.supervisores_entrada)
          ? pt.supervisores_entrada.map((sup) => ({
              id: sup.id,
              nome: sup.nome,
              roleLabel: 'Supervisor de entrada',
            }))
          : []),
        ...(Array.isArray(pt.vigias)
          ? pt.vigias.map((vigia) => ({
              id: vigia.id,
              nome: vigia.nome,
              roleLabel: 'Vigia',
            }))
          : []),
        ...(Array.isArray(pt.executantes)
          ? pt.executantes.map((executante) => ({
              id: executante.id,
              nome: executante.nome,
              roleLabel: 'Executante',
            }))
          : []),
      ].filter((member): member is { id: string; nome: string; roleLabel: string } =>
        Boolean(member?.id),
      );

      const uniqueTeam = Array.from(new Map(team.map((member) => [member.id, member])).values());

      if (uniqueTeam.length === 0) {
        return { workers: [], warnings: [] };
      }

      const timelineResults = await Promise.allSettled(
        uniqueTeam.map(async (member) => ({
          member,
          timeline: await usersService.getWorkerTimelineById(member.id),
        })),
      );

      const warnings: string[] = [];
      const workers = timelineResults.map((result, index) => {
        const fallback = uniqueTeam[index]!;

        if (result.status === 'fulfilled') {
          return {
            userId: result.value.member.id,
            nome: result.value.member.nome,
            roleLabel: result.value.member.roleLabel,
            blocked: result.value.timeline.status.blocked,
            reasons: result.value.timeline.status.reasons,
          } satisfies PtApprovalWorkerReview;
        }

        warnings.push(
          `Não foi possível validar a prontidão operacional de ${fallback.nome} na pré-liberação.`,
        );
        return {
          userId: fallback.id,
          nome: fallback.nome,
          roleLabel: fallback.roleLabel,
          blocked: false,
          reasons: ['Validação operacional indisponível nesta leitura.'],
          unavailable: true,
        } satisfies PtApprovalWorkerReview;
      });

      return { workers, warnings };
    },
    [],
  );

  const buildApprovalReview = useCallback(
    async (pt: Pt): Promise<PtApprovalReview> => {
      const [signatures, workerReview] = await Promise.all([
        signaturesService.findByDocument(pt.id, 'PT'),
        buildWorkerReview(pt),
      ]);
      const { workers, warnings } = workerReview;

      const selectedRiskTypes = [
        pt.trabalho_altura && 'Altura',
        pt.eletricidade && 'Eletricidade',
        pt.trabalho_quente && 'Trabalho a quente',
        pt.espaco_confinado && 'Espaço confinado',
        pt.escavacao && 'Escavação',
      ].filter(Boolean) as string[];
      const selectedExecutanteIds = Array.isArray(pt.executantes)
        ? pt.executantes
            .map((executante) => executante.id)
            .filter((userId): userId is string => Boolean(userId))
        : [];
      const selectedSupervisorIds = Array.isArray(pt.supervisores_entrada)
        ? pt.supervisores_entrada
            .map((u) => u.id)
            .filter((userId): userId is string => Boolean(userId))
        : [];
      const selectedVigiaIds = Array.isArray(pt.vigias)
        ? pt.vigias
            .map((u) => u.id)
            .filter((userId): userId is string => Boolean(userId))
        : [];
      const requiredSignerIds = pt.espaco_confinado
        ? Array.from(
            new Set([
              ...selectedSupervisorIds,
              ...selectedVigiaIds,
              ...selectedExecutanteIds,
            ]),
          )
        : selectedExecutanteIds;
      const signedIds = new Set(
        signatures
          .map((signature) => signature.user_id)
          .filter((userId): userId is string => Boolean(userId)),
      );
      const pendingSignatures = requiredSignerIds.filter(
        (userId) => !signedIds.has(userId),
      ).length;

      const checklistReadiness = evaluatePtChecklistReadiness(pt);
      const { blockers, blockerTargets } = buildBasicApprovalBlockers(
        pt,
        selectedRiskTypes,
        checklistReadiness,
        selectedExecutanteIds.length,
        pendingSignatures,
      );

      workers
        .filter((worker) => worker.blocked)
        .forEach((worker) => {
          worker.reasons.forEach((reason) => {
            const msg = `${worker.roleLabel} ${worker.nome}: ${reason}`;
            blockers.push(msg);
            blockerTargets[msg] = PT_BLOCKER_KEY_TO_FOCUS.expired_training;
          });
        });

      if (pt.espaco_confinado) {
        if (!pt.identificacao_espaco_confinado?.trim()) {
          const msg = 'PET exige identificação do espaço confinado (NR-33).';
          blockers.push(msg);
          blockerTargets[msg] = PT_BLOCKER_KEY_TO_FOCUS.site;
        }
        if (!pt.objetivo_entrada?.trim()) {
          const msg = 'PET exige o objetivo da entrada (NR-33).';
          blockers.push(msg);
          blockerTargets[msg] = PT_BLOCKER_KEY_TO_FOCUS.title;
        }
        if (selectedSupervisorIds.length === 0) {
          const msg = 'PET exige ao menos um supervisor de entrada vinculado (NR-33).';
          blockers.push(msg);
          blockerTargets[msg] = PT_BLOCKER_KEY_TO_FOCUS.executantes;
        }
        if (selectedVigiaIds.length === 0) {
          const msg = 'PET exige ao menos um vigia vinculado (NR-33).';
          blockers.push(msg);
          blockerTargets[msg] = PT_BLOCKER_KEY_TO_FOCUS.executantes;
        }
        if (!pt.medicoes_atmosfericas?.length) {
          const msg =
            'PET sem medição atmosférica inicial registrada pelo supervisor de entrada (NR-33).';
          blockers.push(msg);
          blockerTargets[msg] = PT_BLOCKER_KEY_TO_FOCUS.nr33;
        }
      }
      if (!pt.fotos_evidencia?.some((foto) => foto.fase === 'antes')) {
        warnings.push('Nenhuma foto "antes da atividade" anexada como evidência da área.');
      }

      return {
        readyForRelease: blockers.length === 0,
        blockers,
        blockerTargets,
        unansweredChecklistItems: checklistReadiness.unansweredChecklistItems,
        adverseChecklistItems: checklistReadiness.adverseChecklistItems,
        pendingSignatures,
        hasRapidRiskBlocker: checklistReadiness.hasRapidRiskBlocker,
        workerStatuses: workers,
        warnings,
        rules: approvalRules,
      };
    },
    [approvalRules, buildWorkerReview],
  );

  const handlePrepareApproval = useCallback(
    async (id: string) => {
      const mutationKey = `approval-review:${id}`;
      if (!acquireMutation(mutationKey)) return;
      setApprovalReviewLoadingId(id);
      dismissApprovalIssue(id);

      try {
        const pt = await ptsService.findOne(id);
        const review = await buildApprovalReview(pt);

        setApprovalReviewById((current) => ({
          ...current,
          [id]: review,
        }));
        setApprovalChecklistById((current) => ({
          ...current,
          [id]: current[id] || createEmptyApprovalChecklist(),
        }));

        try {
          await ptsService.logPreApprovalReview(id, buildPreApprovalAuditPayload('preview'));
        } catch (auditError) {
          logger.error('Erro ao registrar pré-liberação da PT:', auditError);
          toast.warning(
            'A pré-liberação foi aberta, mas o registro auditável não pôde ser salvo agora.',
          );
        }
      } catch (error) {
        handleApiError(error, 'Pré-liberação da PT');
      } finally {
        releaseMutation(mutationKey);
        setApprovalReviewLoadingId((current) => (current === id ? null : current));
      }
    },
    [acquireMutation, buildApprovalReview, dismissApprovalIssue, releaseMutation],
  );

  const handleEmitGovernedPdf = useCallback(
    async (id: string) => {
      const mutationKey = `emit-pdf:${id}`;
      if (!acquireMutation(mutationKey)) return;
      setEmittingPdfId(id);
      try {
        const pt = await ptsService.findOne(id);
        const access = await ptsService.getPdfAccess(pt.id);
        if (!canIssueInitialPtFinalPdf(pt.status, pt.pdf_file_key, access, pt.espaco_confinado)) {
          toast.error(
            pt.espaco_confinado
              ? `PET ${id}: a emissão do PDF final exige status Encerrada.`
              : `PT ${id}: a emissão inicial exige status Aprovada e confirmação de que não existe PDF final registrado.`,
          );
          return;
        }

        const result = await ptsService.generateFinalPdf(pt.id);
        toast.success(
          result.generated
            ? 'PDF final emitido e registrado com sucesso.'
            : 'PDF final já estava emitido e registrado na PT.',
        );
        await loadPts();
      } catch (error) {
        handleApiError(error, 'Emissão do PDF final da PT');
      } finally {
        releaseMutation(mutationKey);
        setEmittingPdfId(null);
      }
    },
    [acquireMutation, loadPts, releaseMutation],
  );

  const handleDownloadPdf = useCallback(
    async (id: string) => {
      try {
        const pt = pts.find((item) => item.id === id) || (await ptsService.findOne(id));

        const resolution = await getPtPdfActionAccessOrReport(pt);
        if (!resolution) return;

        if (resolution.mode === 'stored') {
          const { blob } = await fetchGovernedPdfBlob(resolution.access.url);
          const fileUrl = URL.createObjectURL(blob);
          openUrlInNewTab(fileUrl);
          setTimeout(() => URL.revokeObjectURL(fileUrl), 60_000);
          return;
        }

        toast.info('Gerando prévia do PDF...');
        const { blob } = await ptsService.downloadDraftPdf(pt.id);
        const fileURL = URL.createObjectURL(blob);
        openUrlInNewTab(fileURL);
        setTimeout(() => URL.revokeObjectURL(fileURL), 60_000);
      } catch (error) {
        handleApiError(error, 'PDF');
      }
    },
    [pts],
  );

  const handleSendEmail = useCallback(
    async (id: string) => {
      try {
        toast.info('Preparando documento...');
        const pt = pts.find((item) => item.id === id) || (await ptsService.findOne(id));
        const access = await ptsService.getPdfAccess(pt.id);
        if (!hasStoredPtFinalPdf(access)) {
          toast.warning('Emita o PDF final governado antes de enviar esta PT por e-mail.');
          return;
        }

        setSelectedDoc({
          name: pt.titulo,
          filename: access.originalName || buildPtFilename(pt),
          storedDocument: {
            documentId: pt.id,
            documentType: 'PT',
          },
        });
        setIsMailModalOpen(true);
      } catch (error) {
        handleApiError(error, 'Email');
      }
    },
    [buildPtFilename, pts],
  );

  const handlePrint = useCallback(
    async (id: string) => {
      try {
        toast.info('Preparando impressão...');
        const pt = pts.find((item) => item.id === id) || (await ptsService.findOne(id));

        const resolution = await getPtPdfActionAccessOrReport(pt);
        if (!resolution) return;

        if (resolution.mode === 'stored') {
          const { blob } = await fetchGovernedPdfBlob(resolution.access.url);
          const fileUrl = URL.createObjectURL(blob);
          openPdfForPrint(fileUrl, () => {
            toast.info('Pop-up bloqueado. Abrimos o PDF final na mesma aba para impressão.');
          });
          setTimeout(() => URL.revokeObjectURL(fileUrl), 60_000);
          return;
        }

        const { blob } = await ptsService.downloadDraftPdf(pt.id);
        const fileURL = URL.createObjectURL(blob);
        openPdfForPrint(fileURL, () => {
          toast.info('Pop-up bloqueado. Abrimos o PDF na mesma aba para impressão.');
        });
        setTimeout(() => URL.revokeObjectURL(fileURL), 60_000);
      } catch (error) {
        handleApiError(error, 'Impressão');
      }
    },
    [pts],
  );

  const handleApprove = useCallback(
    async (id: string) => {
      const review = approvalReviewById[id];
      const checklist = approvalChecklistById[id];

      if (!review) {
        toast.info('Abra a pré-liberação da PT antes de aprovar.');
        return;
      }

      if (!review.readyForRelease) {
        toast.error('Ainda existem bloqueios operacionais antes da aprovação.');
        return;
      }

      if (!checklist || !Object.values(checklist).every(Boolean)) {
        toast.error('Conclua o checklist final do aprovador antes de liberar a PT.');
        return;
      }

      const mutationKey = `approve:${id}`;
      if (!acquireMutation(mutationKey)) return;
      setApprovingId(id);
      dismissApprovalIssue(id);

      try {
        await ptsService.logPreApprovalReview(
          id,
          buildPreApprovalAuditPayload('approval_requested', checklist),
        );
        await ptsService.approve(id);
        await loadPts();
        void loadOverview();
        dismissApprovalReview(id);
        toast.success('PT aprovada com sucesso!');
      } catch (error) {
        const blockedPayload = getPtApprovalBlockedPayload(error);

        if (blockedPayload) {
          setApprovalIssuesById((current) => ({
            ...current,
            [id]: blockedPayload,
          }));
          toast.error('A PT foi bloqueada pelas regras de segurança.');
          return;
        }

        handleApiError(error, 'PT');
      } finally {
        releaseMutation(mutationKey);
        setApprovingId((current) => (current === id ? null : current));
      }
    },
    [
      approvalChecklistById,
      approvalReviewById,
      acquireMutation,
      dismissApprovalIssue,
      dismissApprovalReview,
      loadOverview,
      loadPts,
      releaseMutation,
    ],
  );

  const handleReject = useCallback((id: string) => {
    setRejectTargetId(id);
  }, []);

  const confirmReject = useCallback(
    async (reason: string) => {
      const id = rejectTargetId;
      const normalizedReason = reason.trim();
      if (!id || !normalizedReason) return;

      const mutationKey = `reject:${id}`;
      if (!acquireMutation(mutationKey)) return;
      setRejectingId(id);
      dismissApprovalIssue(id);

      try {
        await ptsService.reject(id, normalizedReason);
        await loadPts();
        void loadOverview();
        dismissApprovalReview(id);
        setRejectTargetId(null);
        toast.success('PT reprovada.');
      } catch (error) {
        handleApiError(error, 'PT');
      } finally {
        releaseMutation(mutationKey);
        setRejectingId((current) => (current === id ? null : current));
      }
    },
    [
      acquireMutation,
      dismissApprovalIssue,
      dismissApprovalReview,
      loadOverview,
      loadPts,
      rejectTargetId,
      releaseMutation,
    ],
  );

  const handleFinalize = useCallback(
    async (id: string) => {
      const target = pts.find((pt) => pt.id === id) ?? null;
      if (!target) {
        toast.error('PT não encontrada para encerramento.');
        return;
      }
      if (!target.espaco_confinado) {
        setClosingPt(target);
        return;
      }
      try {
        const full = await ptsService.findOne(id);
        setClosingPt(full);
      } catch (error) {
        handleApiError(error, 'PET');
      }
    },
    [pts],
  );

  const confirmFinalize = useCallback(
    async (payload: {
      condicao_area: PtCondicaoArea;
      motivo_encerramento?: PtMotivoEncerramentoPet;
      data_hora_real_fim?: string;
      observacoes?: string;
    }) => {
      const target = closingPt;
      if (!target) return;

      const mutationKey = `finalize:${target.id}`;
      if (!acquireMutation(mutationKey)) return;
      setFinalizingId(target.id);
      try {
        await ptsService.finalize(target.id, payload);
        dismissApprovalIssue(target.id);
        dismissApprovalReview(target.id);
        toast.success('PT encerrada com sucesso.');
        setClosingPt(null);
        await loadPts();
        void loadOverview();
      } catch (error) {
        handleApiError(error, 'PT');
      } finally {
        releaseMutation(mutationKey);
        setFinalizingId((current) => (current === target.id ? null : current));
      }
    },
    [
      acquireMutation,
      closingPt,
      dismissApprovalIssue,
      dismissApprovalReview,
      loadOverview,
      loadPts,
      releaseMutation,
    ],
  );

  const handleExtend = useCallback(
    async (id: string) => {
      try {
        const full = await ptsService.findOne(id);
        setExtendingPt(full);
      } catch (error) {
        handleApiError(error, 'PET');
      }
    },
    [],
  );

  const confirmExtend = useCallback(
    async (payload: PtExtensionPayload) => {
      const target = extendingPt;
      if (!target) return;
      const mutationKey = `extend:${target.id}`;
      if (!acquireMutation(mutationKey)) return;
      setExtendingId(target.id);
      try {
        await ptsService.extend(target.id, payload);
        toast.success('PET prorrogada com sucesso.');
        setExtendingPt(null);
        await loadPts();
        void loadOverview();
      } catch (error) {
        handleApiError(error, 'PET');
      } finally {
        releaseMutation(mutationKey);
        setExtendingId((current) => (current === target.id ? null : current));
      }
    },
    [acquireMutation, extendingPt, loadOverview, loadPts, releaseMutation],
  );

  // Filtering is now server-side — pts already contains the filtered page
  const filteredPts = pts;

  return {
    pts,
    loading,
    loadError,
    searchTerm,
    setSearchTerm,
    statusFilter,
    setStatusFilter,
    insights,
    page,
    setPage,
    limit,
    total,
    lastPage,
    isMailModalOpen,
    setIsMailModalOpen,
    selectedDoc,
    setSelectedDoc,
    filteredPts,
    approvalRules,
    approvalRulesLoading,
    overviewMetrics,
    approvingId,
    rejectingId,
    rejectTargetId,
    setRejectTargetId,
    finalizingId,
    approvalIssuesById,
    approvalReviewLoadingId,
    approvalReviewById,
    approvalChecklistById,
    dismissApprovalIssue,
    dismissApprovalReview,
    updateApprovalChecklist,
    handleDelete,
    confirmDelete,
    confirmDeleteId,
    setConfirmDeleteId,
    deleteLoading,
    handleDownloadPdf,
    handleSendEmail,
    handlePrint,
    handleEmitGovernedPdf,
    emittingPdfId,
    handlePrepareApproval,
    handleApprove,
    handleReject,
    confirmReject,
    handleFinalize,
    closingPt,
    setClosingPt,
    confirmFinalize,
    handleExtend,
    extendingId,
    extendingPt,
    setExtendingPt,
    confirmExtend,
    loadPts,
  };
}
