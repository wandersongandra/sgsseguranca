'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  trainingsService,
  type Training,
  type TrainingCertificateReadiness,
  type TrainingInstructor,
  type TrainingLookupUser,
  type TrainingSignatureInput,
  type TrainingUpdatePayload,
} from '@/services/trainingsService';
import { companiesService, Company } from '@/services/companiesService';
import { signaturesService, type Signature } from '@/services/signaturesService';
import { SignatureModal } from './SignatureModal';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import {
  ArrowLeft,
  Save,
  PenTool,
  CheckCircle,
  Plus,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { warnInvalidForm } from '@/lib/form-errors';
import { toInputDateValue } from '@/lib/date/safeFormat';
import { logger } from '@/lib/logger';
import { PageHeader } from '@/components/layout';
import { InlineLoadingState } from '@/components/ui/state';
import { StatusPill } from '@/components/ui/status-pill';
import { InlineCallout } from '@/components/ui/inline-callout';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { buttonVariants } from '@/components/ui/button';
import { handleApiError, showApiError } from '@/lib/error-handler';
import { AuditSection } from './AuditSection';
import { isAdminGeralAccount } from '@/lib/auth-session-state';
import { sessionStore } from '@/lib/sessionStore';

const trainingSchema = z.object({
  nome: z.string().min(2, 'O nome deve ter pelo menos 2 caracteres'),
  nr_codigo: z.string().optional().or(z.literal('')),
  carga_horaria: z.string().optional().or(z.literal('')),
  bloqueia_operacao_quando_vencido: z.boolean().optional(),
  data_conclusao: z.string().min(1, 'Data de conclusão é obrigatória'),
  data_vencimento: z.string().min(1, 'Data de vencimento é obrigatória'),
  certificado_url: z.string().optional().or(z.literal('')),
  conteudo_programatico: z.string().optional().or(z.literal('')),
  local_realizacao: z.string().optional().or(z.literal('')),
  responsavel_tecnico_id: z.string().optional().or(z.literal('')),
  user_id: z.string().min(1, 'Selecione um colaborador'),
  company_id: z.string().min(1, 'Selecione uma empresa'),
  auditado_por_id: z.string().optional(),
  data_auditoria: z.string().optional(),
  resultado_auditoria: z.string().optional(),
  notas_auditoria: z.string().optional(),
});

type TrainingFormData = z.infer<typeof trainingSchema>;

type SignatureMap = Record<string, { data: string; type: string }>;

interface TrainingFormProps {
  id?: string;
}

const fieldClassName =
  'w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-2.5 text-sm text-[var(--ds-color-text-primary)] transition-all duration-[var(--ds-motion-base)] focus:border-[var(--ds-color-action-primary)] focus:outline-none focus:shadow-[var(--ds-shadow-sm)]';
const labelClassName = 'text-sm font-medium text-[var(--ds-color-text-secondary)]';
const helperClassName = 'text-xs text-[var(--ds-color-text-muted)]';
const errorClassName = 'text-xs text-[var(--ds-color-danger)]';
const sectionCardClassName =
  'rounded-[var(--ds-radius-xl)] border border-[var(--ds-color-border-subtle)] bg-[linear-gradient(180deg,color-mix(in_srgb,var(--ds-color-surface-base)_94%,white_6%)_0%,var(--ds-color-surface-base)_100%)] p-5 shadow-[var(--ds-shadow-xs)]';
const sectionHeaderClassName = 'space-y-1';
const sectionEyebrowClassName =
  'text-xs font-semibold uppercase tracking-[0.14em] text-[var(--ds-color-text-muted)]';
const sectionDescriptionClassName = 'text-sm text-[var(--ds-color-text-secondary)]';

function extractSignatureResetReasons(error: unknown): string[] {
  if (!error || typeof error !== 'object') {
    return [];
  }
  const data = (
    error as {
      response?: {
        data?: {
          error?: { details?: { signatureResetReasons?: unknown } };
        };
      };
    }
  ).response?.data;
  const reasons = data?.error?.details?.signatureResetReasons;
  return Array.isArray(reasons)
    ? reasons.filter((item): item is string => typeof item === 'string')
    : [];
}

function mapTrainingToFormValues(trainingData: Training): TrainingFormData {
  return {
    nome: trainingData.nome,
    nr_codigo: trainingData.nr_codigo || '',
    carga_horaria: trainingData.carga_horaria
      ? String(trainingData.carga_horaria)
      : '',
    bloqueia_operacao_quando_vencido:
      trainingData.bloqueia_operacao_quando_vencido ?? true,
    data_conclusao: toInputDateValue(trainingData.data_conclusao),
    data_vencimento: toInputDateValue(trainingData.data_vencimento),
    certificado_url: trainingData.certificado_url || '',
    conteudo_programatico: trainingData.conteudo_programatico || '',
    local_realizacao: trainingData.local_realizacao || '',
    responsavel_tecnico_id: trainingData.responsavel_tecnico_id || '',
    user_id: trainingData.user_id,
    company_id: trainingData.company_id,
    auditado_por_id: trainingData.auditado_por_id || '',
    data_auditoria: toInputDateValue(trainingData.data_auditoria),
    resultado_auditoria: trainingData.resultado_auditoria || '',
    notas_auditoria: trainingData.notas_auditoria || '',
  };
}

function mapLoadedInstructors(trainingData: Training): TrainingInstructor[] {
  if (!Array.isArray(trainingData.instrutores)) {
    return [];
  }
  return trainingData.instrutores.map((item) => ({
    nome: item.nome || '',
    qualificacao: item.qualificacao || '',
  }));
}

function mapLoadedSignatures(docSignatures: Signature[]): {
  signatures: SignatureMap;
  persistedIds: Set<string>;
} {
  const sigs: SignatureMap = {};
  const persistedIds = new Set<string>();
  for (const sig of docSignatures) {
    if (!sig.user_id) continue;
    persistedIds.add(sig.user_id);
    // Titular excluído pela LGPD: a assinatura vem sem a imagem.
    if (!sig.signature_data) continue;
    const data = sig.signature_data.startsWith('data:image')
      ? sig.signature_data
      : `data:image/png;base64,${sig.signature_data}`;
    sigs[sig.user_id] = { data, type: sig.type };
  }
  return { signatures: sigs, persistedIds };
}

function buildTrainingPayload(
  data: TrainingFormData,
  instructors: TrainingInstructor[],
  isExistingRecord: boolean,
): TrainingUpdatePayload {
  const parsedHours = data.carga_horaria ? Number(data.carga_horaria) : undefined;
  const normalizedInstructors = instructors
    .map((item) => ({
      nome: item.nome.trim(),
      qualificacao: item.qualificacao.trim(),
    }))
    .filter((item) => item.nome.length > 0 || item.qualificacao.length > 0);

  const emptyOrNull = (value?: string): string | null | undefined => {
    const trimmed = value?.trim() || '';
    if (trimmed) return trimmed;
    return isExistingRecord ? null : undefined;
  };

  return {
    nome: data.nome.trim(),
    nr_codigo: data.nr_codigo?.trim() || undefined,
    carga_horaria:
      parsedHours && Number.isFinite(parsedHours) && parsedHours > 0
        ? Math.trunc(parsedHours)
        : undefined,
    bloqueia_operacao_quando_vencido: data.bloqueia_operacao_quando_vencido,
    data_conclusao: data.data_conclusao,
    data_vencimento: data.data_vencimento,
    certificado_url: data.certificado_url?.trim() || undefined,
    conteudo_programatico: emptyOrNull(data.conteudo_programatico),
    local_realizacao: emptyOrNull(data.local_realizacao),
    instrutores:
      normalizedInstructors.length > 0
        ? normalizedInstructors
        : isExistingRecord
          ? null
          : undefined,
    responsavel_tecnico_id: emptyOrNull(data.responsavel_tecnico_id),
    user_id: data.user_id,
    company_id: data.company_id,
    auditado_por_id: data.auditado_por_id?.trim() || undefined,
    data_auditoria: data.data_auditoria?.trim() || undefined,
    resultado_auditoria: data.resultado_auditoria?.trim() || undefined,
    notas_auditoria: data.notas_auditoria?.trim() || undefined,
  };
}

function collectPendingSignatures(
  data: TrainingFormData,
  signatures: SignatureMap,
  persistedSignerIds: Set<string>,
): TrainingSignatureInput[] {
  const allowedIds = [data.user_id, data.responsavel_tecnico_id]
    .filter((value): value is string => Boolean(value))
    .filter((value, index, list) => list.indexOf(value) === index);

  return allowedIds.flatMap((userId) => {
    const signature = signatures[userId];
    if (!signature || persistedSignerIds.has(userId)) {
      return [];
    }
    return [
      {
        user_id: userId,
        signature_data: signature.data,
        type: signature.type,
      },
    ];
  });
}

function stripPersistedSignatures(
  current: SignatureMap,
  persistedIds: Set<string>,
): SignatureMap {
  const next: SignatureMap = {};
  for (const [uid, value] of Object.entries(current)) {
    if (!persistedIds.has(uid)) {
      next[uid] = value;
    }
  }
  return next;
}

function hasIncompleteInstructorRow(instructors: TrainingInstructor[]): boolean {
  return instructors.some((item) => {
    const hasName = item.nome.trim().length > 0;
    const hasQualification = item.qualificacao.trim().length > 0;
    return hasName !== hasQualification;
  });
}

function TrainingInstructorsSection({
  instructors,
  setInstructors,
}: {
  instructors: TrainingInstructor[];
  setInstructors: React.Dispatch<React.SetStateAction<TrainingInstructor[]>>;
}) {
  return (
    <div className="space-y-3 md:col-span-2">
      <div className="flex items-center justify-between gap-2">
        <span className={labelClassName}>Instrutores</span>
        <button
          type="button"
          onClick={() =>
            setInstructors((prev) => [...prev, { nome: '', qualificacao: '' }])
          }
          className="inline-flex items-center gap-1.5 rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] px-3 py-1.5 text-xs font-semibold text-[var(--ds-color-text-secondary)] hover:bg-[var(--ds-color-surface-muted)]"
        >
          <Plus className="h-3.5 w-3.5" />
          Adicionar instrutor
        </button>
      </div>

      {instructors.length === 0 ? (
        <p className={helperClassName}>Nenhum instrutor adicionado.</p>
      ) : (
        <div className="space-y-2.5">
          {instructors.map((instructor, index) => (
            <div
              key={index}
              className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_1fr_auto]"
            >
              <input
                type="text"
                value={instructor.nome}
                aria-label={`Nome do instrutor ${index + 1}`}
                placeholder="Nome do instrutor"
                className={fieldClassName}
                onChange={(e) =>
                  setInstructors((prev) =>
                    prev.map((item, i) =>
                      i === index ? { ...item, nome: e.target.value } : item,
                    ),
                  )
                }
              />
              <input
                type="text"
                value={instructor.qualificacao}
                aria-label={`Qualificação do instrutor ${index + 1}`}
                placeholder="Qualificação (ex: Eng. SST CREA...)"
                className={fieldClassName}
                onChange={(e) =>
                  setInstructors((prev) =>
                    prev.map((item, i) =>
                      i === index
                        ? { ...item, qualificacao: e.target.value }
                        : item,
                    ),
                  )
                }
              />
              <button
                type="button"
                aria-label={`Remover instrutor ${index + 1}`}
                onClick={() =>
                  setInstructors((prev) => prev.filter((_, i) => i !== index))
                }
                className="inline-flex items-center justify-center rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] px-3 py-2 text-[var(--ds-color-danger)] hover:bg-[color:var(--ds-color-danger)]/10"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TrainingReadinessBanners({
  hasFinalPdf,
  signatureRetryPending,
  certificateReadiness,
}: {
  hasFinalPdf: boolean;
  signatureRetryPending: boolean;
  certificateReadiness: TrainingCertificateReadiness | null;
}) {
  return (
    <>
      {hasFinalPdf ? (
        <InlineCallout
          tone="warning"
          className="mx-0 mt-0"
          title="Certificado final emitido: este registro não pode ser editado"
          description="Para renovar, registre um novo treinamento para o mesmo colaborador, com o mesmo nome. O registro novo substitui este quando vencer depois."
          action={
            <Link
              href="/dashboard/trainings/new"
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
            >
              Registrar renovação
            </Link>
          }
        />
      ) : null}

      {signatureRetryPending ? (
        <InlineCallout
          tone="warning"
          className="mx-0 mt-0"
          title="Treinamento salvo, assinatura pendente"
          description="O registro já foi criado. Clique em tentar novamente para enviar apenas a assinatura."
        />
      ) : null}

      {certificateReadiness && !certificateReadiness.eligibleForCertificate ? (
        <InlineCallout
          tone="info"
          className="mx-0 mt-0"
          title="Comprovante interno — requisitos da NR-1 (1.7.1.1) pendentes"
          description={
            <div className="space-y-1.5">
              <p>
                Sem os itens abaixo, o PDF é emitido como Comprovante de
                Treinamento:
              </p>
              <ul className="list-disc pl-5 text-xs">
                {certificateReadiness.missingFields.map((field) => (
                  <li key={field}>{field}</li>
                ))}
              </ul>
            </div>
          }
        />
      ) : null}

      {certificateReadiness?.eligibleForCertificate ? (
        <InlineCallout
          tone="success"
          className="mx-0 mt-0"
          title="Pronto para Certificado de Treinamento (NR-1 1.7.1.1)"
          description="Todos os requisitos da NR-1 estão preenchidos."
        />
      ) : null}
    </>
  );
}

export function TrainingForm({ id }: TrainingFormProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [users, setUsers] = useState<TrainingLookupUser[]>([]);
  const isAdminGeral = isAdminGeralAccount(sessionStore.get());
  const [filteredUsers, setFilteredUsers] = useState<TrainingLookupUser[]>([]);
  const [hasFinalPdf, setHasFinalPdf] = useState(false);
  const [savedTrainingId, setSavedTrainingId] = useState<string | undefined>(id);
  const [signatureRetryPending, setSignatureRetryPending] = useState(false);
  const [certificateReadiness, setCertificateReadiness] =
    useState<TrainingCertificateReadiness | null>(null);
  const [instructors, setInstructors] = useState<TrainingInstructor[]>([]);

  // Estados para assinaturas
  const [isSignatureModalOpen, setIsSignatureModalOpen] = useState(false);
  const [signatures, setSignatures] = useState<SignatureMap>({});
  const [persistedSignerIds, setPersistedSignerIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [currentSigningUser, setCurrentSigningUser] =
    useState<TrainingLookupUser | null>(null);
  const [pendingResetData, setPendingResetData] =
    useState<TrainingFormData | null>(null);

  const previousCompanyIdRef = useRef<string | null>(null);
  const savedTrainingIdRef = useRef<string | undefined>(id);
  const lastSavedPayloadJsonRef = useRef<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    getValues,
    formState: { errors },
  } = useForm<TrainingFormData>({
    resolver: zodResolver(trainingSchema),
    defaultValues: {
      nome: '',
      nr_codigo: '',
      carga_horaria: '',
      // Mesmo padrão do banco: treinamento vencido bloqueia, salvo se desmarcado.
      bloqueia_operacao_quando_vencido: true,
      data_conclusao: '',
      data_vencimento: '',
      certificado_url: '',
      conteudo_programatico: '',
      local_realizacao: '',
      responsavel_tecnico_id: '',
      user_id: '',
      company_id: isAdminGeral ? '' : (sessionStore.get()?.companyId || ''),
      auditado_por_id: '',
      data_auditoria: '',
      resultado_auditoria: '',
      notas_auditoria: '',
    },
  });

  const selectedCompanyId = watch('company_id');
  const selectedWorkerId = watch('user_id');
  const selectedTechLeadId = watch('responsavel_tecnico_id');

  useEffect(() => {
    savedTrainingIdRef.current = id;
    setSavedTrainingId(id);
    setSignatureRetryPending(false);
    lastSavedPayloadJsonRef.current = null;
  }, [id]);

  useEffect(() => {
    let cancelled = false;

    async function loadExistingTraining(trainingId: string) {
      setSignatures({});
      setPersistedSignerIds(new Set());
      setHasFinalPdf(false);
      // Com o certificado emitido o backend recusa a edição; a tela avisa
      // antes. Se a consulta falhar, a recusa ainda acontece ao salvar.
      void trainingsService
        .getPdfAccess(trainingId)
        .then((access) => {
          if (!cancelled) setHasFinalPdf(access.hasFinalPdf);
        })
        .catch((error) => {
          logger.error('Erro ao consultar o certificado do treinamento:', error);
        });

      const docSignaturesPromise = signaturesService.findByDocument(
        trainingId,
        'TRAINING',
      );
      const trainingData = await trainingsService.findOne(trainingId);
      if (cancelled) return;

      setCertificateReadiness(trainingData.certificate_readiness ?? null);
      setInstructors(mapLoadedInstructors(trainingData));
      previousCompanyIdRef.current = trainingData.company_id;
      reset(mapTrainingToFormValues(trainingData));

      void docSignaturesPromise
        .then((docSignatures) => {
          if (cancelled) return;
          const mapped = mapLoadedSignatures(docSignatures);
          setPersistedSignerIds(mapped.persistedIds);
          setSignatures(mapped.signatures);
        })
        .catch((error) => {
          if (cancelled) return;
          logger.error('Erro ao carregar assinaturas do treinamento:', error);
          toast.error(
            'As assinaturas do treinamento não puderam ser carregadas agora.',
          );
        });
    }

    async function loadInitialData() {
      try {
        if (isAdminGeral) {
          setCompanies(await companiesService.findAll());
        }
        if (id) {
          await loadExistingTraining(id);
        }
      } catch (error) {
        logger.error('Erro ao carregar dados:', error);
        showApiError(error, 'Erro ao carregar dados para o formulário.');
        router.push('/dashboard/trainings');
      } finally {
        if (!cancelled) setFetching(false);
      }
    }

    void loadInitialData();
    return () => {
      cancelled = true;
    };
  }, [id, isAdminGeral, reset, router]);

  useEffect(() => {
    const previousCompanyId = previousCompanyIdRef.current;
    previousCompanyIdRef.current = selectedCompanyId;

    if (previousCompanyId === null) {
      return;
    }

    if (previousCompanyId !== selectedCompanyId) {
      setValue('user_id', '');
      setValue('responsavel_tecnico_id', '');
      setValue('auditado_por_id', '');
      setSignatures({});
      setPersistedSignerIds(new Set());
      setCurrentSigningUser(null);
    }
  }, [selectedCompanyId, setValue]);

  useEffect(() => {
    let cancelled = false;

    async function loadCompanyUsers() {
      if (!selectedCompanyId) {
        setUsers([]);
        setFilteredUsers([]);
        return;
      }

      try {
        const companyUsers = await trainingsService.findAllLookupUsers(
          selectedCompanyId || undefined,
        );
        if (cancelled) {
          return;
        }
        setUsers(companyUsers);
        setFilteredUsers(companyUsers);
      } catch (error) {
        logger.error('Erro ao carregar colaboradores por empresa:', error);
        if (!cancelled) {
          setUsers([]);
          setFilteredUsers([]);
        }
      }
    }

    void loadCompanyUsers();

    return () => {
      cancelled = true;
    };
  }, [selectedCompanyId]);

  useEffect(() => {
    if (users.length === 0) {
      return;
    }
    for (const field of [
      'user_id',
      'responsavel_tecnico_id',
      'auditado_por_id',
    ] as const) {
      const currentValue = getValues(field);
      if (currentValue) {
        setValue(field, currentValue);
      }
    }
  }, [users, getValues, setValue]);

  const handleOpenSignatureFor = (targetUserId: string | undefined, emptyMessage: string) => {
    if (!targetUserId) {
      toast.error(emptyMessage);
      return;
    }
    const user = users.find((item) => item.id === targetUserId);
    if (user) {
      setCurrentSigningUser(user);
      setIsSignatureModalOpen(true);
    }
  };

  const handleSaveSignature = (signatureData: string, type: string) => {
    if (!currentSigningUser) {
      return;
    }
    const signerId = currentSigningUser.id;
    setSignatures((prev) => ({
      ...prev,
      [signerId]: { data: signatureData, type },
    }));
    toast.success(`Assinatura de ${currentSigningUser.nome} capturada!`);
  };

  async function persistTrainingRecord(
    data: TrainingFormData,
    confirmSignatureReset: boolean,
  ): Promise<{
    trainingId: string;
    persistedSigners: Set<string>;
    effectiveSignatures: SignatureMap;
    signaturesReset: boolean;
  }> {
    const activeId = savedTrainingIdRef.current;
    const formSnapshotJson = JSON.stringify({ data, instructors });

    if (!activeId) {
      const payload = buildTrainingPayload(data, instructors, false);
      const created = await trainingsService.create(payload);
      savedTrainingIdRef.current = created.id;
      setSavedTrainingId(created.id);
      lastSavedPayloadJsonRef.current = formSnapshotJson;
      if (created.certificate_readiness) {
        setCertificateReadiness(created.certificate_readiness);
      }
      return {
        trainingId: created.id,
        persistedSigners: persistedSignerIds,
        effectiveSignatures: signatures,
        signaturesReset: false,
      };
    }

    if (
      !confirmSignatureReset &&
      lastSavedPayloadJsonRef.current === formSnapshotJson
    ) {
      return {
        trainingId: activeId,
        persistedSigners: persistedSignerIds,
        effectiveSignatures: signatures,
        signaturesReset: false,
      };
    }

    const payload = buildTrainingPayload(data, instructors, true);
    const updated = await trainingsService.update(activeId, {
      ...payload,
      ...(confirmSignatureReset ? { confirm_signature_reset: true } : {}),
    });
    lastSavedPayloadJsonRef.current = formSnapshotJson;
    if (updated.certificate_readiness) {
      setCertificateReadiness(updated.certificate_readiness);
    }
    if (!confirmSignatureReset) {
      return {
        trainingId: activeId,
        persistedSigners: persistedSignerIds,
        effectiveSignatures: signatures,
        signaturesReset: false,
      };
    }

    const nextSignatures = stripPersistedSignatures(
      signatures,
      persistedSignerIds,
    );
    setPersistedSignerIds(new Set());
    setSignatures(nextSignatures);
    return {
      trainingId: activeId,
      persistedSigners: new Set(),
      effectiveSignatures: nextSignatures,
      signaturesReset: true,
    };
  }

  async function persistPendingSignatures(
    trainingId: string,
    companyId: string,
    pendingSignatures: TrainingSignatureInput[],
    currentPersisted: Set<string>,
  ): Promise<boolean> {
    if (pendingSignatures.length === 0) {
      return true;
    }
    try {
      const sigResult = await trainingsService.replaceSignatures(
        trainingId,
        pendingSignatures,
        companyId,
      );
      const nextPersisted = new Set(currentPersisted);
      pendingSignatures.forEach((sig) => nextPersisted.add(sig.user_id));
      setPersistedSignerIds(nextPersisted);
      setSignatureRetryPending(false);
      if (sigResult.certificate_readiness) {
        setCertificateReadiness(sigResult.certificate_readiness);
      }
      return true;
    } catch (sigError) {
      setSignatureRetryPending(true);
      logger.error('Erro ao salvar assinaturas do treinamento:', sigError);
      toast.error(
        'Treinamento salvo, mas não foi possível registrar a assinatura. Tente novamente.',
      );
      return false;
    }
  }

  async function submitTraining(
    data: TrainingFormData,
    confirmSignatureReset: boolean,
  ) {
    if (hasIncompleteInstructorRow(instructors)) {
      toast.error('Preencha nome e qualificação de cada instrutor informado.');
      return;
    }

    const hadIdBefore = Boolean(savedTrainingIdRef.current);
    try {
      setLoading(true);
      const {
        trainingId,
        persistedSigners,
        effectiveSignatures,
        signaturesReset,
      } = await persistTrainingRecord(data, confirmSignatureReset);
      const pendingSignatures = collectPendingSignatures(
        data,
        effectiveSignatures,
        persistedSigners,
      );
      const signaturesOk = await persistPendingSignatures(
        trainingId,
        data.company_id,
        pendingSignatures,
        persistedSigners,
      );
      if (!signaturesOk) {
        return;
      }

      if (signaturesReset) {
        toast.success(
          'Treinamento atualizado. As assinaturas anteriores foram removidas e precisam ser coletadas novamente.',
        );
      } else {
        toast.success(
          hadIdBefore
            ? 'Treinamento atualizado com sucesso!'
            : 'Treinamento registrado com sucesso!',
        );
      }
      router.push('/dashboard/trainings');
      router.refresh();
    } catch (error) {
      const reasons = extractSignatureResetReasons(error);
      if (reasons.length > 0 && !confirmSignatureReset) {
        setPendingResetData(data);
        return;
      }
      logger.error('Erro ao salvar treinamento:', error);
      handleApiError(error, 'Treinamento');
    } finally {
      setLoading(false);
    }
  }

  async function onSubmit(data: TrainingFormData) {
    await submitTraining(data, false);
  }

  const workerSigned = Boolean(
    selectedWorkerId &&
      (signatures[selectedWorkerId] || persistedSignerIds.has(selectedWorkerId)),
  );
  const techLeadSigned = Boolean(
    selectedTechLeadId &&
      (signatures[selectedTechLeadId] ||
        persistedSignerIds.has(selectedTechLeadId)),
  );

  const submitLabel = signatureRetryPending
    ? 'Tentar assinatura novamente'
    : savedTrainingId
      ? 'Salvar alterações'
      : 'Registrar treinamento';

  return (
    <div className="ds-form-page mx-auto max-w-4xl space-y-6">
      {fetching ? (
        <div className="rounded-[var(--ds-radius-xl)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)] p-6 shadow-[var(--ds-shadow-sm)]">
          <InlineLoadingState
            label={id ? 'Carregando treinamento' : 'Preparando treinamento'}
          />
        </div>
      ) : null}

      <PageHeader
        eyebrow="Gestão de treinamentos"
        title={savedTrainingId ? 'Editar treinamento' : 'Novo treinamento'}
        description="Registre validade, dados da NR-1 e assinaturas do treinamento."
        icon={
          <Link
            href="/dashboard/trainings"
            className="rounded-full p-2 text-[var(--ds-color-text-muted)] transition-colors hover:bg-[var(--ds-color-primary-subtle)] hover:text-[var(--ds-color-text-primary)]"
            aria-label="Voltar para a lista de treinamentos"
            title="Voltar"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <StatusPill tone="info">Treinamento</StatusPill>
            <StatusPill tone={savedTrainingId ? 'warning' : 'success'}>
              {savedTrainingId ? 'Edição' : 'Novo cadastro'}
            </StatusPill>
            <StatusPill tone={workerSigned ? 'success' : 'warning'}>
              {workerSigned ? 'Assinado' : 'Assinatura pendente'}
            </StatusPill>
          </div>
        }
      />

      <TrainingReadinessBanners
        hasFinalPdf={hasFinalPdf}
        signatureRetryPending={signatureRetryPending}
        certificateReadiness={certificateReadiness}
      />

      <form
        onSubmit={handleSubmit(onSubmit, warnInvalidForm)}
        className="space-y-5 rounded-[var(--ds-radius-xl)] border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-[var(--ds-shadow-sm)]"
      >
        <fieldset
          disabled={hasFinalPdf}
          className={`${sectionCardClassName} min-w-0`}
        >
          <div className={sectionHeaderClassName}>
            <p className={sectionEyebrowClassName}>Contexto e vigência</p>
            <p className={sectionDescriptionClassName}>
              Defina empresa, colaborador, treinamento e datas. A assinatura
              pode ser coletada agora ou depois.
            </p>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-2">
            {isAdminGeral ? (
              <div className="space-y-2 md:col-span-2">
                <label htmlFor="company_id" className={labelClassName}>
                  Empresa
                </label>
                <select
                  id="company_id"
                  {...register('company_id')}
                  aria-invalid={errors.company_id ? 'true' : undefined}
                  className={fieldClassName}
                >
                  <option value="">Selecione uma empresa</option>
                  {companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.razao_social}
                    </option>
                  ))}
                </select>
                {errors.company_id ? (
                  <p className={errorClassName}>{errors.company_id.message}</p>
                ) : (
                  <p className={helperClassName}>
                    A empresa define o tenant e a base de colaboradores
                    disponíveis.
                  </p>
                )}
              </div>
            ) : (
              <input type="hidden" {...register('company_id')} />
            )}

            <div className="space-y-2 md:col-span-2">
              <label htmlFor="user_id" className={labelClassName}>
                Colaborador
              </label>
              <div className="flex flex-col gap-2 md:flex-row">
                <select
                  id="user_id"
                  {...register('user_id')}
                  disabled={!selectedCompanyId}
                  aria-invalid={errors.user_id ? 'true' : undefined}
                  className={`${fieldClassName} disabled:bg-[var(--ds-color-surface-muted)] md:flex-1`}
                  onChange={(e) => {
                    const prevWorker = selectedWorkerId;
                    setValue('user_id', e.target.value);
                    if (prevWorker && prevWorker !== e.target.value) {
                      setSignatures((prev) => {
                        const next = { ...prev };
                        delete next[prevWorker];
                        return next;
                      });
                    }
                  }}
                >
                  <option value="">Selecione um colaborador</option>
                  {filteredUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.nome} - {user.funcao}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    handleOpenSignatureFor(
                      selectedWorkerId,
                      'Selecione um colaborador primeiro.',
                    )
                  }
                  disabled={
                    !selectedWorkerId ||
                    persistedSignerIds.has(selectedWorkerId)
                  }
                  aria-label="Assinar colaborador"
                  className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--ds-radius-md)] px-4 py-2.5 text-sm font-semibold shadow-sm transition-all md:w-44 ${
                    workerSigned
                      ? 'border border-[var(--ds-color-success-border)] bg-[var(--ds-color-success-subtle)] text-[var(--ds-color-success)]'
                      : 'border border-[var(--ds-color-action-primary)] bg-[var(--ds-color-action-primary)] text-[var(--ds-color-action-primary-foreground)] hover:bg-[var(--ds-color-action-primary-hover)] disabled:opacity-50'
                  }`}
                >
                  {workerSigned ? (
                    <>
                      <CheckCircle className="h-4 w-4" />
                      <span>Assinado</span>
                    </>
                  ) : (
                    <>
                      <PenTool className="h-4 w-4" />
                      <span>Assinar</span>
                    </>
                  )}
                </button>
              </div>
              {errors.user_id ? (
                <p className={errorClassName}>{errors.user_id.message}</p>
              ) : !selectedCompanyId ? (
                <p className={helperClassName}>
                  Selecione uma empresa para liberar a lista de colaboradores.
                </p>
              ) : (
                <p className={helperClassName}>
                  Opcional ao salvar; obrigatória para o Certificado NR-1.
                </p>
              )}
            </div>

            <div className="space-y-2 md:col-span-2">
              <label htmlFor="nome" className={labelClassName}>
                Nome do Treinamento / NR
              </label>
              <input
                id="nome"
                type="text"
                {...register('nome')}
                aria-invalid={errors.nome ? 'true' : undefined}
                className={fieldClassName}
                placeholder="Ex: NR-35 Trabalho em Altura"
              />
              {errors.nome ? (
                <p className={errorClassName}>{errors.nome.message}</p>
              ) : (
                <p className={helperClassName}>
                  Use o nome oficial ou a NR para facilitar buscas e controle de
                  vencimento.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="nr_codigo" className={labelClassName}>
                Código da NR (Opcional)
              </label>
              <input
                id="nr_codigo"
                type="text"
                {...register('nr_codigo')}
                className={fieldClassName}
                placeholder="Ex: NR-35"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="carga_horaria" className={labelClassName}>
                Carga horária (h)
              </label>
              <input
                id="carga_horaria"
                type="number"
                min={1}
                step={1}
                {...register('carga_horaria')}
                className={fieldClassName}
                placeholder="Ex: 8"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="data_conclusao" className={labelClassName}>
                Data de Conclusão
              </label>
              <input
                id="data_conclusao"
                type="date"
                {...register('data_conclusao')}
                aria-invalid={errors.data_conclusao ? 'true' : undefined}
                className={fieldClassName}
              />
              {errors.data_conclusao ? (
                <p className={errorClassName}>
                  {errors.data_conclusao.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <label htmlFor="data_vencimento" className={labelClassName}>
                Data de Vencimento
              </label>
              <input
                id="data_vencimento"
                type="date"
                {...register('data_vencimento')}
                aria-invalid={errors.data_vencimento ? 'true' : undefined}
                className={fieldClassName}
              />
              {errors.data_vencimento ? (
                <p className={errorClassName}>
                  {errors.data_vencimento.message}
                </p>
              ) : null}
            </div>

            <div className="flex items-start gap-3 pt-1 md:col-span-2">
              <input
                id="bloqueia_operacao_quando_vencido"
                type="checkbox"
                {...register('bloqueia_operacao_quando_vencido')}
                className="mt-0.5 h-4 w-4 rounded border border-[var(--ds-color-border-default)] accent-[var(--ds-color-action-primary)]"
              />
              <div className="space-y-1">
                <label
                  htmlFor="bloqueia_operacao_quando_vencido"
                  className={labelClassName}
                >
                  Bloqueia operação quando vencido
                </label>
                <p className={helperClassName}>
                  Quando marcado, o vencimento deste treinamento impede o
                  colaborador de operar em campo.
                </p>
              </div>
            </div>

            <div className="space-y-2 md:col-span-2">
              <label htmlFor="certificado_url" className={labelClassName}>
                URL do Certificado (Opcional)
              </label>
              <input
                id="certificado_url"
                type="url"
                {...register('certificado_url')}
                className={fieldClassName}
                placeholder="https://..."
              />
            </div>
          </div>
        </fieldset>

        <fieldset
          disabled={hasFinalPdf}
          className={`${sectionCardClassName} min-w-0`}
        >
          <div className={sectionHeaderClassName}>
            <p className={sectionEyebrowClassName}>
              Dados do Certificado NR-1 (1.7.1.1)
            </p>
            <p className={sectionDescriptionClassName}>
              Campos opcionais. Quando todos estão preenchidos e assinados, o
              PDF sai como Certificado de Treinamento.
            </p>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="space-y-2 md:col-span-2">
              <label htmlFor="local_realizacao" className={labelClassName}>
                Local de realização
              </label>
              <input
                id="local_realizacao"
                type="text"
                maxLength={255}
                {...register('local_realizacao')}
                className={fieldClassName}
                placeholder="Ex: Sala de Treinamento — Obra Norte"
              />
            </div>

            <div className="space-y-2 md:col-span-2">
              <label htmlFor="conteudo_programatico" className={labelClassName}>
                Conteúdo programático
              </label>
              <textarea
                id="conteudo_programatico"
                rows={4}
                {...register('conteudo_programatico')}
                className={fieldClassName}
                placeholder="Tópicos abordados na capacitação..."
              />
            </div>

            <div className="space-y-2 md:col-span-2">
              <label
                htmlFor="responsavel_tecnico_id"
                className={labelClassName}
              >
                Responsável técnico
              </label>
              <div className="flex flex-col gap-2 md:flex-row">
                <select
                  id="responsavel_tecnico_id"
                  {...register('responsavel_tecnico_id')}
                  disabled={!selectedCompanyId}
                  className={`${fieldClassName} disabled:bg-[var(--ds-color-surface-muted)] md:flex-1`}
                  onChange={(e) => {
                    const prevTech = selectedTechLeadId;
                    setValue('responsavel_tecnico_id', e.target.value);
                    if (prevTech && prevTech !== e.target.value) {
                      setSignatures((prev) => {
                        const next = { ...prev };
                        delete next[prevTech];
                        return next;
                      });
                    }
                  }}
                >
                  <option value="">Selecione o responsável técnico</option>
                  {filteredUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.nome} - {user.funcao}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    handleOpenSignatureFor(
                      selectedTechLeadId,
                      'Selecione o responsável técnico primeiro.',
                    )
                  }
                  disabled={
                    !selectedTechLeadId ||
                    persistedSignerIds.has(selectedTechLeadId)
                  }
                  aria-label="Assinar responsável técnico"
                  className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--ds-radius-md)] px-4 py-2.5 text-sm font-semibold shadow-sm transition-all md:w-44 ${
                    techLeadSigned
                      ? 'border border-[var(--ds-color-success-border)] bg-[var(--ds-color-success-subtle)] text-[var(--ds-color-success)]'
                      : 'border border-[var(--ds-color-action-primary)] bg-[var(--ds-color-action-primary)] text-[var(--ds-color-action-primary-foreground)] hover:bg-[var(--ds-color-action-primary-hover)] disabled:opacity-50'
                  }`}
                >
                  {techLeadSigned ? (
                    <>
                      <CheckCircle className="h-4 w-4" />
                      <span>Assinado</span>
                    </>
                  ) : (
                    <>
                      <PenTool className="h-4 w-4" />
                      <span>Assinar</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <TrainingInstructorsSection
              instructors={instructors}
              setInstructors={setInstructors}
            />
          </div>
        </fieldset>

        <fieldset disabled={hasFinalPdf} className="min-w-0">
          <AuditSection
            register={register}
            auditors={users.filter(
              (u) => u.role === 'admin' || u.role === 'manager',
            )}
            disabled={!selectedCompanyId}
          />
        </fieldset>

        <div className="flex flex-col-reverse gap-3 border-t border-[var(--ds-color-border-subtle)] pt-6 md:flex-row md:justify-end">
          <Link
            href="/dashboard/trainings"
            className="inline-flex items-center justify-center rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] px-4 py-2.5 text-sm font-semibold text-[var(--ds-color-text-secondary)] hover:bg-[var(--ds-color-surface-muted)]"
          >
            Cancelar
          </Link>
          <button
            type="submit"
            disabled={loading || hasFinalPdf}
            className="inline-flex items-center justify-center rounded-[var(--ds-radius-md)] bg-[var(--ds-color-action-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--ds-color-action-primary-foreground)] transition-colors hover:bg-[var(--ds-color-action-primary-hover)] disabled:opacity-50"
          >
            {loading ? (
              <div className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-[var(--ds-color-action-primary-foreground)] border-t-transparent"></div>
            ) : (
              <Save className="mr-2 h-4 w-4" />
            )}
            {submitLabel}
          </button>
        </div>
      </form>

      <SignatureModal
        isOpen={isSignatureModalOpen}
        onClose={() => setIsSignatureModalOpen(false)}
        onSave={handleSaveSignature}
        userName={currentSigningUser?.nome || 'Colaborador'}
      />

      <ConfirmModal
        open={Boolean(pendingResetData)}
        onClose={() => !loading && setPendingResetData(null)}
        onConfirm={() => {
          const dataToSubmit = pendingResetData;
          setPendingResetData(null);
          if (dataToSubmit) {
            void submitTraining(dataToSubmit, true);
          }
        }}
        title="Resetar assinaturas?"
        description="Alterar dados assinados remove as assinaturas atuais deste treinamento. Deseja continuar?"
        confirmLabel="Remover assinaturas e salvar"
        loading={loading}
      />
    </div>
  );
}
