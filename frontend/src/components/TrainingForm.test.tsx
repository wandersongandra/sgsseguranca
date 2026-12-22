import { render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { TrainingForm } from './TrainingForm';
import { signaturesService } from '@/services/signaturesService';
import { trainingsService } from '@/services/trainingsService';
import { sessionStore } from '@/lib/sessionStore';

// Estável entre renders: o efeito de carga depende do objeto do router.
const mockRouter = { push: jest.fn(), refresh: jest.fn() };

jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
jest.mock('@/services/trainingsService', () => ({
  trainingsService: {
    findOne: jest.fn(),
    getPdfAccess: jest.fn(),
    findAllLookupUsers: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
}));
jest.mock('@/services/signaturesService', () => ({
  signaturesService: { findByDocument: jest.fn(), create: jest.fn() },
}));
jest.mock('@/services/companiesService', () => ({
  companiesService: { findAll: jest.fn() },
}));
jest.mock('@/lib/sessionStore', () => ({ sessionStore: { get: jest.fn() } }));
jest.mock('@/lib/auth-session-state', () => ({
  isAdminGeralAccount: () => false,
}));
jest.mock('./SignatureModal', () => ({ SignatureModal: () => null }));
jest.mock('sonner', () => ({
  toast: { error: jest.fn(), success: jest.fn(), warning: jest.fn() },
}));

const mockAccess = (hasFinalPdf: boolean) =>
  jest
    .mocked(trainingsService.getPdfAccess)
    .mockResolvedValue({ hasFinalPdf } as Awaited<
      ReturnType<typeof trainingsService.getPdfAccess>
    >);

describe('TrainingForm em edição', () => {
  beforeEach(() => {
    jest.mocked(sessionStore.get).mockReturnValue({
      companyId: 'company-1',
    } as ReturnType<typeof sessionStore.get>);
    jest.mocked(trainingsService.findOne).mockResolvedValue({
      id: 'training-1',
      nome: 'NR-35',
      data_conclusao: '2026-01-10',
      data_vencimento: '2028-01-10',
      user_id: 'user-1',
      company_id: 'company-1',
    });
    jest.mocked(trainingsService.findAllLookupUsers).mockResolvedValue([]);
    jest.mocked(signaturesService.findByDocument).mockResolvedValue([]);
  });

  it('nasce marcado para bloquear a operação quando vencido', async () => {
    render(<TrainingForm />);

    expect(
      await screen.findByLabelText('Bloqueia operação quando vencido'),
    ).toBeChecked();
  });

  it('respeita o registro que não bloqueia a operação', async () => {
    mockAccess(false);
    jest.mocked(trainingsService.findOne).mockResolvedValue({
      id: 'training-1',
      nome: 'NR-35',
      data_conclusao: '2026-01-10',
      data_vencimento: '2028-01-10',
      user_id: 'user-1',
      company_id: 'company-1',
      bloqueia_operacao_quando_vencido: false,
    });

    render(<TrainingForm id="training-1" />);

    await waitFor(() =>
      expect(screen.getByLabelText('Nome do Treinamento / NR')).toHaveValue(
        'NR-35',
      ),
    );
    expect(
      screen.getByLabelText('Bloqueia operação quando vencido'),
    ).not.toBeChecked();
  });

  it('abre o treinamento de titular excluído pela LGPD, sem a imagem da assinatura', async () => {
    mockAccess(false);
    const signatures = Promise.resolve([
      {
        document_id: 'training-1',
        document_type: 'TRAINING',
        user_id: 'user-1',
        signature_data: null,
        type: 'drawn',
      },
    ]);
    jest.mocked(signaturesService.findByDocument).mockReturnValue(signatures);

    render(<TrainingForm id="training-1" />);

    await waitFor(() =>
      expect(screen.getByLabelText('Nome do Treinamento / NR')).toHaveValue(
        'NR-35',
      ),
    );
    await signatures;
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('trava a edição e orienta a renovação quando o certificado já foi emitido', async () => {
    mockAccess(true);

    render(<TrainingForm id="training-1" />);

    expect(
      await screen.findByText(/Certificado final emitido/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Registrar renovação' }),
    ).toHaveAttribute('href', '/dashboard/trainings/new');
    expect(screen.getByLabelText('Nome do Treinamento / NR')).toBeDisabled();
    expect(screen.getByLabelText('Notas da auditoria')).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /Salvar alterações/ }),
    ).toBeDisabled();
  });

  it('mantém o formulário editável enquanto não há certificado', async () => {
    mockAccess(false);

    render(<TrainingForm id="training-1" />);

    await waitFor(() =>
      expect(screen.getByLabelText('Nome do Treinamento / NR')).toHaveValue(
        'NR-35',
      ),
    );
    expect(screen.queryByText(/Certificado final emitido/)).toBeNull();
    expect(screen.getByLabelText('Nome do Treinamento / NR')).toBeEnabled();
    expect(
      screen.getByRole('button', { name: /Salvar alterações/ }),
    ).toBeEnabled();
  });
});
