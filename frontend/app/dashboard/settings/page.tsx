'use client';
import { logger } from '@/lib/logger';

import { useRef, useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { toast } from 'sonner';
import axios from 'axios';
import { maskCpf } from '@/lib/format/cpf';
import {
  BellRing,
  ClipboardList,
  Download,
  Clock3,
  FileCheck2,
  FileText,
  GraduationCap,
  Settings,
  ShieldCheck,
  Stethoscope,
  Users,
  Building2,
  Map,
  HardHat,
  AlertTriangle,
  Wrench,
  Construction,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Permission } from '@/lib/permissions';
import api from '@/lib/api';
import { companiesService, Company } from '@/services/companiesService';
import { ptsService, PtApprovalRules } from '@/services/ptsService';
import {
  privacyRequestsService,
  privacyRequestStatusLabels,
  privacyRequestTypeLabels,
  PrivacyRequest,
  PrivacyRequestType,
} from '@/services/privacyRequestsService';
import { usersService } from '@/services/usersService';
import { authService } from '@/services/authService';
import { SophieStatusCard } from '@/components/SophieStatusCard';
import { UserModuleAccessManager } from '@/components/UserModuleAccessManager';
import { isTemporarilyVisibleDashboardRoute } from '@/lib/temporarilyHiddenModules';
import { consentsService } from '@/services/consentsService';
import { extractMailDispatchErrorMessage, mailService } from '@/services/mailService';
import { safeToLocaleString, toIsoStringValue } from '@/lib/date/safeFormat';
import { isSafeImagePreviewUrl } from '@/lib/security/is-safe-image-preview-url';
import { safeExternalArtifactUrl } from '@/lib/security/safe-external-url';
import { getBrazilDateKey } from '@/lib/date/brazilCivilDate';

const DEFAULT_ALERT_SETTINGS = {
  recipients: '',
  enabled: true,
  includeWhatsapp: false,
  lookaheadDays: 30,
  includeComplianceSummary: true,
  includeOperationsSummary: true,
  includeOccurrencesSummary: true,
  deliveryHour: 8,
  weekdaysOnly: true,
  cadenceDays: 1,
  skipWhenNoPending: false,
  minimumPendingItems: 0,
  subjectPrefix: '',
  snoozeUntil: '',
};

const privacyRequestTypeOptions: PrivacyRequestType[] = [
  'confirmation',
  'access',
  'correction',
  'anonymization',
  'deletion',
  'portability',
  'sharing_info',
  'consent_revocation',
  'automated_decision_review',
];

const toDatetimeLocalValue = (isoValue?: string | null) => {
  if (!isoValue) return '';
  const parsed = new Date(isoValue);
  if (Number.isNaN(parsed.getTime())) return '';
  const tzOffset = parsed.getTimezoneOffset() * 60_000;
  const localTime = new Date(parsed.getTime() - tzOffset);
  return localTime.toISOString().slice(0, 16);
};

export default function SettingsPage() {
  const { user, hasPermission, isAdminGeral } = useAuth();
  const isTenantAdmin =
    isAdminGeral ||
    user?.role === 'Administrador da Empresa' ||
    user?.profile?.nome === 'Administrador da Empresa';
  const isAdmin = isTenantAdmin;
  const [currentPassword, setCurrentPassword] = useState('');
  const timerRef = useRef<number | undefined>(undefined);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [aiConsent, setAiConsent] = useState<boolean>(user?.ai_processing_consent ?? false);
  const [savingAiConsent, setSavingAiConsent] = useState(false);
  const [company, setCompany] = useState<Company | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoDraft, setLogoDraft] = useState<string | null>(null);
  const [logoRemoved, setLogoRemoved] = useState(false);
  const [savingLogo, setSavingLogo] = useState(false);
  const [loadingLogo, setLoadingLogo] = useState(true);
  const [approvalRules, setApprovalRules] = useState<PtApprovalRules | null>(null);
  const [loadingApprovalRules, setLoadingApprovalRules] = useState(false);
  const [savingApprovalRules, setSavingApprovalRules] = useState(false);
  const [alertRecipients, setAlertRecipients] = useState('');
  const [alertAutomationEnabled, setAlertAutomationEnabled] = useState(true);
  const [includeWhatsappAlerts, setIncludeWhatsappAlerts] = useState(false);
  const [alertLookaheadDays, setAlertLookaheadDays] = useState<number>(30);
  const [includeComplianceSummary, setIncludeComplianceSummary] = useState(true);
  const [includeOperationsSummary, setIncludeOperationsSummary] = useState(true);
  const [includeOccurrencesSummary, setIncludeOccurrencesSummary] = useState(true);
  const [alertDeliveryHour, setAlertDeliveryHour] = useState<number>(8);
  const [alertWeekdaysOnly, setAlertWeekdaysOnly] = useState(true);
  const [alertCadenceDays, setAlertCadenceDays] = useState<number>(1);
  const [skipWhenNoPending, setSkipWhenNoPending] = useState(false);
  const [minimumPendingItems, setMinimumPendingItems] = useState<number>(0);
  const [alertSubjectPrefix, setAlertSubjectPrefix] = useState('');
  const [alertSnoozeUntil, setAlertSnoozeUntil] = useState('');
  const [lastScheduledDispatchAt, setLastScheduledDispatchAt] = useState<string | null>(null);
  const [nextScheduledDispatchAt, setNextScheduledDispatchAt] = useState<string | null>(null);
  const [savingAlertSettings, setSavingAlertSettings] = useState(false);
  const [loadingAlertSettings, setLoadingAlertSettings] = useState(false);
  const [alertFallbackRecipients, setAlertFallbackRecipients] = useState<string[]>([]);
  const [mailProviderConfigured, setMailProviderConfigured] = useState(true);
  const [dispatchingAlerts, setDispatchingAlerts] = useState(false);
  const [loadingAlertPreview, setLoadingAlertPreview] = useState(false);
  const [alertPreview, setAlertPreview] = useState<{
    generatedAt: string;
    lookaheadDays: number;
    pendingItemsCount: number;
    compliancePendingCount: number;
    operationsPendingCount: number;
    occurrencesPendingCount: number;
    summary: string;
  } | null>(null);
  const [lastAlertDispatch, setLastAlertDispatch] = useState<{
    recipients: string[];
    previewUrl?: string;
    usingTestAccount?: boolean;
    whatsappSent?: boolean;
  } | null>(null);
  const [privacyRequests, setPrivacyRequests] = useState<PrivacyRequest[]>([]);
  const [loadingPrivacyRequests, setLoadingPrivacyRequests] = useState(false);
  const [creatingPrivacyRequest, setCreatingPrivacyRequest] = useState(false);
  const [privacyRequestType, setPrivacyRequestType] = useState<PrivacyRequestType>('access');
  const [privacyRequestDescription, setPrivacyRequestDescription] = useState('');
  const [exportingMyData, setExportingMyData] = useState(false);
  const [exportConfirmOpen, setExportConfirmOpen] = useState(false);
  const [exportStepUpValue, setExportStepUpValue] = useState('');
  const [exportStepUpMethod, setExportStepUpMethod] = useState<'password' | 'code'>('password');

  const managementLinks = [
    {
      label: 'Usuários e Acessos',
      href: '/dashboard/users',
      icon: Users,
      permission: Permission.CAN_MANAGE_USERS,
    },
    { label: 'Empresas', href: '/dashboard/companies', icon: Building2, adminOnly: true },
    {
      label: 'Obras/Setores',
      href: '/dashboard/sites',
      icon: Map,
      permission: Permission.CAN_MANAGE_SITES,
    },
    { label: 'Atividades', href: '/dashboard/activities', icon: HardHat, adminOnly: true },
    { label: 'Riscos', href: '/dashboard/risks', icon: AlertTriangle, adminOnly: true },
    { label: 'EPIs', href: '/dashboard/epis', icon: ShieldCheck, adminOnly: true },
    {
      label: 'Treinamentos',
      href: '/dashboard/trainings',
      icon: GraduationCap,
      permission: Permission.CAN_VIEW_TRAININGS,
    },
    {
      label: 'Exames médicos',
      href: '/dashboard/medical-exams',
      icon: Stethoscope,
      permission: Permission.CAN_VIEW_MEDICAL_EXAMS,
    },
    {
      label: 'Fichas de EPI',
      href: '/dashboard/epi-fichas',
      icon: FileText,
      permission: Permission.CAN_VIEW_EPI_ASSIGNMENTS,
    },
    { label: 'Ferramentas', href: '/dashboard/tools', icon: Wrench, adminOnly: true },
    { label: 'Máquinas', href: '/dashboard/machines', icon: Construction, adminOnly: true },
  ];
  const visibleManagementLinks = managementLinks.filter(
    (link) =>
      isTemporarilyVisibleDashboardRoute(link.href) &&
      (link.adminOnly ? isAdmin : true) &&
      (!link.permission || hasPermission(link.permission)),
  );
  const occupationalLinks = [
    {
      label: 'Treinamentos',
      href: '/dashboard/trainings',
      icon: GraduationCap,
      permission: Permission.CAN_VIEW_TRAININGS,
    },
    {
      label: 'Exames médicos',
      href: '/dashboard/medical-exams',
      icon: Stethoscope,
      permission: Permission.CAN_VIEW_MEDICAL_EXAMS,
    },
    {
      label: 'Fichas de EPI',
      href: '/dashboard/epi-fichas',
      icon: FileText,
      permission: Permission.CAN_VIEW_EPI_ASSIGNMENTS,
    },
    { label: 'EPIs', href: '/dashboard/epis', icon: ShieldCheck, adminOnly: true },
  ].filter(
    (link) =>
      isTemporarilyVisibleDashboardRoute(link.href) &&
      (link.adminOnly ? isAdmin : true) &&
      (!link.permission || hasPermission(link.permission)),
  );
  const governanceAreas = [
    {
      id: 'access',
      label: 'Usuários e acessos',
      description: 'Governança de perfis, escopos e trilha de responsabilidade.',
      href: '/dashboard/users',
      icon: Users,
      status: 'Ativo',
      visible:
        hasPermission(Permission.CAN_MANAGE_USERS) &&
        isTemporarilyVisibleDashboardRoute('/dashboard/users'),
    },
    {
      id: 'sla',
      label: 'Prazos e SLAs',
      description: 'Acompanhamento de janelas, vencimentos e carga operacional.',
      href: '/dashboard/calendar',
      icon: Clock3,
      status: hasPermission(Permission.CAN_VIEW_DASHBOARD) ? 'Ativo' : 'Sem acesso',
      visible: isTemporarilyVisibleDashboardRoute('/dashboard/calendar'),
    },
    {
      id: 'dossiers',
      label: 'Dossiês e evidências',
      description: 'Pacote oficial de conformidade por colaborador e obra/setor.',
      href: '/dashboard/dossiers',
      icon: FileCheck2,
      status: 'Ativo',
      visible: isTemporarilyVisibleDashboardRoute('/dashboard/dossiers'),
    },
    {
      id: 'document-pendencies',
      label: 'Pendências documentais',
      description: 'Monitoramento centralizado de pendências críticas e riscos de prazo.',
      href: '/dashboard/document-pendencies',
      icon: ShieldCheck,
      status: hasPermission(Permission.CAN_VIEW_DASHBOARD) ? 'Ativo' : 'Sem acesso',
      visible: isTemporarilyVisibleDashboardRoute('/dashboard/document-pendencies'),
    },
    {
      id: 'notifications',
      label: 'Notificações corporativas',
      description: 'Destino de alertas por e-mail, periodicidade e escalonamento.',
      href: '#notificacoes-corporativas',
      icon: BellRing,
      status: hasPermission(Permission.CAN_MANAGE_MAIL) ? 'Ativo' : 'Sem acesso',
      visible: true,
    },
    {
      id: 'privacy-requests',
      label: 'Requisições LGPD',
      description: 'Triagem, prazo interno e resposta aos direitos dos titulares.',
      href: '/dashboard/privacy-requests',
      icon: ClipboardList,
      status: isTenantAdmin ? 'Ativo' : 'Sem acesso',
      visible: true,
    },
  ].filter((area) => area.visible);

  useEffect(() => {
    const timer = timerRef.current;

    return () => {
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadCompany = async () => {
      if (!user?.company_id) {
        setLoadingLogo(false);
        return;
      }
      try {
        const data = await companiesService.findOne(user.company_id);
        if (!active) return;
        setCompany(data);
        setLogoPreview(data.logo_url || null);
      } catch (error) {
        logger.error('Erro ao carregar dados da empresa:', error);
        toast.error('Não foi possível carregar a logo da empresa.');
      } finally {
        if (active) setLoadingLogo(false);
      }
    };

    loadCompany();
    return () => {
      active = false;
    };
  }, [user?.company_id]);

  useEffect(() => {
    if (!hasPermission(Permission.CAN_USE_AI)) return;
    let active = true;

    consentsService
      .getStatus()
      .then(({ consents }) => {
        if (!active) return;
        const current = consents.find((consent) => consent.type === 'ai_processing');
        setAiConsent(Boolean(current?.active && !current.needsReacceptance));
      })
      .catch(() => {
        if (active) setAiConsent(false);
      });

    return () => {
      active = false;
    };
  }, [hasPermission]);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;

    const loadPrivacyRequests = async () => {
      try {
        setLoadingPrivacyRequests(true);
        const requests = await privacyRequestsService.listMine();
        if (!active) return;
        setPrivacyRequests(requests);
      } catch (error) {
        logger.error('Erro ao carregar requisições LGPD:', error);
        toast.error('Não foi possível carregar suas requisições de privacidade.');
      } finally {
        if (active) setLoadingPrivacyRequests(false);
      }
    };

    void loadPrivacyRequests();
    return () => {
      active = false;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!hasPermission(Permission.CAN_MANAGE_PT)) return;
    let active = true;
    const loadApprovalRules = async () => {
      try {
        setLoadingApprovalRules(true);
        const rules = await ptsService.getApprovalRules();
        if (!active) return;
        setApprovalRules(rules);
      } catch (error) {
        logger.error('Erro ao carregar regras de aprovação de PT:', error);
        toast.error('Não foi possível carregar regras de aprovação da PT.');
      } finally {
        if (active) setLoadingApprovalRules(false);
      }
    };

    void loadApprovalRules();
    return () => {
      active = false;
    };
  }, [hasPermission]);

  useEffect(() => {
    if (!hasPermission(Permission.CAN_MANAGE_MAIL)) return;
    let active = true;

    const loadAlertSettings = async () => {
      try {
        setLoadingAlertSettings(true);
        const settings = await mailService.getAlertSettings();
        if (!active) return;
        setAlertAutomationEnabled(settings.enabled);
        setAlertRecipients(settings.recipients.join(', '));
        setIncludeWhatsappAlerts(settings.includeWhatsapp);
        setAlertLookaheadDays(settings.lookaheadDays);
        setIncludeComplianceSummary(settings.includeComplianceSummary);
        setIncludeOperationsSummary(settings.includeOperationsSummary);
        setIncludeOccurrencesSummary(settings.includeOccurrencesSummary);
        setAlertDeliveryHour(settings.deliveryHour);
        setAlertWeekdaysOnly(settings.weekdaysOnly);
        setAlertCadenceDays(settings.cadenceDays);
        setSkipWhenNoPending(settings.skipWhenNoPending);
        setMinimumPendingItems(settings.minimumPendingItems);
        setAlertSubjectPrefix(settings.subjectPrefix ?? '');
        setAlertSnoozeUntil(toDatetimeLocalValue(settings.snoozeUntil ?? null));
        setLastScheduledDispatchAt(settings.lastScheduledDispatchAt ?? null);
        setNextScheduledDispatchAt(settings.nextScheduledDispatchAt ?? null);
        setAlertFallbackRecipients(settings.fallbackRecipients);
        setMailProviderConfigured(settings.providerConfigured);
      } catch (error) {
        logger.error('Erro ao carregar configurações de alertas:', error);
        toast.error('Não foi possível carregar as configurações de alertas.');
      } finally {
        if (active) setLoadingAlertSettings(false);
      }
    };

    void loadAlertSettings();
    return () => {
      active = false;
    };
  }, [hasPermission]);

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault();

    if (!currentPassword || !newPassword) {
      toast.error('Preencha a senha atual e a nova senha.');
      return;
    }

    if (newPassword.length < 6) {
      toast.error('A nova senha deve ter pelo menos 6 caracteres.');
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.error('A confirmação da senha não confere.');
      return;
    }

    try {
      setSaving(true);
      await api.post('/auth/change-password', {
        currentPassword,
        newPassword,
      });
      toast.success('Senha alterada com sucesso.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (error) {
      logger.error('Erro ao trocar senha:', error);
      toast.error('Não foi possível alterar a senha.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogoChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Selecione um arquivo de imagem válido.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('A imagem deve ter no máximo 2MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result?.toString() || '';
      setLogoPreview(result || null);
      setLogoDraft(result || null);
      setLogoRemoved(false);
    };
    reader.onerror = () => {
      toast.error('Não foi possível ler a imagem.');
    };
    reader.readAsDataURL(file);
  };

  const shouldRetryLogoUpdate = (error: unknown) => {
    if (!axios.isAxiosError(error)) return false;
    const status = error.response?.status;
    return error.code === 'ECONNABORTED' || !status || (status >= 500 && status <= 599);
  };

  const updateLogoWithRetry = async (companyId: string, logoUrl: string | null) => {
    const maxAttempts = 3;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await companiesService.update(companyId, {
          logo_url: logoUrl,
        });
      } catch (error) {
        lastError = error;
        if (!shouldRetryLogoUpdate(error) || attempt === maxAttempts) {
          throw error;
        }
        const backoffMs = 400 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 150);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
    throw lastError;
  };

  const handleSaveLogo = async () => {
    if (!user?.company_id) {
      toast.error('Empresa não encontrada.');
      return;
    }
    const nextLogo = logoRemoved ? null : (logoDraft ?? logoPreview ?? null);
    try {
      setSavingLogo(true);
      const updated = await updateLogoWithRetry(user.company_id, nextLogo);
      setCompany(updated);
      setLogoPreview(updated.logo_url || null);
      setLogoDraft(null);
      setLogoRemoved(false);
      toast.success('Logo atualizada com sucesso.');
    } catch (error) {
      logger.error('Erro ao salvar logo:', error);
      toast.error('Não foi possível salvar a logo.');
    } finally {
      setSavingLogo(false);
    }
  };

  const handleRemoveLogo = () => {
    setLogoPreview(null);
    setLogoDraft(null);
    setLogoRemoved(true);
  };

  const handleApprovalRuleChange = (key: keyof PtApprovalRules, value: boolean | number) => {
    setApprovalRules((current) => {
      if (!current) return current;
      return { ...current, [key]: value };
    });
  };

  const handleSaveApprovalRules = async () => {
    if (!approvalRules) return;
    try {
      setSavingApprovalRules(true);
      const updated = await ptsService.updateApprovalRules(approvalRules);
      setApprovalRules(updated);
      toast.success('Regras de aprovação de PT atualizadas.');
    } catch (error) {
      logger.error('Erro ao salvar regras de aprovação de PT:', error);
      const message =
        (error as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        'Não foi possível salvar as regras de aprovação de PT.';
      toast.error(message);
    } finally {
      setSavingApprovalRules(false);
    }
  };

  const handleResetAlertSettings = () => {
    setAlertRecipients(DEFAULT_ALERT_SETTINGS.recipients);
    setAlertAutomationEnabled(DEFAULT_ALERT_SETTINGS.enabled);
    setIncludeWhatsappAlerts(DEFAULT_ALERT_SETTINGS.includeWhatsapp);
    setAlertLookaheadDays(DEFAULT_ALERT_SETTINGS.lookaheadDays);
    setIncludeComplianceSummary(DEFAULT_ALERT_SETTINGS.includeComplianceSummary);
    setIncludeOperationsSummary(DEFAULT_ALERT_SETTINGS.includeOperationsSummary);
    setIncludeOccurrencesSummary(DEFAULT_ALERT_SETTINGS.includeOccurrencesSummary);
    setAlertDeliveryHour(DEFAULT_ALERT_SETTINGS.deliveryHour);
    setAlertWeekdaysOnly(DEFAULT_ALERT_SETTINGS.weekdaysOnly);
    setAlertCadenceDays(DEFAULT_ALERT_SETTINGS.cadenceDays);
    setSkipWhenNoPending(DEFAULT_ALERT_SETTINGS.skipWhenNoPending);
    setMinimumPendingItems(DEFAULT_ALERT_SETTINGS.minimumPendingItems);
    setAlertSubjectPrefix(DEFAULT_ALERT_SETTINGS.subjectPrefix);
    setAlertSnoozeUntil(DEFAULT_ALERT_SETTINGS.snoozeUntil);
    toast.success('Campos restaurados para o padrão. Clique em salvar para aplicar.');
  };

  const handleSaveAlertSettings = async () => {
    if (!hasPermission(Permission.CAN_MANAGE_MAIL)) {
      toast.error('Seu perfil não possui permissão para editar alertas.');
      return;
    }

    try {
      setSavingAlertSettings(true);
      const recipients = alertRecipients
        .split(/[;,]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      const updated = await mailService.updateAlertSettings({
        enabled: alertAutomationEnabled,
        recipients,
        includeWhatsapp: includeWhatsappAlerts,
        lookaheadDays: alertLookaheadDays,
        includeComplianceSummary,
        includeOperationsSummary,
        includeOccurrencesSummary,
        deliveryHour: alertDeliveryHour,
        weekdaysOnly: alertWeekdaysOnly,
        cadenceDays: alertCadenceDays,
        skipWhenNoPending,
        minimumPendingItems,
        subjectPrefix: alertSubjectPrefix.trim() || null,
        snoozeUntil: alertSnoozeUntil ? toIsoStringValue(alertSnoozeUntil) : null,
      });
      setAlertRecipients(updated.recipients.join(', '));
      setAlertLookaheadDays(updated.lookaheadDays);
      setIncludeComplianceSummary(updated.includeComplianceSummary);
      setIncludeOperationsSummary(updated.includeOperationsSummary);
      setIncludeOccurrencesSummary(updated.includeOccurrencesSummary);
      setAlertDeliveryHour(updated.deliveryHour);
      setAlertWeekdaysOnly(updated.weekdaysOnly);
      setAlertCadenceDays(updated.cadenceDays);
      setSkipWhenNoPending(updated.skipWhenNoPending);
      setMinimumPendingItems(updated.minimumPendingItems);
      setAlertSubjectPrefix(updated.subjectPrefix ?? '');
      setAlertSnoozeUntil(toDatetimeLocalValue(updated.snoozeUntil ?? null));
      setLastScheduledDispatchAt(updated.lastScheduledDispatchAt ?? null);
      setNextScheduledDispatchAt(updated.nextScheduledDispatchAt ?? null);
      setAlertFallbackRecipients(updated.fallbackRecipients);
      setMailProviderConfigured(updated.providerConfigured);
      toast.success('Configurações de alertas atualizadas.');
    } catch (error) {
      logger.error('Erro ao salvar configurações de alertas:', error);
      const message = await extractMailDispatchErrorMessage(error);
      toast.error(message);
    } finally {
      setSavingAlertSettings(false);
    }
  };

  const handleDispatchCorporateAlerts = async () => {
    if (!hasPermission(Permission.CAN_MANAGE_MAIL)) {
      toast.error('Seu perfil não possui permissão para disparar alertas.');
      return;
    }
    if (!mailProviderConfigured) {
      toast.error(
        'Envio de e-mail ainda não configurado no servidor. Configure o provedor para disparar alertas reais.',
      );
      return;
    }

    try {
      setDispatchingAlerts(true);
      const response = await mailService.dispatchAlerts({
        to: alertRecipients.trim() || undefined,
        includeWhatsapp: includeWhatsappAlerts,
      });
      setLastAlertDispatch({
        recipients: response.recipients,
        previewUrl: response.previewUrl,
        usingTestAccount: response.usingTestAccount,
        whatsappSent: response.whatsappSent,
      });
      toast.success(`Resumo disparado para ${response.recipients.length} destinatário(s).`);
    } catch (error) {
      logger.error('Erro ao disparar alertas corporativos:', error);
      const message = await extractMailDispatchErrorMessage(error);
      toast.error(message);
    } finally {
      setDispatchingAlerts(false);
    }
  };

  const handlePreviewCorporateAlerts = async () => {
    if (!hasPermission(Permission.CAN_MANAGE_MAIL)) {
      toast.error('Seu perfil não possui permissão para visualizar alertas.');
      return;
    }

    try {
      setLoadingAlertPreview(true);
      const preview = await mailService.getAlertPreview();
      setAlertPreview(preview);
      toast.success('Prévia de alertas atualizada.');
    } catch (error) {
      logger.error('Erro ao gerar prévia de alertas:', error);
      const message = await extractMailDispatchErrorMessage(error);
      toast.error(message);
    } finally {
      setLoadingAlertPreview(false);
    }
  };

  const refreshPrivacyRequests = async () => {
    const requests = await privacyRequestsService.listMine();
    setPrivacyRequests(requests);
  };

  const handleCreatePrivacyRequest = async () => {
    try {
      setCreatingPrivacyRequest(true);
      const created = await privacyRequestsService.create({
        type: privacyRequestType,
        description: privacyRequestDescription,
      });
      setPrivacyRequests((current) => [created, ...current]);
      setPrivacyRequestDescription('');
      toast.success('Requisição de privacidade registrada.');
    } catch (error) {
      logger.error('Erro ao criar requisição LGPD:', error);
      toast.error('Não foi possível registrar a requisição.');
    } finally {
      setCreatingPrivacyRequest(false);
    }
  };

  const handleExportMyData = async () => {
    const confirmation = exportStepUpValue.trim();
    if (!confirmation) {
      toast.error(
        exportStepUpMethod === 'code'
          ? 'Informe o código MFA ou de recuperação.'
          : 'Informe sua senha.',
      );
      return;
    }

    try {
      setExportingMyData(true);
      const stepUp = await authService.verifyStepUp(
        exportStepUpMethod === 'code'
          ? { reason: 'user_data_export', code: confirmation }
          : { reason: 'user_data_export', password: confirmation },
      );
      const exported = await usersService.exportMyData(stepUp.stepUpToken);
      const blob = new Blob([JSON.stringify(exported, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `meus-dados-lgpd-${getBrazilDateKey()}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setExportStepUpValue('');
      setExportConfirmOpen(false);
      toast.success('Exportação LGPD gerada neste dispositivo.');
    } catch (error) {
      logger.error('Erro ao exportar dados LGPD:', error);
      toast.error(
        'Não foi possível exportar seus dados. Confira a senha ou o código e tente novamente.',
      );
    } finally {
      setExportingMyData(false);
    }
  };

  return (
    <div className="ds-system-scope space-y-8">
      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--ds-color-action-primary)] text-white">
          <Settings className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-[var(--ds-color-text-primary)]">Configurações</h1>
          <p className="text-sm text-[var(--ds-color-text-secondary)]">
            Gerencie sua conta e os recursos do sistema.
          </p>
        </div>
      </div>

      {hasPermission(Permission.CAN_USE_AI) ? <SophieStatusCard /> : null}

      {hasPermission(Permission.CAN_USE_AI) && (
        <div className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
            Privacidade — Processamento por IA
          </h2>
          <p className="mt-1 text-sm text-[var(--ds-color-text-secondary)]">
            A SOPHIE usa dados minimizados do contexto operacional para gerar respostas. Evite
            inserir CPF, dados de saúde individual ou documentos pessoais nos prompts.
          </p>
          <label className="mt-4 flex items-center justify-between gap-4 cursor-pointer">
            <span className="text-sm font-medium text-[var(--ds-color-text-secondary)]">
              Permitir processamento por IA (LGPD)
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={aiConsent ? 'true' : 'false'}
              disabled={savingAiConsent}
              onClick={async () => {
                const next = !aiConsent;
                setSavingAiConsent(true);
                try {
                  if (next) {
                    await consentsService.accept('ai_processing');
                  } else {
                    await consentsService.revoke('ai_processing');
                  }
                  setAiConsent(next);
                  toast.success(
                    next ? 'IA habilitada.' : 'IA desabilitada. Consentimento revogado.',
                  );
                } catch {
                  toast.error('Não foi possível salvar. Tente novamente.');
                } finally {
                  setSavingAiConsent(false);
                }
              }}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent motion-safe:transition-colors motion-safe:duration-200 ease-in-out focus:outline-none ${
                aiConsent
                  ? 'bg-[var(--ds-color-action-primary)]'
                  : 'bg-[var(--ds-color-surface-muted)]'
              } ${savingAiConsent ? 'opacity-50 cursor-wait' : 'cursor-pointer'}`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-[var(--ds-color-surface-base)] shadow ring-0 motion-safe:transition motion-safe:duration-200 ease-in-out ${
                  aiConsent ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </label>
        </div>
      )}

      <div className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
              Privacidade e direitos do titular
            </h2>
            <p className="mt-1 text-sm text-[var(--ds-color-text-secondary)]">
              Abra protocolos LGPD, acompanhe o SLA interno e exporte seus dados pessoais em JSON.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setExportConfirmOpen((open) => !open)}
            disabled={exportingMyData}
            aria-expanded={exportConfirmOpen}
            className="inline-flex items-center justify-center gap-2 rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] px-4 py-2 text-sm font-semibold text-[var(--ds-color-text-primary)] motion-safe:transition hover:border-[var(--ds-color-action-primary)] hover:text-[var(--ds-color-action-primary)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Exportar meus dados
          </button>
        </div>

        {exportConfirmOpen && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void handleExportMyData();
            }}
            className="mt-4 rounded-lg border border-[var(--ds-color-border-default)] px-4 py-4"
          >
            <fieldset>
              <legend className="text-sm font-medium text-[var(--ds-color-text-secondary)]">
                Confirme sua identidade
              </legend>
              <div className="mt-2 flex flex-wrap gap-4 text-sm text-[var(--ds-color-text-primary)]">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="radio"
                    name="export-step-up-method"
                    checked={exportStepUpMethod === 'password'}
                    onChange={() => {
                      setExportStepUpMethod('password');
                      setExportStepUpValue('');
                    }}
                  />
                  Senha
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="radio"
                    name="export-step-up-method"
                    checked={exportStepUpMethod === 'code'}
                    onChange={() => {
                      setExportStepUpMethod('code');
                      setExportStepUpValue('');
                    }}
                  />
                  Código MFA ou de recuperação
                </label>
              </div>
            </fieldset>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <input
                id="export-step-up"
                aria-label={
                  exportStepUpMethod === 'code' ? 'Código MFA ou de recuperação' : 'Senha'
                }
                type={exportStepUpMethod === 'code' ? 'text' : 'password'}
                autoComplete="off"
                value={exportStepUpValue}
                onChange={(event) => setExportStepUpValue(event.target.value)}
                className="w-full rounded-md border px-3 py-2 text-sm"
                placeholder={
                  exportStepUpMethod === 'code' ? 'Código MFA ou de recuperação' : 'Sua senha'
                }
              />
              <button
                type="submit"
                disabled={exportingMyData || !exportStepUpValue.trim()}
                className="inline-flex items-center justify-center gap-2 rounded-[var(--ds-radius-md)] bg-[var(--ds-color-action-primary)] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                {exportingMyData ? 'Exportando...' : 'Baixar exportação'}
              </button>
            </div>
          </form>
        )}

        <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div className="rounded-lg border border-[var(--ds-color-border-default)] px-4 py-4">
            <label className="text-sm font-medium text-[var(--ds-color-text-secondary)]">
              Tipo de solicitação
            </label>
            <select
              value={privacyRequestType}
              onChange={(event) => setPrivacyRequestType(event.target.value as PrivacyRequestType)}
              className="mt-1 w-full rounded-md border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
            >
              {privacyRequestTypeOptions.map((type) => (
                <option key={type} value={type}>
                  {privacyRequestTypeLabels[type]}
                </option>
              ))}
            </select>

            <label className="mt-4 block text-sm font-medium text-[var(--ds-color-text-secondary)]">
              Detalhes opcionais
            </label>
            <textarea
              value={privacyRequestDescription}
              onChange={(event) => setPrivacyRequestDescription(event.target.value.slice(0, 2000))}
              rows={4}
              className="mt-1 w-full resize-none rounded-md border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
              placeholder="Explique quais dados, documentos ou tratamentos deseja consultar, corrigir, bloquear ou revisar."
            />
            <p className="mt-1 text-xs text-[var(--ds-color-text-secondary)]">
              Não envie senha, dados médicos detalhados ou documentos pessoais neste campo.
            </p>
            <button
              type="button"
              onClick={handleCreatePrivacyRequest}
              disabled={creatingPrivacyRequest}
              className="mt-4 w-full rounded-[var(--ds-radius-md)] bg-[var(--ds-color-action-primary)] px-4 py-2 text-sm font-semibold text-white motion-safe:transition hover:bg-[var(--ds-color-action-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creatingPrivacyRequest ? 'Registrando...' : 'Registrar solicitação'}
            </button>
          </div>

          <div className="rounded-lg border border-[var(--ds-color-border-default)] px-4 py-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-[var(--ds-color-text-primary)]">
                Meus protocolos
              </p>
              <button
                type="button"
                onClick={() => void refreshPrivacyRequests()}
                disabled={loadingPrivacyRequests}
                className="text-xs font-semibold text-[var(--ds-color-action-primary)] hover:underline disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loadingPrivacyRequests ? 'Atualizando...' : 'Atualizar'}
              </button>
            </div>

            <div className="mt-3 space-y-3">
              {loadingPrivacyRequests ? (
                <p className="text-sm text-[var(--ds-color-text-secondary)]">
                  Carregando protocolos...
                </p>
              ) : privacyRequests.length === 0 ? (
                <p className="rounded-md border border-dashed border-[var(--ds-color-border-subtle)] px-3 py-3 text-sm text-[var(--ds-color-text-secondary)]">
                  Nenhuma solicitação registrada para este usuário.
                </p>
              ) : (
                privacyRequests.slice(0, 5).map((request) => {
                  const isClosed =
                    request.status === 'fulfilled' ||
                    request.status === 'rejected' ||
                    request.status === 'cancelled';
                  const statusTone = isClosed
                    ? 'border-[var(--ds-color-success-border)] bg-[var(--ds-color-success-subtle)] text-[var(--ds-color-success)]'
                    : 'border-[var(--ds-color-warning-border)] bg-[var(--ds-color-warning-subtle)] text-[var(--ds-color-warning)]';

                  return (
                    <div
                      key={request.id}
                      className="rounded-lg border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-muted)]/20 px-3 py-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-[var(--ds-color-text-primary)]">
                          {privacyRequestTypeLabels[request.type]}
                        </p>
                        <span
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] ${statusTone}`}
                        >
                          {privacyRequestStatusLabels[request.status]}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-[var(--ds-color-text-secondary)]">
                        Aberta em{' '}
                        {safeToLocaleString(
                          request.created_at,
                          'pt-BR',
                          undefined,
                          'data indisponível',
                        )}{' '}
                        · prazo interno:{' '}
                        {safeToLocaleString(
                          request.due_at,
                          'pt-BR',
                          undefined,
                          'prazo indisponível',
                        )}
                      </p>
                      {request.response_summary ? (
                        <p className="mt-2 text-sm text-[var(--ds-color-text-secondary)]">
                          {request.response_summary}
                        </p>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
              Centro de governança operacional
            </h2>
            <p className="mt-1 text-sm text-[var(--ds-color-text-secondary)]">
              Controle central de acessos, SLAs, conformidade documental e fluxos críticos.
            </p>
          </div>
          <span className="inline-flex items-center rounded-full border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-muted)] px-3 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--ds-color-text-secondary)]">
            Base enterprise
          </span>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {governanceAreas.map((area) => {
            const Icon = area.icon;
            const isClickable = Boolean(area.href && area.status === 'Ativo');
            const statusTone =
              area.status === 'Ativo'
                ? 'border-[var(--ds-color-success-border)] bg-[var(--ds-color-success-subtle)] text-[var(--ds-color-success)]'
                : area.status === 'Sem acesso'
                  ? 'border-[var(--ds-color-warning-border)] bg-[var(--ds-color-warning-subtle)] text-[var(--ds-color-warning)]'
                  : 'border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-muted)] text-[var(--ds-color-text-secondary)]';

            if (!isClickable) {
              return (
                <div
                  key={area.id}
                  className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-muted)]/24 px-4 py-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--ds-color-surface-base)] text-[var(--ds-color-text-primary)]">
                      <Icon className="h-4 w-4" />
                    </div>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] ${statusTone}`}
                    >
                      {area.status}
                    </span>
                  </div>
                  <p className="mt-3 text-sm font-semibold text-[var(--ds-color-text-primary)]">
                    {area.label}
                  </p>
                  <p className="mt-1 text-sm text-[var(--ds-color-text-secondary)]">
                    {area.description}
                  </p>
                </div>
              );
            }

            return (
              <Link
                key={area.id}
                href={area.href!}
                className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] px-4 py-3 motion-safe:transition-colors hover:border-[var(--ds-color-action-primary)]/35 hover:bg-[var(--ds-color-primary-subtle)]/35"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--ds-color-surface-muted)] text-[var(--ds-color-text-primary)]">
                    <Icon className="h-4 w-4" />
                  </div>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] ${statusTone}`}
                  >
                    {area.status}
                  </span>
                </div>
                <p className="mt-3 text-sm font-semibold text-[var(--ds-color-text-primary)]">
                  {area.label}
                </p>
                <p className="mt-1 text-sm text-[var(--ds-color-text-secondary)]">
                  {area.description}
                </p>
              </Link>
            );
          })}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
            Trocar senha
          </h2>
          <p className="text-sm text-[var(--ds-color-text-secondary)]">
            Mantenha seu acesso seguro atualizando sua senha.
          </p>

          <form onSubmit={handleChangePassword} className="mt-6 space-y-4">
            <div>
              <label className="text-sm font-medium text-[var(--ds-color-text-secondary)]">
                Senha atual
              </label>
              <input
                type="password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                placeholder="Digite sua senha atual"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-[var(--ds-color-text-secondary)]">
                Nova senha
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                placeholder="Digite a nova senha"
              />
            </div>
            <div>
              <label className="text-sm font-medium text-[var(--ds-color-text-secondary)]">
                Confirmar nova senha
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                placeholder="Confirme a nova senha"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-[var(--ds-radius-md)] bg-[var(--ds-color-action-primary)] px-4 py-2 text-sm font-semibold text-white motion-safe:transition hover:bg-[var(--ds-color-action-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Salvando...' : 'Atualizar senha'}
            </button>
          </form>
        </div>

        <div className="space-y-6">
          <div className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
              Dados da conta
            </h2>
            <div className="mt-4 space-y-2 text-sm text-[var(--ds-color-text-secondary)]">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--ds-color-text-secondary)]">Usuário</span>
                <span>{user?.nome}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--ds-color-text-secondary)]">CPF</span>
                <span>{maskCpf(user?.cpf)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-medium text-[var(--ds-color-text-secondary)]">Perfil</span>
                <span>{user?.profile?.nome}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
              Logo da empresa
            </h2>
            <p className="text-sm text-[var(--ds-color-text-secondary)]">
              Atualize a marca exibida nos relatórios e PDFs.
            </p>
            <div className="mt-4 space-y-4">
              <div className="flex items-center gap-4">
                <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-lg border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-muted)]">
                  {logoPreview && isSafeImagePreviewUrl(logoPreview) ? (
                    <Image
                      src={logoPreview}
                      alt="Logo da empresa"
                      width={80}
                      height={80}
                      className="h-full w-full object-contain"
                      unoptimized
                    />
                  ) : logoPreview ? (
                    <a
                      href={logoPreview}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2 text-center text-[11px] font-medium text-[var(--ds-color-action-primary)] hover:underline"
                    >
                      Abrir logo externa
                    </a>
                  ) : (
                    <span className="text-xs text-[var(--ds-color-text-secondary)]">Sem logo</span>
                  )}
                </div>
                <div className="flex-1 space-y-2">
                  <p className="text-sm font-medium text-[var(--ds-color-text-secondary)]">
                    {company?.razao_social || 'Empresa'}
                  </p>
                  <input
                    aria-label="Upload de logo"
                    type="file"
                    accept="image/*"
                    onChange={handleLogoChange}
                    className="block w-full text-sm text-[var(--ds-color-text-secondary)] file:mr-4 file:rounded-lg file:border-0 file:bg-[var(--ds-color-surface-muted)] file:px-4 file:py-2 file:text-sm file:font-semibold file:text-[var(--ds-color-text-secondary)] hover:file:bg-[var(--ds-color-primary-subtle)]"
                    disabled={loadingLogo}
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleSaveLogo}
                  disabled={savingLogo || loadingLogo}
                  className="rounded-[var(--ds-radius-md)] bg-[var(--ds-color-action-primary)] px-4 py-2 text-sm font-semibold text-white motion-safe:transition hover:bg-[var(--ds-color-action-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingLogo ? 'Salvando...' : 'Salvar logo'}
                </button>
                <button
                  type="button"
                  onClick={handleRemoveLogo}
                  disabled={savingLogo || loadingLogo}
                  className="rounded-lg border border-[var(--ds-color-border-default)] px-4 py-2 text-sm font-semibold text-[var(--ds-color-text-secondary)] motion-safe:transition hover:border-[var(--ds-color-border-strong)] hover:text-[var(--ds-color-text-primary)] disabled:cursor-not-allowed"
                >
                  Remover
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
              Gestão do sistema
            </h2>
            <p className="text-sm text-[var(--ds-color-text-secondary)]">
              Acesso rápido aos cadastros e módulos administrativos.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {visibleManagementLinks.map((link) => {
                const Icon = link.icon;
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className="flex items-center gap-3 rounded-lg border border-[var(--ds-color-border-default)] px-4 py-3 text-sm font-medium text-[var(--ds-color-text-secondary)] motion-safe:transition hover:border-[var(--ds-color-action-primary)] hover:text-[var(--ds-color-action-primary)]"
                  >
                    <Icon className="h-5 w-5" />
                    {link.label}
                  </Link>
                );
              })}
              {visibleManagementLinks.length === 0 && (
                <div className="rounded-lg border border-dashed border-[var(--ds-color-border-subtle)] px-4 py-3 text-sm text-[var(--ds-color-text-secondary)]">
                  Solicite ao administrador para liberar acessos avançados.
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
              Saúde ocupacional
            </h2>
            <p className="text-sm text-[var(--ds-color-text-secondary)]">
              Controle direto de treinamentos, exames médicos e fichas de EPI.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {occupationalLinks.map((link) => {
                const Icon = link.icon;
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className="flex items-center gap-3 rounded-lg border border-[var(--ds-color-border-default)] px-4 py-3 text-sm font-medium text-[var(--ds-color-text-secondary)] motion-safe:transition hover:border-[var(--ds-color-action-primary)] hover:text-[var(--ds-color-action-primary)]"
                  >
                    <Icon className="h-5 w-5" />
                    {link.label}
                  </Link>
                );
              })}
              {occupationalLinks.length === 0 && (
                <div className="rounded-lg border border-dashed border-[var(--ds-color-border-subtle)] px-4 py-3 text-sm text-[var(--ds-color-text-secondary)]">
                  Nenhum módulo de saúde ocupacional está liberado para este perfil.
                </div>
              )}
            </div>
          </div>

          <UserModuleAccessManager
            enabled={isAdmin && hasPermission(Permission.CAN_MANAGE_USERS)}
          />

          <div
            id="notificacoes-corporativas"
            className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm"
          >
            <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
              Notificações corporativas
            </h2>
            <p className="text-sm text-[var(--ds-color-text-secondary)]">
              Configure destinatários padrão e automação sem depender de novo deploy.
            </p>

            {hasPermission(Permission.CAN_MANAGE_MAIL) ? (
              <div className="mt-4 space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-muted)]/24 px-3 py-2 text-sm">
                    <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--ds-color-text-secondary)]">
                      Entrega de e-mail
                    </p>
                    <p className="mt-1 font-semibold text-[var(--ds-color-text-primary)]">
                      {mailProviderConfigured ? 'Ativa (envio real)' : 'Não configurada'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-muted)]/24 px-3 py-2 text-sm">
                    <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--ds-color-text-secondary)]">
                      Automação
                    </p>
                    <p className="mt-1 font-semibold text-[var(--ds-color-text-primary)]">
                      {alertAutomationEnabled ? 'Ativada' : 'Desativada'}
                    </p>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[var(--ds-color-text-secondary)]">
                    Destinatários
                  </label>
                  <input
                    type="text"
                    value={alertRecipients}
                    onChange={(event) => setAlertRecipients(event.target.value)}
                    placeholder="email1@empresa.com, email2@empresa.com"
                    className="w-full rounded-md border border-[var(--ds-color-border-default)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
                  />
                  <p className="mt-1 text-xs text-[var(--ds-color-text-secondary)]">
                    Se vazio, o sistema usa o fallback do servidor:{' '}
                    {alertFallbackRecipients.length
                      ? alertFallbackRecipients.join(', ')
                      : 'nenhum fallback cadastrado'}
                    .
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[var(--ds-color-text-secondary)]">
                    Janela de antecedência (dias)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    step={1}
                    value={alertLookaheadDays}
                    onChange={(event) =>
                      setAlertLookaheadDays(
                        Math.min(120, Math.max(1, Number(event.target.value) || 30)),
                      )
                    }
                    className="w-full rounded-md border border-[var(--ds-color-border-default)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
                  />
                  <p className="mt-1 text-xs text-[var(--ds-color-text-secondary)]">
                    Define quantos dias à frente entram no resumo de vencimentos.
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[var(--ds-color-text-secondary)]">
                    Prefixo do assunto (opcional)
                  </label>
                  <input
                    type="text"
                    value={alertSubjectPrefix}
                    onChange={(event) => setAlertSubjectPrefix(event.target.value)}
                    placeholder="[SGS] [Cliente]"
                    maxLength={60}
                    className="w-full rounded-md border border-[var(--ds-color-border-default)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
                  />
                  <p className="mt-1 text-xs text-[var(--ds-color-text-secondary)]">
                    Exemplo: [SGS] Alertas de conformidade - Sua Empresa.
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[var(--ds-color-text-secondary)]">
                    Pausar automação até
                  </label>
                  <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                    <input
                      type="datetime-local"
                      value={alertSnoozeUntil}
                      onChange={(event) => setAlertSnoozeUntil(event.target.value)}
                      className="w-full rounded-md border border-[var(--ds-color-border-default)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => setAlertSnoozeUntil('')}
                      className="rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] px-3 py-2 text-sm font-semibold text-[var(--ds-color-text-secondary)] motion-safe:transition hover:border-[var(--ds-color-border-strong)] hover:text-[var(--ds-color-text-primary)]"
                    >
                      Limpar
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-[var(--ds-color-text-secondary)]">
                    Enquanto ativo, o agendamento automático fica pausado. O disparo manual continua
                    disponível.
                  </p>
                </div>

                <div className="rounded-lg border border-[var(--ds-color-border-default)] px-3 py-3">
                  <p className="text-sm font-semibold text-[var(--ds-color-text-primary)]">
                    Agenda do disparo automático
                  </p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-[var(--ds-color-text-secondary)]">
                        Hora do envio (0-23)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        step={1}
                        value={alertDeliveryHour}
                        onChange={(event) =>
                          setAlertDeliveryHour(
                            Math.min(23, Math.max(0, Number(event.target.value) || 8)),
                          )
                        }
                        className="w-full rounded-md border border-[var(--ds-color-border-default)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
                        disabled={loadingAlertSettings}
                      />
                    </div>
                    <label className="flex items-center justify-between gap-4 rounded-md border border-[var(--ds-color-border-default)] px-3 py-2 text-sm">
                      <span>Somente dias úteis</span>
                      <input
                        type="checkbox"
                        checked={alertWeekdaysOnly}
                        onChange={(event) => setAlertWeekdaysOnly(event.target.checked)}
                        disabled={loadingAlertSettings}
                      />
                    </label>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-[var(--ds-color-text-secondary)]">
                        Cadência (dias)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        step={1}
                        value={alertCadenceDays}
                        onChange={(event) =>
                          setAlertCadenceDays(
                            Math.min(30, Math.max(1, Number(event.target.value) || 1)),
                          )
                        }
                        className="w-full rounded-md border border-[var(--ds-color-border-default)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
                        disabled={loadingAlertSettings}
                      />
                    </div>
                  </div>
                  <label className="mt-3 flex items-center justify-between gap-4 rounded-md border border-[var(--ds-color-border-default)] px-3 py-2 text-sm">
                    <span>Pular envio automático sem pendências</span>
                    <input
                      type="checkbox"
                      checked={skipWhenNoPending}
                      onChange={(event) => setSkipWhenNoPending(event.target.checked)}
                      disabled={loadingAlertSettings}
                    />
                  </label>
                  <div className="mt-3">
                    <label className="mb-1.5 block text-sm font-medium text-[var(--ds-color-text-secondary)]">
                      Mínimo de pendências para envio automático
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={999}
                      step={1}
                      value={minimumPendingItems}
                      onChange={(event) =>
                        setMinimumPendingItems(
                          Math.min(999, Math.max(0, Number(event.target.value) || 0)),
                        )
                      }
                      className="w-full rounded-md border border-[var(--ds-color-border-default)] px-3 py-2 text-sm text-[var(--ds-color-text-primary)]"
                      disabled={loadingAlertSettings}
                    />
                    <p className="mt-1 text-xs text-[var(--ds-color-text-secondary)]">
                      Ex.: 5 = só dispara quando houver pelo menos 5 pendências.
                    </p>
                  </div>
                  <p className="mt-2 text-xs text-[var(--ds-color-text-secondary)]">
                    Último envio automático:{' '}
                    {lastScheduledDispatchAt
                      ? safeToLocaleString(
                          lastScheduledDispatchAt,
                          'pt-BR',
                          undefined,
                          'ainda não realizado',
                        )
                      : 'ainda não realizado'}
                  </p>
                  <p className="mt-1 text-xs text-[var(--ds-color-text-secondary)]">
                    Próximo envio previsto:{' '}
                    {nextScheduledDispatchAt
                      ? safeToLocaleString(
                          nextScheduledDispatchAt,
                          'pt-BR',
                          undefined,
                          'aguardando cálculo',
                        )
                      : 'aguardando cálculo'}
                  </p>
                </div>

                <div className="rounded-lg border border-[var(--ds-color-border-default)] px-3 py-3">
                  <p className="text-sm font-semibold text-[var(--ds-color-text-primary)]">
                    Seções do resumo
                  </p>
                  <p className="mt-1 text-xs text-[var(--ds-color-text-secondary)]">
                    Escolha quais blocos aparecem no e-mail automático.
                  </p>
                  <div className="mt-3 space-y-2">
                    <label className="flex items-center justify-between gap-4 text-sm">
                      <span>Conformidade (EPIs e treinamentos)</span>
                      <input
                        type="checkbox"
                        checked={includeComplianceSummary}
                        onChange={(event) => setIncludeComplianceSummary(event.target.checked)}
                        disabled={loadingAlertSettings}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4 text-sm">
                      <span>Operação (PT, APR, checklist e DDS)</span>
                      <input
                        type="checkbox"
                        checked={includeOperationsSummary}
                        onChange={(event) => setIncludeOperationsSummary(event.target.checked)}
                        disabled={loadingAlertSettings}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4 text-sm">
                      <span>Ocorrências (NCs e ações pendentes)</span>
                      <input
                        type="checkbox"
                        checked={includeOccurrencesSummary}
                        onChange={(event) => setIncludeOccurrencesSummary(event.target.checked)}
                        disabled={loadingAlertSettings}
                      />
                    </label>
                  </div>
                </div>

                <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--ds-color-border-default)] px-3 py-2 text-sm">
                  <span>Ativar disparo automático de alertas</span>
                  <input
                    type="checkbox"
                    checked={alertAutomationEnabled}
                    onChange={(event) => setAlertAutomationEnabled(event.target.checked)}
                    disabled={loadingAlertSettings}
                  />
                </label>

                <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--ds-color-border-default)] px-3 py-2 text-sm">
                  <span>Incluir envio por WhatsApp</span>
                  <input
                    type="checkbox"
                    checked={includeWhatsappAlerts}
                    onChange={(event) => setIncludeWhatsappAlerts(event.target.checked)}
                    disabled={loadingAlertSettings}
                  />
                </label>

                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleSaveAlertSettings}
                    disabled={savingAlertSettings || loadingAlertSettings}
                    className="w-full rounded-[var(--ds-radius-md)] bg-[var(--ds-color-action-primary)] px-4 py-2 text-sm font-semibold text-white motion-safe:transition hover:bg-[var(--ds-color-action-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {savingAlertSettings ? 'Salvando...' : 'Salvar configurações'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDispatchCorporateAlerts}
                    disabled={dispatchingAlerts || loadingAlertSettings}
                    className="w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] px-4 py-2 text-sm font-semibold text-[var(--ds-color-text-primary)] motion-safe:transition hover:border-[var(--ds-color-action-primary)] hover:text-[var(--ds-color-action-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {dispatchingAlerts ? 'Disparando...' : 'Disparar resumo agora'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleResetAlertSettings}
                  disabled={savingAlertSettings || loadingAlertSettings}
                  className="w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] px-4 py-2 text-sm font-semibold text-[var(--ds-color-text-secondary)] motion-safe:transition hover:border-[var(--ds-color-border-strong)] hover:text-[var(--ds-color-text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Restaurar padrão recomendado
                </button>
                <button
                  type="button"
                  onClick={handlePreviewCorporateAlerts}
                  disabled={loadingAlertPreview || loadingAlertSettings}
                  className="w-full rounded-[var(--ds-radius-md)] border border-[var(--ds-color-border-default)] px-4 py-2 text-sm font-semibold text-[var(--ds-color-text-secondary)] motion-safe:transition hover:border-[var(--ds-color-border-strong)] hover:text-[var(--ds-color-text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loadingAlertPreview ? 'Gerando prévia...' : 'Gerar prévia sem envio'}
                </button>

                {alertPreview ? (
                  <div className="rounded-lg border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-muted)]/24 px-3 py-3 text-sm text-[var(--ds-color-text-secondary)]">
                    <p className="font-semibold text-[var(--ds-color-text-primary)]">
                      Prévia atual
                    </p>
                    <p className="mt-1">
                      Pendências consideradas: {alertPreview.pendingItemsCount}
                    </p>
                    <p className="mt-1">Janela: {alertPreview.lookaheadDays} dias</p>
                    <p className="mt-1">
                      Conformidade: {alertPreview.compliancePendingCount} pendência(s)
                    </p>
                    <p className="mt-1">
                      Operação: {alertPreview.operationsPendingCount} pendência(s)
                    </p>
                    <p className="mt-1">
                      Ocorrências: {alertPreview.occurrencesPendingCount} pendência(s)
                    </p>
                    <p className="mt-1">
                      Gerado em:{' '}
                      {safeToLocaleString(alertPreview.generatedAt, 'pt-BR', undefined, '—')}
                    </p>
                    <pre className="mt-2 whitespace-pre-wrap rounded-md border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface-base)] p-3 text-xs text-[var(--ds-color-text-primary)]">
                      {alertPreview.summary}
                    </pre>
                  </div>
                ) : null}

                {lastAlertDispatch ? (
                  <div className="rounded-lg border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-muted)]/24 px-3 py-3 text-sm text-[var(--ds-color-text-secondary)]">
                    <p className="font-semibold text-[var(--ds-color-text-primary)]">
                      Último disparo concluído
                    </p>
                    <p className="mt-1">
                      Destinatários: {lastAlertDispatch.recipients.join(', ') || 'Não informado'}
                    </p>
                    <p className="mt-1">
                      WhatsApp: {lastAlertDispatch.whatsappSent ? 'enviado' : 'não enviado'}
                    </p>
                    {safeExternalArtifactUrl(lastAlertDispatch.previewUrl) ? (
                      <a
                        href={safeExternalArtifactUrl(lastAlertDispatch.previewUrl) as string}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-flex text-sm font-semibold text-[var(--ds-color-action-primary)] hover:underline"
                      >
                        Abrir preview do envio
                      </a>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="mt-4 rounded-lg border border-[var(--ds-color-warning-border)] bg-[var(--ds-color-warning-subtle)] px-3 py-3 text-sm text-[var(--ds-color-warning)]">
                Seu perfil não possui permissão para disparar notificações corporativas.
              </div>
            )}
          </div>

          {hasPermission(Permission.CAN_MANAGE_PT) && (
            <div
              id="regras-pt"
              className="rounded-xl border border-[var(--ds-color-border-default)] bg-[var(--ds-color-surface-base)] p-6 shadow-sm"
            >
              <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">
                Regras de bloqueio da PT
              </h2>
              <p className="text-sm text-[var(--ds-color-text-secondary)]">
                Configure quando o sistema deve bloquear a aprovação de permissões de trabalho.
              </p>
              <div className="mt-4 space-y-3">
                {loadingApprovalRules ? (
                  <p className="text-sm text-[var(--ds-color-text-secondary)]">
                    Carregando regras...
                  </p>
                ) : approvalRules ? (
                  <>
                    <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--ds-color-border-default)] px-3 py-2 text-sm">
                      <span>Bloquear risco crítico sem evidência de controle</span>
                      <input
                        type="checkbox"
                        checked={approvalRules.blockCriticalRiskWithoutEvidence}
                        onChange={(event) =>
                          handleApprovalRuleChange(
                            'blockCriticalRiskWithoutEvidence',
                            event.target.checked,
                          )
                        }
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--ds-color-border-default)] px-3 py-2 text-sm">
                      <span>Bloquear trabalhador com treinamento bloqueante vencido</span>
                      <input
                        type="checkbox"
                        checked={approvalRules.blockWorkerWithExpiredBlockingTraining}
                        onChange={(event) =>
                          handleApprovalRuleChange(
                            'blockWorkerWithExpiredBlockingTraining',
                            event.target.checked,
                          )
                        }
                      />
                    </label>
                    <label className="flex items-center justify-between gap-4 rounded-lg border border-[var(--ds-color-border-default)] px-3 py-2 text-sm">
                      <span>Exigir ao menos um executante na PT</span>
                      <input
                        type="checkbox"
                        checked={approvalRules.requireAtLeastOneExecutante}
                        onChange={(event) =>
                          handleApprovalRuleChange(
                            'requireAtLeastOneExecutante',
                            event.target.checked,
                          )
                        }
                      />
                    </label>
                    <div className="rounded-lg border border-[var(--ds-color-border-default)] bg-[color:var(--ds-color-surface-muted)]/20 p-3 space-y-3">
                      <div>
                        <p className="text-sm font-semibold text-[var(--ds-color-text-primary)]">
                          PET (Espaço Confinado · NR-33)
                        </p>
                        <p className="text-xs text-[var(--ds-color-text-secondary)]">
                          Leitura atmosférica, supervisores de entrada, vigias, plano de resgate,
                          ASO apto e treinamento NR-33 são obrigatórios em toda PET e não podem ser
                          desligados.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="text-xs font-medium text-[var(--ds-color-text-primary)]">
                          Jornada da PET (horas, 1–24)
                          <input
                            type="number"
                            min={1}
                            max={24}
                            step={1}
                            value={approvalRules.petJornadaHoras ?? 8}
                            onChange={(event) =>
                              handleApprovalRuleChange(
                                'petJornadaHoras',
                                Number(event.target.value),
                              )
                            }
                            className="mt-1 block w-full rounded-md border border-[var(--ds-color-border-default)] px-2.5 py-1.5 text-sm"
                          />
                        </label>
                        <label className="text-xs font-medium text-[var(--ds-color-text-primary)]">
                          Validade da medição inicial (minutos)
                          <input
                            type="number"
                            min={1}
                            max={1440}
                            step={1}
                            value={approvalRules.petValidadeMedicaoInicialMinutos ?? 30}
                            onChange={(event) =>
                              handleApprovalRuleChange(
                                'petValidadeMedicaoInicialMinutos',
                                Number(event.target.value),
                              )
                            }
                            className="mt-1 block w-full rounded-md border border-[var(--ds-color-border-default)] px-2.5 py-1.5 text-sm"
                          />
                        </label>
                        <label className="text-xs font-medium text-[var(--ds-color-text-primary)]">
                          O₂ mínimo (% vol · mín. 19,5%)
                          <input
                            type="number"
                            step={0.1}
                            value={approvalRules.petO2MinPercent ?? 19.5}
                            onChange={(event) =>
                              handleApprovalRuleChange(
                                'petO2MinPercent',
                                Number(event.target.value),
                              )
                            }
                            className="mt-1 block w-full rounded-md border border-[var(--ds-color-border-default)] px-2.5 py-1.5 text-sm"
                          />
                        </label>
                        <label className="text-xs font-medium text-[var(--ds-color-text-primary)]">
                          O₂ máximo (% vol · máx. 23,0%)
                          <input
                            type="number"
                            step={0.1}
                            value={approvalRules.petO2MaxPercent ?? 23.0}
                            onChange={(event) =>
                              handleApprovalRuleChange(
                                'petO2MaxPercent',
                                Number(event.target.value),
                              )
                            }
                            className="mt-1 block w-full rounded-md border border-[var(--ds-color-border-default)] px-2.5 py-1.5 text-sm"
                          />
                        </label>
                        <label className="text-xs font-medium text-[var(--ds-color-text-primary)]">
                          Inflamáveis (% LIE · máx. &lt; 10%)
                          <input
                            type="number"
                            step={0.5}
                            value={approvalRules.petMaxLelPercent ?? 10}
                            onChange={(event) =>
                              handleApprovalRuleChange(
                                'petMaxLelPercent',
                                Number(event.target.value),
                              )
                            }
                            className="mt-1 block w-full rounded-md border border-[var(--ds-color-border-default)] px-2.5 py-1.5 text-sm"
                          />
                        </label>
                        <label className="text-xs font-medium text-[var(--ds-color-text-primary)]">
                          CO máximo (ppm · máx. 39)
                          <input
                            type="number"
                            step={1}
                            value={approvalRules.petMaxCoPpm ?? 39}
                            onChange={(event) =>
                              handleApprovalRuleChange('petMaxCoPpm', Number(event.target.value))
                            }
                            className="mt-1 block w-full rounded-md border border-[var(--ds-color-border-default)] px-2.5 py-1.5 text-sm"
                          />
                        </label>
                        <label className="text-xs font-medium text-[var(--ds-color-text-primary)]">
                          H₂S máximo (ppm · máx. 8)
                          <input
                            type="number"
                            step={0.5}
                            value={approvalRules.petMaxH2sPpm ?? 8}
                            onChange={(event) =>
                              handleApprovalRuleChange('petMaxH2sPpm', Number(event.target.value))
                            }
                            className="mt-1 block w-full rounded-md border border-[var(--ds-color-border-default)] px-2.5 py-1.5 text-sm"
                          />
                        </label>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleSaveApprovalRules}
                      disabled={savingApprovalRules}
                      className="w-full rounded-[var(--ds-radius-md)] bg-[var(--ds-color-action-primary)] px-4 py-2 text-sm font-semibold text-white motion-safe:transition hover:bg-[var(--ds-color-action-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {savingApprovalRules ? 'Salvando regras...' : 'Salvar regras de PT'}
                    </button>
                  </>
                ) : (
                  <p className="text-sm text-[var(--ds-color-text-secondary)]">
                    Não foi possível carregar as regras da empresa atual.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
