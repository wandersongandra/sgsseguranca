import { fireEvent, render, screen } from '@testing-library/react';
import { PtMobileCard } from './PtMobileCard';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, ...props }: React.ComponentProps<'a'>) => <a {...props}>{children}</a>,
}));
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', nome: 'Teste' }, hasPermission: () => true }),
}));
jest.mock('@/components/SignatureModal', () => ({
  SignatureModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div>Modal de assinatura</div> : null,
}));
jest.mock('@/components/SignaturesPanel', () => ({
  SignaturesPanel: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div>Painel de assinaturas</div> : null,
}));

const pt = {
  id: 'pt-1',
  numero: 'PT-001',
  titulo: 'Entrada em espaço confinado',
  status: 'Pendente',
  data_hora_inicio: '2026-07-01T08:00:00.000Z',
  data_hora_fim: '2026-07-01T10:00:00.000Z',
  company_id: 'company-1',
} as never;

const checklist = {
  reviewedReadiness: false,
  reviewedWorkers: false,
  confirmedRelease: false,
};

const baseProps = {
  pt,
  onDelete: jest.fn(),
  onPrint: jest.fn(),
  onSendEmail: jest.fn(),
  onDownloadPdf: jest.fn(),
  onPrepareApproval: jest.fn(),
  onApprove: jest.fn(),
  onReject: jest.fn(),
  onFinalize: jest.fn(),
  preparing: false,
  approving: false,
  rejecting: false,
  finalizing: false,
  approvalChecklist: checklist,
  onDismissApprovalIssue: jest.fn(),
  onDismissApprovalReview: jest.fn(),
  onUpdateApprovalChecklist: jest.fn(),
};

const readyReview = {
  readyForRelease: true,
  blockers: [],
  unansweredChecklistItems: 0,
  adverseChecklistItems: 0,
  pendingSignatures: 0,
  hasRapidRiskBlocker: false,
  workerStatuses: [],
  warnings: [],
  rules: null,
};

describe('PtMobileCard', () => {
  beforeEach(() => jest.clearAllMocks());

  it('exibe os dados essenciais e dispara ações autorizadas em targets mobile', () => {
    render(<PtMobileCard {...baseProps} />);

    expect(screen.getByRole('article', { name: 'PT PT-001' })).toHaveTextContent(
      'Entrada em espaço confinado',
    );
    const print = screen.getByRole('button', { name: /Imprimir/ });
    expect(print).toHaveClass('min-h-11');
    fireEvent.click(print);
    fireEvent.click(screen.getByRole('button', { name: /Excluir/ }));
    expect(baseProps.onPrint).toHaveBeenCalledWith('pt-1');
    expect(baseProps.onDelete).toHaveBeenCalledWith('pt-1');
  });

  it('mantém a aprovação bloqueada até preencher todo o checklist final', () => {
    render(<PtMobileCard {...baseProps} approvalReview={readyReview} />);

    const approve = screen.getByRole('button', { name: 'Aprovar PT agora' });
    expect(approve).toBeDisabled();
    expect(screen.getByText('Checklist final do aprovador')).toBeInTheDocument();

    screen.getAllByRole('checkbox').forEach((checkbox) => fireEvent.click(checkbox));
    expect(baseProps.onUpdateApprovalChecklist).toHaveBeenCalledTimes(3);
  });

  it('permite aprovação quando a revisão está pronta e o checklist está preenchido', () => {
    const complete = { reviewedReadiness: true, reviewedWorkers: true, confirmedRelease: true };
    render(
      <PtMobileCard {...baseProps} approvalReview={readyReview} approvalChecklist={complete} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Aprovar PT agora' }));
    expect(baseProps.onApprove).toHaveBeenCalledWith('pt-1');
  });

  it('oferece assinatura e consulta de assinaturas no card', async () => {
    render(<PtMobileCard {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Assinar PT' }));
    expect(await screen.findByText('Modal de assinatura')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ver assinaturas' }));
    expect(await screen.findByText('Painel de assinaturas')).toBeInTheDocument();
  });

  it.each(['Aprovada', 'Encerrada', 'Expirada', 'Cancelada'] as const)(
    'exibe apenas status %s e oculta bloqueios no card mobile quando fechada',
    (status) => {
      const closedPt = {
        id: `pt-${status}`,
        numero: 'PT-009',
        titulo: `PT ${status}`,
        status,
        data_hora_inicio: '2026-07-01T08:00:00.000Z',
        data_hora_fim: '2026-07-01T10:00:00.000Z',
        company_id: 'company-1',
      } as never;

      render(
        <PtMobileCard
          {...baseProps}
          pt={closedPt}
          approvalIssue={{
            code: 'PT_APPROVAL_BLOCKED',
            message: 'A PT não pode ser aprovada. Corrija as pendências listadas.',
            reasons: ['1 executante sem assinatura'],
          }}
          approvalReview={{
            ...readyReview,
            readyForRelease: false,
            blockers: ['2 assinaturas pendentes'],
            pendingSignatures: 2,
          }}
        />,
      );

      expect(screen.getByText(status)).toBeInTheDocument();
      expect(screen.queryByText('Aprovação bloqueada')).not.toBeInTheDocument();
      expect(screen.queryByText('1 executante sem assinatura')).not.toBeInTheDocument();
      expect(screen.queryByText('2 assinaturas pendentes')).not.toBeInTheDocument();
      expect(screen.queryByText('Checklist final do aprovador')).not.toBeInTheDocument();
    },
  );

  it('exibe selo PET e ação Prorrogar no card mobile quando espaço confinado está aprovado', () => {
    const onExtend = jest.fn();
    const approvedPet = {
      id: 'pet-mob-1',
      numero: 'PET-002',
      titulo: 'Inspeção em galeria',
      status: 'Aprovada',
      espaco_confinado: true,
      data_hora_inicio: '2026-07-01T08:00:00.000Z',
      data_hora_fim: '2026-07-01T16:00:00.000Z',
      company_id: 'company-1',
    } as never;

    const { rerender } = render(
      <PtMobileCard {...baseProps} pt={approvedPet} onExtend={onExtend} onEmitGovernedPdf={jest.fn()} />,
    );

    expect(screen.getByText('PET')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Prorrogar/i }));
    expect(onExtend).toHaveBeenCalledWith('pet-mob-1');
    expect(screen.queryByRole('button', { name: /Emitir PDF/i })).not.toBeInTheDocument();

    const onEmit = jest.fn();
    rerender(
      <PtMobileCard
        {...baseProps}
        pt={{ ...(approvedPet as object), id: 'pet-mob-2', status: 'Encerrada' } as never}
        onExtend={onExtend}
        onEmitGovernedPdf={onEmit}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Emitir PDF/i }));
    expect(onEmit).toHaveBeenCalledWith('pet-mob-2');
  });

  it('exibe link Controle do vigia no card mobile apenas para vigia/supervisor listado na PET', () => {
    const petAsSupervisor = {
      id: 'pet-mob-vigia',
      numero: 'PET-003',
      titulo: 'Inspeção em duto',
      status: 'Aprovada',
      espaco_confinado: true,
      data_hora_inicio: '2026-07-01T08:00:00.000Z',
      data_hora_fim: '2026-07-01T16:00:00.000Z',
      company_id: 'company-1',
      supervisores_entrada: [{ id: 'user-1', nome: 'Supervisor Logado' }],
      vigias: [{ id: 'vig-2', nome: 'Vigia Dois' }],
    } as never;

    render(<PtMobileCard {...baseProps} pt={petAsSupervisor} />);
    const link = screen.getByRole('link', { name: /Controle do vigia/i });
    expect(link).toHaveAttribute('href', '/dashboard/pts/pet-mob-vigia/vigia');
  });
});
