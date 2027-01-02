import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { buildPtMutationPayload, PtForm } from './PtForm';
import { initialChecklists } from './pt-schema-and-data';

jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: (loader: () => Promise<unknown>) => {
    const React = require('react') as typeof import('react');
    const LazyComponent = React.lazy(async () => {
      const loaded = (await loader()) as { default?: unknown } | unknown;
      return {
        default:
          loaded && typeof loaded === 'object' && 'default' in loaded
            ? loaded.default
            : loaded,
      } as { default: React.ComponentType<unknown> };
    });
    return ({
      photos,
      onPhotosChanged,
      ...props
    }: {
      photos?: Array<unknown>;
      onPhotosChanged?: () => void;
      [key: string]: unknown;
    }) =>
      Array.isArray(photos) && onPhotosChanged ? (
        <div>
          <div>Fotos atuais: {photos.length}</div>
          <button type="button" onClick={onPhotosChanged}>
            Recarregar PT por evidência
          </button>
        </div>
      ) : (
        <React.Suspense fallback={null}>
          <LazyComponent {...props} />
        </React.Suspense>
      );
  },
}));

const searchParamsGet = jest.fn();
const push = jest.fn();
const refresh = jest.fn();
const mockToastError = jest.fn();
const mockLoggerError = jest.fn();

jest.mock('@/lib/logger', () => ({
  logger: {
    error: (...args: unknown[]) => mockLoggerError(...args),
    warn: jest.fn(),
  },
}));

jest.mock('sonner', () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    info: jest.fn(),
    success: jest.fn(),
  },
}));

jest.mock('next/navigation', () => ({
  useSearchParams: () => ({ get: searchParamsGet }),
  useRouter: () => ({ push, refresh }),
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      nome: 'Tecnico',
      company_id: 'company-1',
      site_id: 'site-1',
      profile: { nome: 'Técnico de Segurança' },
    },
    hasPermission: () => true,
  }),
}));

jest.mock('@/components/AuditSection', () => ({
  AuditSection: () => <div>Audit Section</div>,
}));

jest.mock('@/components/DocumentEmailModal', () => ({
  DocumentEmailModal: ({
    isOpen,
    onSend,
  }: {
    isOpen?: boolean;
    onSend?: (email: string) => Promise<unknown>;
  }) =>
    isOpen ? (
      <button
        type="button"
        onClick={() => {
          void onSend?.('seguranca@empresa.test');
        }}
      >
        Confirmar envio modal
      </button>
    ) : null,
}));

jest.mock('../../checklists/components/SignatureModal', () => ({
  SignatureModal: () => null,
}));

jest.mock('@/components/layout', () => ({
  PageHeader: ({
    title,
    description,
    actions,
  }: {
    title: string;
    description: string;
    actions?: React.ReactNode;
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{description}</p>
      {actions}
    </div>
  ),
}));

jest.mock('./BasicInfoSection', () => ({
  BasicInfoSection: ({
    filteredAprs,
    filteredSites,
    filteredUsers,
    onCompanyChange,
    onAprChange,
  }: {
    filteredAprs: Array<{ id: string }>;
    filteredSites: Array<{ id: string; nome?: string; isRemoved?: boolean }>;
    filteredUsers: Array<{ id: string }>;
    onCompanyChange: (companyId: string) => void;
    onAprChange?: (aprId: string) => void;
  }) => {
    const { useFormContext } = jest.requireActual('react-hook-form');
    const { setValue, watch } = useFormContext();
    return (
      <div>
        <div>Status atual: {watch('status')}</div>
        <div>Empresa atual: {watch('company_id') || ''}</div>
        <div>Obra atual: {watch('site_id') || ''}</div>
        <div>Responsável atual: {watch('responsavel_id') || ''}</div>
        <div>APR atual: {watch('apr_id') || ''}</div>
        <div>Altura atual: {String(Boolean(watch('trabalho_altura')))}</div>
        <div>APRs disponíveis: {filteredAprs.map((item) => item.id).join(',')}</div>
        <div>Obras disponíveis: {filteredSites.map((item) => item.id).join(',')}</div>
        <div>
          Obras rotuladas:{' '}
          {filteredSites
            .map((item) =>
              item.isRemoved
                ? `${item.nome || item.id} (removido)`
                : item.nome || item.id,
            )
            .join(',')}
        </div>
        <div>Usuários disponíveis: {filteredUsers.map((item) => item.id).join(',')}</div>
        <button
          type="button"
          onClick={() => {
            setValue('company_id', 'company-2');
            onCompanyChange('company-2');
          }}
        >
          Trocar para empresa 2
        </button>
        <button type="button" onClick={() => onAprChange?.('apr-old')}>
          Carregar APR antiga
        </button>
        <button type="button" onClick={() => onAprChange?.('apr-new')}>
          Carregar APR nova
        </button>
        <button
          type="button"
          onClick={() => setValue('site_id', 'site-b', { shouldDirty: true, shouldValidate: true })}
        >
          Selecionar obra 2
        </button>
        <button type="button" onClick={() => setValue('executantes', ['user-2'])}>
          Escolher executante
        </button>
      </div>
    );
  },
}));

jest.mock('./RiskTypesSection', () => ({
  RiskTypesSection: () => <div>Risk Types Section</div>,
}));

jest.mock('./RapidRiskAnalysisSection', () => ({
  RapidRiskAnalysisSection: () => <div>Rapid Risk Section</div>,
}));

jest.mock('./ResponsibleExecutorsSection', () => ({
  ResponsibleExecutorsSection: () => <div>Responsible Executors Section</div>,
}));

jest.mock('./ChecklistSection', () => ({
  __esModule: true,
  default: ({ title }: { title: string }) => <div>{title}</div>,
}));

jest.mock('./PtPreApprovalHistoryPanel', () => ({
  PtPreApprovalHistoryPanel: () => <div>Pre Approval History</div>,
}));

jest.mock('./PtEvidencePhotosSection', () => {
  const MockPtEvidencePhotosSection = ({
    photos,
    onPhotosChanged,
  }: {
    photos: Array<unknown>;
    onPhotosChanged: () => void;
  }) => (
    <div>
      <div>Fotos atuais: {photos.length}</div>
      <button type="button" onClick={onPhotosChanged}>
        Recarregar PT por evidência
      </button>
    </div>
  );
  return {
    __esModule: true,
    PtEvidencePhotosSection: MockPtEvidencePhotosSection,
    default: MockPtEvidencePhotosSection,
  };
});

jest.mock('./PtReadinessPanel', () => ({
  PtReadinessPanel: ({
    readyForRelease,
  }: {
    readyForRelease: boolean;
  }) => <div>{readyForRelease ? 'Readiness OK' : 'Readiness Blocked'}</div>,
}));

const createPt = jest.fn();
const updatePt = jest.fn();
const generatePtFinalPdf = jest.fn();
const downloadPtDraftPdf = jest.fn();
const findPt = jest.fn();
const getPtPdfAccess = jest.fn();
const getPreApprovalHistory = jest.fn();
const getApprovalRules = jest.fn().mockResolvedValue(null);
const findCompaniesPaginated = jest.fn();
const findCompany = jest.fn();
const findAprsPaginated = jest.fn();
const findApr = jest.fn();
const findSitesPaginated = jest.fn();
const findSite = jest.fn();
const listPeople = jest.fn();
const findUser = jest.fn();
const findSignatures = jest.fn();
const createSignature = jest.fn();
const replaceSignatures = jest.fn();

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function makePtFixture(id: string, companyId: string, siteId: string) {
  return {
    id,
    numero: id.toUpperCase(),
    titulo: `PT ${id}`,
    status: 'Pendente',
    company_id: companyId,
    site_id: siteId,
    apr_id: `${id}-apr`,
    responsavel_id: `${id}-user`,
    executantes: [],
    trabalho_altura: false,
    espaco_confinado: false,
    trabalho_quente: false,
    eletricidade: false,
    escavacao: false,
    fotos_evidencia: [] as Array<{
      ref: string;
      fase: string;
      uploaded_at: string;
    }>,
  };
}

jest.mock('@/services/ptsService', () => ({
  ptsService: {
    create: (...args: unknown[]) => createPt(...args),
    update: (...args: unknown[]) => updatePt(...args),
    generateFinalPdf: (...args: unknown[]) => generatePtFinalPdf(...args),
    downloadDraftPdf: (...args: unknown[]) => downloadPtDraftPdf(...args),
    findOne: (...args: unknown[]) => findPt(...args),
    getPdfAccess: (...args: unknown[]) => getPtPdfAccess(...args),
    getPreApprovalHistory: (...args: unknown[]) => getPreApprovalHistory(...args),
    getApprovalRules: (...args: unknown[]) => getApprovalRules(...args),
    replaceSignatures: (...args: unknown[]) => replaceSignatures(...args),
  },
}));

jest.mock('@/services/companiesService', () => ({
  companiesService: {
    findPaginated: (...args: unknown[]) => findCompaniesPaginated(...args),
    findOne: (...args: unknown[]) => findCompany(...args),
  },
}));

jest.mock('@/services/aprsService', () => ({
  aprsService: {
    findPaginated: (...args: unknown[]) => findAprsPaginated(...args),
    findOne: (...args: unknown[]) => findApr(...args),
  },
}));

jest.mock('@/services/sitesService', () => ({
  sitesService: {
    findPaginated: (...args: unknown[]) => findSitesPaginated(...args),
    findOne: (...args: unknown[]) => findSite(...args),
  },
}));

jest.mock('@/services/usersService', () => ({
  usersService: {
    listOptions: (...args: unknown[]) => listPeople(...args),
    findOne: (...args: unknown[]) => findUser(...args),
  },
}));

jest.mock('@/services/signaturesService', () => ({
  signaturesService: {
    findByDocument: (...args: unknown[]) => findSignatures(...args),
    create: (...args: unknown[]) => createSignature(...args),
  },
}));

const mockSendStoredDocument = jest.fn();
const mockSendUploadedDocument = jest.fn();

jest.mock('@/services/mailService', () => ({
  mailService: {
    sendStoredDocument: (...args: unknown[]) => mockSendStoredDocument(...args),
    sendUploadedDocument: (...args: unknown[]) => mockSendUploadedDocument(...args),
  },
}));

jest.mock('@/services/aiService', () => ({
  aiService: {
    analyzePt: jest.fn(),
  },
}));

describe('PtForm', () => {
  beforeEach(() => {
    localStorage.clear();
    mockToastError.mockClear();
    mockLoggerError.mockClear();
    getPtPdfAccess.mockReset();
    downloadPtDraftPdf.mockReset();
    mockSendStoredDocument.mockReset();
    mockSendUploadedDocument.mockReset();
    searchParamsGet.mockImplementation(() => null);

    createPt.mockResolvedValue({ id: 'pt-1' });
    updatePt.mockResolvedValue({ id: 'pt-1' });
    generatePtFinalPdf.mockResolvedValue({
      entityId: 'pt-1',
      hasFinalPdf: true,
      availability: 'ready',
      message: 'PDF final disponível.',
      fileKey: 'documents/company-1/pts/sites/site-1/pt-1/pt-final.pdf',
      folderPath: 'documents/company-1/pts/sites/site-1/pt-1',
      originalName: 'pt-final.pdf',
      url: 'https://storage.sgs.invalid/pt-final.pdf',
      generated: true,
    });
    downloadPtDraftPdf.mockResolvedValue({
      blob: new Blob(['%PDF-draft'], { type: 'application/pdf' }),
      filename: 'PT_PT-DRAFT.pdf',
    });
    findPt.mockResolvedValue(null);
    getPtPdfAccess.mockResolvedValue({
      entityId: 'pt-a',
      hasFinalPdf: false,
      availability: 'not_emitted',
      message: 'A PT ainda não possui PDF final emitido.',
      fileKey: null,
      url: null,
    });
    getPreApprovalHistory.mockResolvedValue([]);
    findCompaniesPaginated.mockResolvedValue({ data: [] });
    findCompany.mockResolvedValue({
      id: 'company-1',
      razao_social: 'Empresa Teste',
    });
    findAprsPaginated.mockResolvedValue({ data: [] });
    findApr.mockResolvedValue(null);
    findSitesPaginated.mockResolvedValue({
      data: [{ id: 'site-1', nome: 'Obra Norte', company_id: 'company-1' }],
    });
    findSite.mockResolvedValue({ id: 'site-1', nome: 'Obra Norte', company_id: 'company-1' });
    listPeople.mockResolvedValue([{ id: 'user-1', nome: 'Responsável', company_id: 'company-1' }]);
    findUser.mockResolvedValue({ id: 'user-1', nome: 'Responsável', company_id: 'company-1' });
    findSignatures.mockResolvedValue([]);
    createSignature.mockResolvedValue(undefined);
    replaceSignatures.mockResolvedValue({ entityId: 'pt-1', replaced: 0 });
  });

  it('mantém o papel de botão nas etapas do wizard para navegação assistiva', async () => {
    render(<PtForm />);

    const stepList = await screen.findByRole('list');
    const stepItems = within(stepList).getAllByRole('listitem');
    expect(stepItems).toHaveLength(3);
    const firstStep = stepItems[0];
    expect(firstStep).toBeDefined();
    if (!firstStep) throw new Error('A primeira etapa do wizard não foi renderizada.');
    expect(within(firstStep).getByRole('button', { name: /Etapa 1/ })).toHaveAttribute(
      'aria-current',
      'step',
    );
  });

  it('ignora um destino de foco inválido vindo da URL', async () => {
    searchParamsGet.mockImplementation((key: string) =>
      key === 'focus' ? '"]' : null,
    );

    render(<PtForm />);

    expect(await screen.findByText('Etapa 1 de 3')).toBeInTheDocument();
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 120));
    });
  });

  it('aguarda a obra antes de consultar APRs com escopo', async () => {
    searchParamsGet.mockImplementation((key: string) =>
      key === 'company_id' ? 'company-1' : null,
    );
    localStorage.setItem(
      'gst.pt.wizard.draft.company-1.user-1',
      JSON.stringify({
        step: 1,
        values: { company_id: 'company-1' },
        metadata: {},
      }),
    );

    render(<PtForm />);

    await waitFor(() => expect(findSitesPaginated).toHaveBeenCalled());
    expect(findAprsPaginated).not.toHaveBeenCalled();
  });

  it('não restaura rascunho compartilhado apenas pela empresa', async () => {
    localStorage.setItem(
      'gst.pt.wizard.draft.company-1',
      JSON.stringify({
        step: 1,
        values: {
          company_id: 'company-1',
          titulo: 'Rascunho de outro usuário',
        },
        metadata: {},
      }),
    );
    localStorage.setItem(
      'compliancex.pt.wizard.draft.company-1',
      JSON.stringify({
        step: 1,
        values: {
          company_id: 'company-1',
          titulo: 'Rascunho legado de outro usuário',
        },
        metadata: {},
      }),
    );

    render(<PtForm />);

    expect(await screen.findByText('Etapa 1 de 3')).toBeInTheDocument();
    expect(screen.queryByText('Rascunho de outro usuário')).not.toBeInTheDocument();
    expect(screen.queryByText('Rascunho legado de outro usuário')).not.toBeInTheDocument();
    expect(screen.queryByText('Rascunho restaurado')).not.toBeInTheDocument();
    expect(localStorage.getItem('gst.pt.wizard.draft.company-1')).toBeNull();
    expect(localStorage.getItem('compliancex.pt.wizard.draft.company-1')).toBeNull();
  });

  it('switches sidebar context when a restored draft opens directly in step 2', async () => {
    localStorage.setItem(
      'gst.pt.wizard.draft.company-1.user-1',
      JSON.stringify({
        step: 2,
        values: {
          company_id: 'company-1',
          site_id: 'site-1',
          responsavel_id: 'user-1',
          titulo: 'PT de manutenção',
          trabalho_altura: true,
          executantes: ['user-1'],
        },
        metadata: {},
      }),
    );

    render(<PtForm />);

    expect(await screen.findByText('Etapa 2 de 3')).toBeInTheDocument();
    expect(screen.getAllByText('Pendências').length).toBeGreaterThan(0);
    expect(screen.getByText('Respostas críticas')).toBeInTheDocument();
    expect(screen.queryByText('APR vinculada')).not.toBeInTheDocument();
    expect(screen.queryByText('Readiness OK')).not.toBeInTheDocument();
    expect(screen.queryByText('Readiness Blocked')).not.toBeInTheDocument();
  });

  it('normalizes legacy draft status before the PT generic flow is restored', async () => {
    localStorage.setItem(
      'gst.pt.wizard.draft.company-1.user-1',
      JSON.stringify({
        step: 1,
        values: {
          company_id: 'company-1',
          site_id: 'site-1',
          responsavel_id: 'user-1',
          titulo: 'PT herdada',
          numero: 'PT-900',
          status: 'Aprovada',
          executantes: ['user-1'],
        },
        metadata: {},
      }),
    );

    render(<PtForm />);

    expect(await screen.findByText('Etapa 1 de 3')).toBeInTheDocument();
    expect(screen.getByText('Status atual: Pendente')).toBeInTheDocument();
  });

  it('auto-preenche obra e responsável quando a APR chega depois da restauração do draft', async () => {
    findAprsPaginated.mockResolvedValue({
      data: [
        {
          id: 'apr-1',
          numero: 'APR-001',
          titulo: 'APR de manutenção',
          company_id: 'company-1',
          site_id: 'site-1',
          elaborador_id: 'user-1',
        },
      ],
    });

    localStorage.setItem(
      'gst.pt.wizard.draft.company-1.user-1',
      JSON.stringify({
        step: 1,
        values: {
          company_id: 'company-1',
          apr_id: 'apr-1',
          titulo: 'PT com APR',
          executantes: ['user-1'],
        },
        metadata: {},
      }),
    );

    render(<PtForm />);

    expect(await screen.findByText('APR atual: apr-1')).toBeInTheDocument();
    expect(await screen.findByText('Obra atual: site-1')).toBeInTheDocument();
    expect(await screen.findByText('Responsável atual: user-1')).toBeInTheDocument();
  });

  it('hides the SOPHIE helper block when the restored draft opens in the final step', async () => {
    localStorage.setItem(
      'gst.pt.wizard.draft.company-1.user-1',
      JSON.stringify({
        step: 3,
        values: {
          company_id: 'company-1',
          site_id: 'site-1',
          responsavel_id: 'user-1',
          titulo: 'PT final',
          executantes: ['user-1'],
        },
        metadata: {
          suggestedRisks: [{ label: 'Altura' }],
          mandatoryChecklists: [{ id: 'check-1', label: 'Checklist crítico', reason: 'Obrigatório', source: 'pt-group' }],
          riskLevel: 'Alto',
        },
      }),
    );

    render(<PtForm />);

    expect(await screen.findByText('Etapa 3 de 3')).toBeInTheDocument();
    expect(screen.getAllByText('Fechamento da liberação').length).toBeGreaterThan(0);
    expect(screen.queryByText('Sugestões da SOPHIE')).not.toBeInTheDocument();
    expect(screen.getByText('Situação')).toBeInTheDocument();
    expect(await screen.findByText('Readiness Blocked')).toBeInTheDocument();
  });

  it('does not count unanswered optional excavation items as pending blockers', async () => {
    localStorage.setItem(
      'gst.pt.wizard.draft.company-1.user-1',
      JSON.stringify({
        step: 2,
        values: {
          company_id: 'company-1',
          site_id: 'site-1',
          responsavel_id: 'user-1',
          titulo: 'Escavação segura',
          escavacao: true,
          executantes: ['user-1'],
          analise_risco_rapida_checklist: initialChecklists.analise_risco_rapida_checklist.map((item) => ({
            ...item,
            resposta: 'Sim',
          })),
          recomendacoes_gerais_checklist: initialChecklists.recomendacoes_gerais_checklist.map((item) => ({
            ...item,
            resposta: 'Ciente',
          })),
          trabalho_escavacao_checklist: initialChecklists.trabalho_escavacao_checklist.map((item) =>
            item.id === 'estruturas_reforcadas_engenheiro'
              ? item
              : { ...item, resposta: 'Sim' },
          ),
        },
        metadata: {},
      }),
    );

    render(<PtForm />);

    expect(await screen.findByText('Etapa 2 de 3')).toBeInTheDocument();
    expect(screen.getAllByText(/0 resposta/i).length).toBeGreaterThan(0);
  });

  it('preserves embedded editing seeds when scoped lookups fail offline', async () => {
    findPt.mockResolvedValue({
      id: 'pt-a',
      numero: 'PT-A',
      titulo: 'PT offline',
      status: 'Pendente',
      company_id: 'company-1',
      site_id: 'site-a',
      apr_id: 'apr-a',
      responsavel_id: 'user-a',
      data_hora_inicio: '2026-07-14T08:00:00.000Z',
      data_hora_fim: '2026-07-14T18:00:00.000Z',
      trabalho_altura: false,
      espaco_confinado: false,
      trabalho_quente: false,
      eletricidade: false,
      escavacao: false,
      // Payload real de Pt: a relação resumida não repete company_id.
      apr: { id: 'apr-a', numero: 'APR-A', titulo: 'APR A' },
      site: { id: 'site-a', company_id: 'company-1', nome: 'Obra A' },
      responsavel: { id: 'user-a', company_id: 'company-1', nome: 'Responsável A' },
      executantes: [{ id: 'user-exec-a', company_id: 'company-1', nome: 'Executante A' }],
      auditado_por: { id: 'user-audit-a', company_id: 'company-1', nome: 'Auditor A' },
      auditado_por_id: 'user-audit-a',
    });
    findAprsPaginated.mockRejectedValue(new TypeError('offline'));
    findSitesPaginated.mockRejectedValue(new TypeError('offline'));
    listPeople.mockRejectedValue(new TypeError('offline'));

    render(<PtForm id="pt-a" />);

    expect(await screen.findByText('APRs disponíveis: apr-a')).toBeInTheDocument();
    expect(screen.getByText('Obras disponíveis: site-a')).toBeInTheDocument();
    expect(screen.getByText('Usuários disponíveis: user-a,user-exec-a,user-audit-a')).toBeInTheDocument();
    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(3));
    expect(mockLoggerError).toHaveBeenCalledTimes(3);
    expect(screen.getByText('APRs disponíveis: apr-a')).toBeInTheDocument();
    expect(screen.getByText('Obras disponíveis: site-a')).toBeInTheDocument();
    expect(screen.getByText('Usuários disponíveis: user-a,user-exec-a,user-audit-a')).toBeInTheDocument();
  });

  it('shows tenant A, then clears it while tenant B is still pending', async () => {
    searchParamsGet.mockImplementation((key: string) => {
      if (key === 'company_id') return 'company-1';
      if (key === 'site_id') return 'site-a';
      return null;
    });
    const aprB = deferred<{ data: Array<{ id: string; company_id: string }> }>();
    const siteB = deferred<{ data: Array<{ id: string; company_id: string }> }>();
    const usersB = deferred<Array<{ id: string; nome: string; company_id: string }>>();

    findAprsPaginated.mockImplementation(({ companyId }: { companyId: string }) =>
      companyId === 'company-1'
        ? Promise.resolve({ data: [{ id: 'apr-a', company_id: 'company-1' }] })
        : aprB.promise,
    );
    findSitesPaginated.mockImplementation(({ companyId }: { companyId: string }) =>
      companyId === 'company-1'
        ? Promise.resolve({ data: [{ id: 'site-a', company_id: 'company-1' }] })
        : siteB.promise,
    );
    listPeople.mockImplementation((companyId: string) =>
      companyId === 'company-1'
        ? Promise.resolve([{ id: 'user-a', nome: 'Usuário A', company_id: 'company-1' }])
        : usersB.promise,
    );

    render(<PtForm />);
    expect(await screen.findByText('APRs disponíveis: apr-a')).toBeInTheDocument();
    expect(await screen.findByText('Obras disponíveis: site-a')).toBeInTheDocument();
    expect(await screen.findByText('Usuários disponíveis: user-a')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trocar para empresa 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar obra 2' }));

    expect(screen.getByText('APRs disponíveis:')).toBeInTheDocument();
    expect(screen.getByText('Obras disponíveis:')).toBeInTheDocument();
    expect(screen.getByText('Usuários disponíveis:')).toBeInTheDocument();
    expect(screen.queryByText(/disponíveis:.*-a/)).not.toBeInTheDocument();

    await act(async () => {
      aprB.resolve({ data: [{ id: 'apr-b', company_id: 'company-2' }] });
      siteB.resolve({ data: [{ id: 'site-b', company_id: 'company-2' }] });
      usersB.resolve([{ id: 'user-b', nome: 'Usuário B', company_id: 'company-2' }]);
      await Promise.all([aprB.promise, siteB.promise, usersB.promise]);
    });

    expect(screen.getByText('APRs disponíveis: apr-b')).toBeInTheDocument();
    expect(screen.getByText('Obras disponíveis: site-b')).toBeInTheDocument();
    expect(screen.getByText('Usuários disponíveis: user-b')).toBeInTheDocument();
  });

  it('escolher executantes não recarrega a lista; quem falta é buscado uma vez', async () => {
    searchParamsGet.mockImplementation((key: string) =>
      key === 'company_id' ? 'company-1' : null,
    );
    findUser.mockResolvedValue({
      id: 'user-2',
      nome: 'De outra obra',
      company_id: 'company-1',
    });

    render(<PtForm />);
    expect(
      await screen.findByText('Usuários disponíveis: user-1'),
    ).toBeInTheDocument();
    const loads = listPeople.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Escolher executante' }));

    expect(
      await screen.findByText('Usuários disponíveis: user-1,user-2'),
    ).toBeInTheDocument();
    expect(
      findUser.mock.calls.filter(([userId]) => userId === 'user-2'),
    ).toHaveLength(1);
    expect(listPeople).toHaveBeenCalledTimes(loads);
  });

  it('does not toast stale lookup errors for APRs, sites, or users', async () => {
    const staleAprRequest = deferred<{ data: Array<{ id: string; company_id: string }> }>();
    const staleSiteRequest = deferred<{ data: Array<{ id: string; company_id: string }> }>();
    const staleUserRequest = deferred<Array<{ id: string; nome: string; company_id: string }>>();
    findAprsPaginated.mockImplementation(({ companyId }: { companyId: string }) =>
      companyId === 'company-1'
        ? staleAprRequest.promise
        : Promise.resolve({ data: [{ id: 'apr-b', company_id: 'company-2' }] }),
    );
    findSitesPaginated.mockImplementation(({ companyId }: { companyId: string }) =>
      companyId === 'company-1'
        ? staleSiteRequest.promise
        : Promise.resolve({ data: [{ id: 'site-b', company_id: 'company-2' }] }),
    );
    listPeople.mockImplementation((companyId: string) =>
      companyId === 'company-1'
        ? staleUserRequest.promise
        : Promise.resolve([{ id: 'user-b', nome: 'Usuário B', company_id: 'company-2' }]),
    );

    render(<PtForm />);
    await waitFor(() => {
      expect(findAprsPaginated).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: 'company-1' }),
      );
      expect(findSitesPaginated).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: 'company-1' }),
      );
      expect(listPeople).toHaveBeenCalledWith('company-1', expect.anything());
    });
    fireEvent.click(screen.getByRole('button', { name: 'Trocar para empresa 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar obra 2' }));
    expect(await screen.findByText('APRs disponíveis: apr-b')).toBeInTheDocument();
    expect(await screen.findByText('Obras disponíveis: site-b')).toBeInTheDocument();
    expect(await screen.findByText('Usuários disponíveis: user-b')).toBeInTheDocument();

    await act(async () => {
      staleAprRequest.reject(new Error('falha tardia de APR da empresa A'));
      staleSiteRequest.reject(new Error('falha tardia de site da empresa A'));
      staleUserRequest.reject(new Error('falha tardia de usuário da empresa A'));
      await Promise.allSettled([
        staleAprRequest.promise,
        staleSiteRequest.promise,
        staleUserRequest.promise,
      ]);
    });
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('ignores late selected-item fallbacks for APR, site, and user after tenant change', async () => {
    const staleAprFallback = deferred<{ id: string; company_id: string }>();
    const staleSiteFallback = deferred<{ id: string; company_id: string }>();
    const staleUserFallback = deferred<{ id: string; nome: string; company_id: string }>();
    localStorage.setItem(
      'gst.pt.wizard.draft.company-1.user-1',
      JSON.stringify({
        step: 1,
        values: {
          company_id: 'company-1',
          apr_id: 'apr-a',
          site_id: 'site-a',
          responsavel_id: 'user-a',
          titulo: 'PT A',
          executantes: [],
        },
        metadata: {},
      }),
    );
    findAprsPaginated.mockImplementation(({ companyId }: { companyId: string }) =>
      Promise.resolve(
        companyId === 'company-1'
          ? { data: [] }
          : { data: [{ id: 'apr-b', company_id: 'company-2' }] },
      ),
    );
    findSitesPaginated.mockImplementation(({ companyId }: { companyId: string }) =>
      Promise.resolve(
        companyId === 'company-1'
          ? { data: [] }
          : { data: [{ id: 'site-b', company_id: 'company-2' }] },
      ),
    );
    listPeople.mockImplementation((companyId: string) =>
      Promise.resolve(
        companyId === 'company-1'
          ? []
          : [{ id: 'user-b', nome: 'Usuário B', company_id: 'company-2' }],
      ),
    );
    findApr.mockImplementation((aprId: string) =>
      aprId === 'apr-a' ? staleAprFallback.promise : Promise.resolve(null),
    );
    findSite.mockImplementation((siteId: string) =>
      siteId === 'site-a' ? staleSiteFallback.promise : Promise.resolve(null),
    );
    findUser.mockImplementation((userId: string) =>
      userId === 'user-a' ? staleUserFallback.promise : Promise.resolve(null),
    );
    searchParamsGet.mockImplementation((key: string) => {
      if (key === 'company_id') return 'company-1';
      if (key === 'site_id') return 'site-a';
      return null;
    });

    render(<PtForm />);
    await waitFor(() => {
      expect(findApr).toHaveBeenCalledWith('apr-a');
      expect(findSite).toHaveBeenCalledWith('site-a');
      expect(findUser).toHaveBeenCalledWith('user-a');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Trocar para empresa 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar obra 2' }));
    expect(await screen.findByText('APRs disponíveis: apr-b')).toBeInTheDocument();
    expect(await screen.findByText('Obras disponíveis: site-b')).toBeInTheDocument();
    expect(await screen.findByText('Usuários disponíveis: user-b')).toBeInTheDocument();

    await act(async () => {
      staleAprFallback.resolve({ id: 'apr-a', company_id: 'company-1' });
      staleSiteFallback.resolve({ id: 'site-a', company_id: 'company-1' });
      staleUserFallback.resolve({ id: 'user-a', nome: 'Usuário A', company_id: 'company-1' });
      await Promise.all([
        staleAprFallback.promise,
        staleSiteFallback.promise,
        staleUserFallback.promise,
      ]);
    });

    expect(screen.getByText('APRs disponíveis: apr-b')).toBeInTheDocument();
    expect(screen.getByText('Obras disponíveis: site-b')).toBeInTheDocument();
    expect(screen.getByText('Usuários disponíveis: user-b')).toBeInTheDocument();
    expect(screen.queryByText(/disponíveis:.*-a/)).not.toBeInTheDocument();
  });

  it('na fila, o rascunho sai e salvar de novo atualiza a mesma PT', async () => {
    const draftKey = 'gst.pt.wizard.draft.company-1.user-1';
    const answered = (items: { id: string }[], resposta: string) =>
      items.map((item) => ({
        ...item,
        resposta,
        justificativa: 'Conferido em campo',
      }));
    localStorage.setItem(
      draftKey,
      JSON.stringify({
        step: 3,
        values: {
          company_id: 'company-1',
          site_id: 'site-1',
          responsavel_id: 'user-1',
          numero: 'PT-001',
          titulo: 'Troca de telha',
          executantes: ['user-1'],
          analise_risco_rapida_checklist: answered(
            initialChecklists.analise_risco_rapida_checklist,
            'Sim',
          ),
          recomendacoes_gerais_checklist: answered(
            initialChecklists.recomendacoes_gerais_checklist,
            'Ciente',
          ),
        },
        metadata: {},
      }),
    );
    createPt.mockResolvedValue({ id: 'local-1', offlineQueued: true });
    render(<PtForm />);
    const save = await screen.findByRole('button', {
      name: 'Criar Permissão de Trabalho',
    });

    fireEvent.click(save);
    await waitFor(() => expect(createPt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(localStorage.getItem(draftKey)).toBeNull());
    fireEvent.click(save);
    await waitFor(() => expect(createPt).toHaveBeenCalledTimes(2));

    const keys = createPt.mock.calls.map(
      ([, options]) => (options as { documentKey: string }).documentKey,
    );
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(localStorage.getItem(draftKey)).toBeNull();
  });

  it('envia o instante da hora digitada, e não a hora como se fosse UTC', () => {
    const payload = buildPtMutationPayload({
      data_hora_inicio: '2027-01-10T08:00',
      data_hora_fim: '2027-01-10T17:00',
    } as Parameters<typeof buildPtMutationPayload>[0]);

    // 8h às 17h em Brasília. Antes o PDF e a lista mostravam 5h às 14h.
    expect(payload.data_hora_inicio).toBe('2027-01-10T11:00:00.000Z');
    expect(payload.data_hora_fim).toBe('2027-01-10T20:00:00.000Z');
  });

  it('ignora a PT antiga quando a prop id muda antes do carregamento terminar', async () => {
    const requestA = deferred<ReturnType<typeof makePtFixture>>();
    const requestB = deferred<ReturnType<typeof makePtFixture>>();
    findPt.mockImplementation((ptId: string) =>
      ptId === 'pt-a' ? requestA.promise : requestB.promise,
    );

    const rendered = render(<PtForm id="pt-a" />);
    await waitFor(() => expect(findPt).toHaveBeenCalledWith('pt-a'));

    rendered.rerender(<PtForm id="pt-b" />);
    await waitFor(() => expect(findPt).toHaveBeenCalledWith('pt-b'));

    await act(async () => {
      requestB.resolve(makePtFixture('pt-b', 'company-2', 'site-b'));
      await requestB.promise;
    });
    await waitFor(() =>
      expect(screen.getByText('Empresa atual: company-2')).toBeInTheDocument(),
    );

    await act(async () => {
      requestA.resolve(makePtFixture('pt-a', 'company-1', 'site-a'));
      await requestA.promise;
    });

    expect(screen.getByText('Empresa atual: company-2')).toBeInTheDocument();
    expect(screen.queryByText('Empresa atual: company-1')).not.toBeInTheDocument();
  });

  it('ignora o contexto de APR que chega depois de uma seleção mais recente', async () => {
    const staleApr = deferred<{
      id: string;
      company_id: string;
      site_id: string;
      titulo: string;
      descricao: string;
    }>();
    findAprsPaginated.mockResolvedValue({ data: [] });
    findApr.mockImplementation((aprId: string) =>
      aprId === 'apr-old'
        ? staleApr.promise
        : Promise.resolve({
            id: 'apr-new',
            company_id: 'company-1',
            site_id: 'site-new',
            titulo: 'APR nova geral',
          descricao: 'Atividade geral sem risco adicional.',
        }),
    );
    searchParamsGet.mockImplementation((key: string) =>
      key === 'company_id' ? 'company-1' : null,
    );

    render(<PtForm />);
    await screen.findByText('Empresa atual: company-1');

    fireEvent.click(screen.getByRole('button', { name: 'Carregar APR antiga' }));
    fireEvent.click(screen.getByRole('button', { name: 'Carregar APR nova' }));

    await waitFor(() => expect(screen.getByText('Obra atual: site-new')).toBeInTheDocument());
    expect(screen.getByText('Altura atual: false')).toBeInTheDocument();

    await act(async () => {
      staleApr.resolve({
        id: 'apr-old',
        company_id: 'company-1',
        site_id: 'site-old',
        titulo: 'APR antiga trabalho em altura',
        descricao: 'Trabalho em altura com risco elevado.',
      });
      await staleApr.promise;
    });

    expect(screen.getByText('Obra atual: site-new')).toBeInTheDocument();
    expect(screen.getByText('Altura atual: false')).toBeInTheDocument();
  });

  it('mantém a resposta mais recente ao revalidar a PT após mutações concorrentes', async () => {
    const firstRefresh = deferred<ReturnType<typeof makePtFixture>>();
    const secondRefresh = deferred<ReturnType<typeof makePtFixture>>();
    const initialPt = {
      ...makePtFixture('pt-a', 'company-1', 'site-a'),
      fotos_evidencia: [],
    };
    let findPtCalls = 0;
    findPt.mockImplementation(() => {
      findPtCalls += 1;
      if (findPtCalls === 1) return Promise.resolve(initialPt);
      if (findPtCalls === 2) return firstRefresh.promise;
      return secondRefresh.promise;
    });

    searchParamsGet.mockImplementation((key: string) =>
      key === 'focus' ? 'team' : null,
    );
    render(<PtForm id="pt-a" />);
    await screen.findByText('Etapa 3 de 3');
    expect(await screen.findByText('Fotos atuais: 0')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Recarregar PT por evidência' }));
    fireEvent.click(screen.getByRole('button', { name: 'Recarregar PT por evidência' }));

    await act(async () => {
      secondRefresh.resolve({
        ...initialPt,
        fotos_evidencia: [{ ref: 'gst:pt-photo:new', fase: 'depois', uploaded_at: '2026-09-10' }],
      });
      await secondRefresh.promise;
    });
    await waitFor(() => expect(screen.getByText('Fotos atuais: 1')).toBeInTheDocument());

    await act(async () => {
      firstRefresh.resolve({
        ...initialPt,
        fotos_evidencia: [],
      });
      await firstRefresh.promise;
    });

    expect(screen.getByText('Fotos atuais: 1')).toBeInTheDocument();
  });

  it('bloqueia duplo clique síncrono na emissão do PDF final no servidor', async () => {
    const generation = deferred<{
      entityId: string;
      hasFinalPdf: boolean;
      availability: 'ready';
      message: string;
      fileKey: string;
      folderPath: string;
      originalName: string;
      url: string;
      generated: boolean;
    }>();
    findPt.mockResolvedValue({
      ...makePtFixture('pt-a', 'company-1', 'site-a'),
      status: 'Aprovada',
      pdf_file_key: null,
    });
    generatePtFinalPdf.mockReturnValue(generation.promise);

    render(<PtForm id="pt-a" />);
    const emitButton = await screen.findByRole('button', { name: 'Emitir PDF final' });

    await act(async () => {
      fireEvent.click(emitButton);
      fireEvent.click(emitButton);
    });

    await waitFor(() => expect(generatePtFinalPdf).toHaveBeenCalledTimes(1));
    expect(generatePtFinalPdf).toHaveBeenCalledWith('pt-a');

    await act(async () => {
      generation.resolve({
        entityId: 'pt-a',
        hasFinalPdf: true,
        availability: 'ready',
        message: 'PDF final disponível.',
        fileKey: 'documents/company-1/pts/sites/site-a/pt-a/pt-final.pdf',
        folderPath: 'documents/company-1/pts/sites/site-a/pt-a',
        originalName: 'pt-final.pdf',
        url: 'https://storage.sgs.invalid/pt-final.pdf',
        generated: true,
      });
      await generation.promise;
    });
  });

  it('bloqueia nova emissão quando o servidor já registra o PDF final', async () => {
    findPt.mockResolvedValue({
      ...makePtFixture('pt-final-exists', 'company-1', 'site-a'),
      status: 'Aprovada',
      pdf_file_key: null,
    });
    getPtPdfAccess.mockResolvedValue({
      entityId: 'pt-final-exists',
      hasFinalPdf: true,
      availability: 'ready',
      message: 'PDF final disponível.',
      fileKey: 'companies/company-1/pts/pt-final-exists/final.pdf',
      url: 'https://storage.sgs.invalid/final.pdf?signature=synthetic',
    });

    render(<PtForm id="pt-final-exists" />);
    const emitButton = await screen.findByRole('button', { name: 'Emitir PDF final' });

    await act(async () => {
      fireEvent.click(emitButton);
    });

    await waitFor(() => expect(getPtPdfAccess).toHaveBeenCalledWith('pt-final-exists'));
    expect(generatePtFinalPdf).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith(
      'A emissão inicial exige uma PT aprovada e sem PDF final registrado.',
    );
  });

  it('bloqueia envio por e-mail quando PT pendente não tem PDF final emitido', async () => {
    findPt.mockResolvedValue({
      ...makePtFixture('pt-draft-mail', 'company-1', 'site-a'),
      status: 'Pendente',
      pdf_file_key: null,
    });

    render(<PtForm id="pt-draft-mail" />);
    await waitFor(() => expect(screen.queryByText('Carregando PT')).not.toBeInTheDocument());
    const emailButton = await screen.findByRole('button', { name: 'Enviar por e-mail' });

    expect(emailButton).toBeEnabled();
    await act(async () => {
      fireEvent.click(emailButton);
    });

    await waitFor(() => expect(getPtPdfAccess).toHaveBeenCalledWith('pt-draft-mail'));
    expect(mockToastError).toHaveBeenCalledWith(
      'Emita o PDF final governado antes de enviar esta PT por e-mail.',
    );
    expect(downloadPtDraftPdf).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Confirmar envio modal' })).not.toBeInTheDocument();
    expect(mockSendUploadedDocument).not.toHaveBeenCalled();
    expect(mockSendStoredDocument).not.toHaveBeenCalled();
  });

  it('envia o documento armazenado por e-mail quando a PT possui PDF final emitido', async () => {
    findPt.mockResolvedValue({
      ...makePtFixture('pt-final-mail', 'company-1', 'site-a'),
      status: 'Encerrada',
      pdf_file_key: 'documents/company-1/pts/sites/site-a/pt-final-mail/pt-final.pdf',
    });
    getPtPdfAccess.mockResolvedValue({
      entityId: 'pt-final-mail',
      hasFinalPdf: true,
      availability: 'ready',
      message: 'PDF final disponível.',
      fileKey: 'documents/company-1/pts/sites/site-a/pt-final-mail/pt-final.pdf',
      folderPath: 'documents/company-1/pts/sites/site-a/pt-final-mail',
      originalName: 'pt-final.pdf',
      url: 'https://storage.sgs.invalid/pt-final.pdf',
    });

    render(<PtForm id="pt-final-mail" />);
    await waitFor(() => expect(screen.queryByText('Carregando PT')).not.toBeInTheDocument());
    const emailButton = await screen.findByRole('button', { name: 'Enviar por e-mail' });

    expect(emailButton).toBeEnabled();
    await act(async () => {
      fireEvent.click(emailButton);
    });

    const confirmButton = await screen.findByRole('button', { name: 'Confirmar envio modal' });
    await act(async () => {
      fireEvent.click(confirmButton);
    });

    expect(downloadPtDraftPdf).not.toHaveBeenCalled();
    expect(mockSendStoredDocument).toHaveBeenCalledWith(
      'pt-final-mail',
      'PT',
      'seguranca@empresa.test',
    );
    expect(mockSendUploadedDocument).not.toHaveBeenCalled();
  });

  it('desabilita o envio por e-mail quando a PT encerrada não possui artefato final armazenado', async () => {
    findPt.mockResolvedValue({
      ...makePtFixture('pt-closed-no-mail', 'company-1', 'site-a'),
      status: 'Encerrada',
      pdf_file_key: null,
    });

    render(<PtForm id="pt-closed-no-mail" />);
    await waitFor(() => expect(screen.queryByText('Carregando PT')).not.toBeInTheDocument());
    const emailButton = await screen.findByRole('button', { name: 'Enviar por e-mail' });

    expect(emailButton).toBeDisabled();
    expect(downloadPtDraftPdf).not.toHaveBeenCalled();
    expect(mockSendStoredDocument).not.toHaveBeenCalled();
    expect(mockSendUploadedDocument).not.toHaveBeenCalled();
  });

  it('mantém obra removida disponível com "(removido)" até ser desselecionada', async () => {
    findPt.mockResolvedValue({
      ...makePtFixture('pt-removed-site', 'company-1', 'site-removed'),
      site: {
        id: 'site-removed',
        nome: 'Obra Demolida',
        company_id: 'company-1',
        deleted_at: '2026-01-01T00:00:00.000Z',
      },
    });
    findSitesPaginated.mockResolvedValue({
      data: [{ id: 'site-b', nome: 'Obra Ativa B', company_id: 'company-1' }],
    });
    findSite.mockRejectedValue(new Error('Not Found'));

    render(<PtForm id="pt-removed-site" />);

    await waitFor(() => {
      expect(screen.getByText('Obra atual: site-removed')).toBeInTheDocument();
      expect(screen.getByText(/Obra Demolida \(removido\)/)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Selecionar obra 2' }));

    await waitFor(() => {
      expect(screen.getByText('Obra atual: site-b')).toBeInTheDocument();
      expect(screen.queryByText(/Obra Demolida \(removido\)/)).not.toBeInTheDocument();
    });
  });

  it('rascunho da SOPHIE em risco Crítico mantém respostas, justificativas e observações em branco', async () => {
    localStorage.setItem(
      'gst.pt.wizard.draft.company-1.user-1',
      JSON.stringify({
        step: 2,
        values: {
          company_id: 'company-1',
          site_id: 'site-1',
          responsavel_id: 'user-1',
          titulo: 'Manutenção com risco crítico sugerido pela SOPHIE',
          trabalho_altura: true,
          executantes: ['user-1'],
        },
        metadata: {
          suggestedRisks: [{ label: 'Trabalho em altura', category: 'Altura' }],
          mandatoryChecklists: [{ id: 'altura', label: 'Altura', reason: 'Obrigatório', source: 'pt-group' }],
          riskLevel: 'Crítico',
        },
      }),
    );

    render(<PtForm />);

    expect(await screen.findByText('Etapa 2 de 3')).toBeInTheDocument();
    expect(
      screen.getByText(/as respostas do checklist ficam em branco para preenchimento em campo/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/41 respostas pendentes/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
    const savedDraft = JSON.parse(
      localStorage.getItem('gst.pt.wizard.draft.company-1.user-1') || '{}',
    ) as {
      values?: {
        analise_risco_rapida_observacoes?: string;
        recomendacoes_gerais_checklist?: Array<{ resposta?: string }>;
        trabalho_altura_checklist?: Array<{ resposta?: string; justificativa?: string }>;
      };
    };

    expect(savedDraft.values?.analise_risco_rapida_observacoes || '').toBe('');
    expect(
      savedDraft.values?.recomendacoes_gerais_checklist?.every((item) => !item.resposta),
    ).toBe(true);
    expect(
      savedDraft.values?.trabalho_altura_checklist?.every(
        (item) => !item.resposta && !item.justificativa,
      ),
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    await waitFor(() => expect(screen.getByText('Etapa 1 de 3')).toBeInTheDocument());
  });

  it('exibe link Controle do vigia no cabeçalho de edição quando PET Aprovada lista o usuário como vigia', async () => {
    findPt.mockResolvedValue({
      ...makePtFixture('pet-aprovada-1', 'company-1', 'site-1'),
      status: 'Aprovada',
      espaco_confinado: true,
      identificacao_espaco_confinado: 'TQ-01',
      objetivo_entrada: 'Inspeção',
      vigias: [{ id: 'user-1', nome: 'Tecnico' }],
      supervisores_entrada: [{ id: 'sup-2', nome: 'Outro' }],
    });

    render(<PtForm id="pet-aprovada-1" />);

    const link = await screen.findByRole('link', { name: /Controle do vigia/i });
    expect(link).toHaveAttribute('href', '/dashboard/pts/pet-aprovada-1/vigia');
  });
});
