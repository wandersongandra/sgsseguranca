import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PtsTableRow } from './PtsTableRow';

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      nome: 'Tecnico',
    },
    hasPermission: () => true,
  }),
}));

jest.mock('@/components/SignatureModal', () => ({
  SignatureModal: ({
    isOpen,
    onSave,
  }: {
    isOpen: boolean;
    onSave: (signatureData: string, type: string) => void;
  }) =>
    isOpen ? (
      <button type="button" onClick={() => onSave('signature-data', 'draw')}>
        Salvar assinatura
      </button>
    ) : null,
}));

jest.mock('@/components/SignaturesPanel', () => ({
  SignaturesPanel: () => null,
}));

const createSignature = jest.fn();
const onDismissApprovalIssue = jest.fn();
const onDismissApprovalReview = jest.fn();

jest.mock('@/services/ptsService', () => ({
  ptsService: {
    createSignature: (...args: unknown[]) => createSignature(...args),
  },
}));

describe('PtsTableRow', () => {
  beforeEach(() => {
    createSignature.mockResolvedValue(undefined);
    onDismissApprovalIssue.mockClear();
    onDismissApprovalReview.mockClear();
  });

  it('registra a assinatura e limpa eventual bloqueio sem perder o checklist', async () => {
    const pt = {
      id: 'pt-1',
      numero: 'PT-001',
      titulo: 'PT de teste',
      data_hora_inicio: '2026-07-01T08:00:00.000Z',
      data_hora_fim: '2026-07-01T10:00:00.000Z',
      status: 'Pendente',
      company_id: 'company-1',
    };

    render(
      <table>
        <tbody>
          <PtsTableRow
            pt={pt as never}
            onDelete={jest.fn()}
            onPrint={jest.fn()}
            onSendEmail={jest.fn()}
            onDownloadPdf={jest.fn()}
            onPrepareApproval={jest.fn()}
            onApprove={jest.fn()}
            onReject={jest.fn()}
            onFinalize={jest.fn()}
            approvingId={null}
            rejectingId={null}
            finalizingId={null}
            approvalReviewLoadingId={null}
            approvalIssue={undefined}
            approvalReview={undefined}
            approvalChecklist={{
              reviewedReadiness: false,
              reviewedWorkers: false,
              confirmedRelease: false,
            }}
            onDismissApprovalIssue={onDismissApprovalIssue}
            onDismissApprovalReview={onDismissApprovalReview}
            onUpdateApprovalChecklist={jest.fn()}
          />
        </tbody>
      </table>,
    );

    fireEvent.click(screen.getByTitle('Assinar PT'));

    fireEvent.click(await screen.findByRole('button', { name: 'Salvar assinatura' }));

    await waitFor(() => {
      expect(createSignature).toHaveBeenCalledWith('pt-1', {
        signature_data: 'signature-data',
        type: 'draw',
      });
      expect(onDismissApprovalReview).not.toHaveBeenCalled();
      expect(onDismissApprovalIssue).toHaveBeenCalledWith('pt-1');
    });
  });

  it('expõe nome acessível para o botão de emissão do PDF governado', () => {
    const pt = {
      id: 'pt-1',
      numero: 'PT-001',
      titulo: 'PT aprovada',
      data_hora_inicio: '2026-07-01T08:00:00.000Z',
      data_hora_fim: '2026-07-01T10:00:00.000Z',
      status: 'Aprovada',
      company_id: 'company-1',
      pdf_file_key: null,
    };

    render(
      <table>
        <tbody>
          <PtsTableRow
            pt={pt as never}
            onDelete={jest.fn()}
            onPrint={jest.fn()}
            onSendEmail={jest.fn()}
            onDownloadPdf={jest.fn()}
            onPrepareApproval={jest.fn()}
            onApprove={jest.fn()}
            onReject={jest.fn()}
            onFinalize={jest.fn()}
            approvingId={null}
            rejectingId={null}
            finalizingId={null}
            approvalReviewLoadingId={null}
            approvalChecklist={{
              reviewedReadiness: false,
              reviewedWorkers: false,
              confirmedRelease: false,
            }}
            onDismissApprovalIssue={jest.fn()}
            onDismissApprovalReview={jest.fn()}
            onUpdateApprovalChecklist={jest.fn()}
            onEmitGovernedPdf={jest.fn()}
            emittingPdfId={null}
          />
        </tbody>
      </table>,
    );

    const emitButton = screen.getByRole('button', {
      name: 'Emitir PDF final governado',
    });
    expect(emitButton).toHaveAttribute('aria-label', 'Emitir PDF final governado');
  });

  it('nomeia as ações só-ícone da tabela de PT', () => {
    const pt = {
      id: 'pt-1',
      numero: 'PT-001',
      titulo: 'PT pendente',
      data_hora_inicio: '2026-07-01T08:00:00.000Z',
      data_hora_fim: '2026-07-01T10:00:00.000Z',
      status: 'Pendente',
      company_id: 'company-1',
      pdf_file_key: null,
    };

    render(
      <table>
        <tbody>
          <PtsTableRow
            pt={pt as never}
            onDelete={jest.fn()}
            onPrint={jest.fn()}
            onSendEmail={jest.fn()}
            onDownloadPdf={jest.fn()}
            onPrepareApproval={jest.fn()}
            onApprove={jest.fn()}
            onReject={jest.fn()}
            onFinalize={jest.fn()}
            approvingId={null}
            rejectingId={null}
            finalizingId={null}
            approvalReviewLoadingId={null}
            approvalChecklist={{
              reviewedReadiness: false,
              reviewedWorkers: false,
              confirmedRelease: false,
            }}
            onDismissApprovalIssue={jest.fn()}
            onDismissApprovalReview={jest.fn()}
            onUpdateApprovalChecklist={jest.fn()}
          />
        </tbody>
      </table>,
    );

    expect(screen.getByRole('button', { name: 'Imprimir pré-visualização' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Enviar pré-visualização por e-mail' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Baixar PDF' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Editar PT' })).toHaveAttribute(
      'href',
      '/dashboard/pts/edit/pt-1',
    );
    expect(screen.getByRole('button', { name: 'Excluir PT' })).toBeInTheDocument();
  });

  it('não deixa o link de edição de PT finalizada ativável por teclado', () => {
    const pt = {
      id: 'pt-1',
      numero: 'PT-001',
      titulo: 'PT encerrada',
      data_hora_inicio: '2026-07-01T08:00:00.000Z',
      data_hora_fim: '2026-07-01T10:00:00.000Z',
      status: 'Encerrada',
      company_id: 'company-1',
      pdf_file_key: null,
    };

    render(
      <table>
        <tbody>
          <PtsTableRow
            pt={pt as never}
            onDelete={jest.fn()}
            onPrint={jest.fn()}
            onSendEmail={jest.fn()}
            onDownloadPdf={jest.fn()}
            onPrepareApproval={jest.fn()}
            onApprove={jest.fn()}
            onReject={jest.fn()}
            onFinalize={jest.fn()}
            approvingId={null}
            rejectingId={null}
            finalizingId={null}
            approvalReviewLoadingId={null}
            approvalChecklist={{
              reviewedReadiness: false,
              reviewedWorkers: false,
              confirmedRelease: false,
            }}
            onDismissApprovalIssue={jest.fn()}
            onDismissApprovalReview={jest.fn()}
            onUpdateApprovalChecklist={jest.fn()}
          />
        </tbody>
      </table>,
    );

    expect(
      screen.getByRole('button', {
        name: 'Somente PTs pendentes podem ser editadas',
      }),
    ).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Editar PT' })).not.toBeInTheDocument();
  });

  it('renderiza bloqueio de aprovação vindo do AllExceptionsFilter mesmo sem o campo rules', () => {
    const pt = {
      id: 'pt-blocked-1',
      numero: 'PT-BLK-1',
      titulo: 'PT pendente bloqueada',
      data_hora_inicio: '2026-07-01T08:00:00.000Z',
      data_hora_fim: '2026-07-01T10:00:00.000Z',
      status: 'Pendente',
      company_id: 'company-1',
    };

    render(
      <table>
        <tbody>
          <PtsTableRow
            pt={pt as never}
            onDelete={jest.fn()}
            onPrint={jest.fn()}
            onSendEmail={jest.fn()}
            onDownloadPdf={jest.fn()}
            onPrepareApproval={jest.fn()}
            onApprove={jest.fn()}
            onReject={jest.fn()}
            onFinalize={jest.fn()}
            approvingId={null}
            rejectingId={null}
            finalizingId={null}
            approvalReviewLoadingId={null}
            approvalIssue={{
              code: 'PT_APPROVAL_BLOCKED',
              message: 'A PT não pode ser aprovada. Corrija as pendências listadas.',
              reasons: ['1 executante sem assinatura'],
            }}
            approvalChecklist={{
              reviewedReadiness: true,
              reviewedWorkers: true,
              confirmedRelease: true,
            }}
            onDismissApprovalIssue={jest.fn()}
            onDismissApprovalReview={jest.fn()}
            onUpdateApprovalChecklist={jest.fn()}
          />
        </tbody>
      </table>,
    );

    expect(screen.getByText('Aprovação bloqueada')).toBeInTheDocument();
    expect(
      screen.getByText('A PT não pode ser aprovada. Corrija as pendências listadas.'),
    ).toBeInTheDocument();
    expect(screen.getByText('1 executante sem assinatura')).toBeInTheDocument();
  });

  it.each(['Aprovada', 'Encerrada', 'Expirada', 'Cancelada'] as const)(
    'exibe apenas o status %s e oculta painel de bloqueios em PT fechada',
    (status) => {
      const pt = {
        id: `pt-${status}`,
        numero: 'PT-CLOSED-1',
        titulo: `PT ${status}`,
        data_hora_inicio: '2026-07-01T08:00:00.000Z',
        data_hora_fim: '2026-07-01T10:00:00.000Z',
        status,
        company_id: 'company-1',
        pdf_file_key: null,
      };

      render(
        <table>
          <tbody>
            <PtsTableRow
              pt={pt as never}
              onDelete={jest.fn()}
              onPrint={jest.fn()}
              onSendEmail={jest.fn()}
              onDownloadPdf={jest.fn()}
              onPrepareApproval={jest.fn()}
              onApprove={jest.fn()}
              onReject={jest.fn()}
              onFinalize={jest.fn()}
              approvingId={null}
              rejectingId={null}
              finalizingId={null}
              approvalReviewLoadingId={null}
              approvalIssue={{
                code: 'PT_APPROVAL_BLOCKED',
                message: 'A PT não pode ser aprovada. Corrija as pendências listadas.',
                reasons: ['1 executante sem assinatura'],
              }}
              approvalReview={{
                readyForRelease: false,
                blockers: ['2 assinaturas pendentes'],
                unansweredChecklistItems: 0,
                adverseChecklistItems: 0,
                pendingSignatures: 2,
                hasRapidRiskBlocker: false,
                workerStatuses: [],
                warnings: [],
                rules: null,
              }}
              approvalChecklist={{
                reviewedReadiness: false,
                reviewedWorkers: false,
                confirmedRelease: false,
              }}
              onDismissApprovalIssue={jest.fn()}
              onDismissApprovalReview={jest.fn()}
              onUpdateApprovalChecklist={jest.fn()}
            />
          </tbody>
        </table>,
      );

      expect(screen.getByText(status)).toBeInTheDocument();
      expect(screen.queryByText('Aprovação bloqueada')).not.toBeInTheDocument();
      expect(screen.queryByText('2 assinaturas pendentes')).not.toBeInTheDocument();
      expect(screen.queryByText('1 executante sem assinatura')).not.toBeInTheDocument();
      expect(screen.queryByText('Bloqueada')).not.toBeInTheDocument();
    },
  );

  it('exibe badge PET, ação Prorrogar em PET aprovada e libera Emitir PDF final somente após Encerrada', () => {
    const onExtend = jest.fn();
    const onEmitGovernedPdf = jest.fn();
    const commonProps = {
      onDelete: jest.fn(),
      onPrint: jest.fn(),
      onSendEmail: jest.fn(),
      onDownloadPdf: jest.fn(),
      onPrepareApproval: jest.fn(),
      onApprove: jest.fn(),
      onReject: jest.fn(),
      onFinalize: jest.fn(),
      onExtend,
      onEmitGovernedPdf,
      approvingId: null,
      rejectingId: null,
      finalizingId: null,
      approvalReviewLoadingId: null,
      approvalChecklist: {
        reviewedReadiness: false,
        reviewedWorkers: false,
        confirmedRelease: false,
      },
      onDismissApprovalIssue: jest.fn(),
      onDismissApprovalReview: jest.fn(),
      onUpdateApprovalChecklist: jest.fn(),
    };

    const approvedPet = {
      id: 'pet-approved',
      numero: 'PET-100',
      titulo: 'Entrada em tanque TQ-01',
      status: 'Aprovada',
      espaco_confinado: true,
      data_hora_inicio: '2026-07-01T08:00:00.000Z',
      data_hora_fim: '2026-07-01T16:00:00.000Z',
      company_id: 'company-1',
    };

    const { rerender } = render(
      <table>
        <tbody>
          <PtsTableRow {...commonProps} pt={approvedPet as never} />
        </tbody>
      </table>,
    );

    expect(screen.getByText('PET')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Prorrogar/i }));
    expect(onExtend).toHaveBeenCalledWith('pet-approved');
    expect(
      screen.queryByRole('button', { name: 'Emitir PDF final governado' }),
    ).not.toBeInTheDocument();

    rerender(
      <table>
        <tbody>
          <PtsTableRow
            {...commonProps}
            pt={{ ...approvedPet, id: 'pet-closed', status: 'Encerrada' } as never}
          />
        </tbody>
      </table>,
    );

    expect(
      screen.queryByRole('button', { name: /Prorrogar/i }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Emitir PDF final governado' }),
    );
    expect(onEmitGovernedPdf).toHaveBeenCalledWith('pet-closed');
  });

  it('exibe link Controle do vigia apenas para vigias ou supervisores listados na PET', () => {
    const commonProps = {
      onDelete: jest.fn(),
      onPrint: jest.fn(),
      onSendEmail: jest.fn(),
      onDownloadPdf: jest.fn(),
      onPrepareApproval: jest.fn(),
      onApprove: jest.fn(),
      onReject: jest.fn(),
      onFinalize: jest.fn(),
      approvingId: null,
      rejectingId: null,
      finalizingId: null,
      approvalReviewLoadingId: null,
      approvalChecklist: {
        reviewedReadiness: false,
        reviewedWorkers: false,
        confirmedRelease: false,
      },
      onDismissApprovalIssue: jest.fn(),
      onDismissApprovalReview: jest.fn(),
      onUpdateApprovalChecklist: jest.fn(),
    };

    const petWithUserAsVigia = {
      id: 'pet-vigia-link',
      numero: 'PET-201',
      titulo: 'Limpeza de silo',
      status: 'Aprovada',
      espaco_confinado: true,
      data_hora_inicio: '2026-07-01T08:00:00.000Z',
      data_hora_fim: '2026-07-01T16:00:00.000Z',
      company_id: 'company-1',
      supervisores_entrada: [{ id: 'sup-99', nome: 'Outro Supervisor' }],
      vigias: [{ id: 'user-1', nome: 'Vigia Logado' }],
    };

    const { rerender } = render(
      <table>
        <tbody>
          <PtsTableRow {...commonProps} pt={petWithUserAsVigia as never} />
        </tbody>
      </table>,
    );

    const vigiaLink = screen.getByRole('link', { name: /Controle do vigia/i });
    expect(vigiaLink).toHaveAttribute('href', '/dashboard/pts/pet-vigia-link/vigia');

    // Usuário não listado não vê o botão
    rerender(
      <table>
        <tbody>
          <PtsTableRow
            {...commonProps}
            pt={{
              ...petWithUserAsVigia,
              vigias: [{ id: 'vig-99', nome: 'Outro Vigia' }],
            } as never}
          />
        </tbody>
      </table>,
    );
    expect(
      screen.queryByRole('link', { name: /Controle do vigia/i }),
    ).not.toBeInTheDocument();
  });
});
