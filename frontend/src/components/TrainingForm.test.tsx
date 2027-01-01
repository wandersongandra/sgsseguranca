import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { TrainingForm } from './TrainingForm';
import { signaturesService } from '@/services/signaturesService';
import { trainingsService } from '@/services/trainingsService';
import { companiesService } from '@/services/companiesService';
import { isAdminGeralAccount } from '@/lib/auth-session-state';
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
    replaceSignatures: jest.fn(),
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
  isAdminGeralAccount: jest.fn(() => false),
}));
jest.mock('./SignatureModal', () => ({
  SignatureModal: ({
    isOpen,
    onSave,
    onClose,
    userName,
  }: {
    isOpen: boolean;
    onSave: (data: string, type: string) => void;
    onClose: () => void;
    userName: string;
  }) =>
    isOpen ? (
      <div data-testid="signature-modal">
        <span>{userName}</span>
        <button
          type="button"
          onClick={() => {
            onSave('data:image/png;base64,MOCKSIG', 'drawn');
            onClose();
          }}
        >
          Confirmar assinatura mock
        </button>
      </div>
    ) : null,
}));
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
    jest.clearAllMocks();
    jest.mocked(isAdminGeralAccount).mockReturnValue(false);
    jest.mocked(companiesService.findAll).mockResolvedValue([]);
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

  it('abre e salva treinamento sem deslocar datas civis da API', async () => {
    mockAccess(false);
    jest.mocked(trainingsService.findOne).mockResolvedValue({
      id: 'training-1',
      nome: 'NR-35',
      data_conclusao: '2027-01-10T00:00:00.000Z',
      data_vencimento: '2028-01-10T00:00:00Z',
      user_id: 'user-1',
      company_id: 'company-1',
    });
    jest.mocked(trainingsService.update).mockResolvedValue({
      id: 'training-1',
      nome: 'NR-35',
      data_conclusao: '2027-01-10',
      data_vencimento: '2028-01-10',
      user_id: 'user-1',
      company_id: 'company-1',
    });

    render(<TrainingForm id="training-1" />);

    await waitFor(() => {
      expect(screen.getByLabelText('Data de Conclusão')).toHaveValue('2027-01-10');
      expect(screen.getByLabelText('Data de Vencimento')).toHaveValue('2028-01-10');
    });

    fireEvent.click(screen.getByRole('button', { name: /Salvar alterações/ }));

    await waitFor(() =>
      expect(trainingsService.update).toHaveBeenCalledWith(
        'training-1',
        expect.objectContaining({
          data_conclusao: '2027-01-10',
          data_vencimento: '2028-01-10',
        }),
      ),
    );
  });

  it('permite salvar novo treinamento sem assinatura', async () => {
    jest.mocked(trainingsService.findAllLookupUsers).mockResolvedValue([
      {
        id: 'worker-1',
        nome: 'João Operador',
        funcao: 'Operador',
        role: 'user',
        company_id: 'company-1',
      },
    ]);
    jest.mocked(trainingsService.create).mockResolvedValue({
      id: 'training-new-1',
      nome: 'NR-35 Trabalho em Altura',
      data_conclusao: '2026-12-10',
      data_vencimento: '2027-12-10',
      user_id: 'worker-1',
      company_id: 'company-1',
    });

    render(<TrainingForm />);

    await screen.findAllByRole('option', { name: /João Operador/ });
    fireEvent.change(screen.getByLabelText('Colaborador'), {
      target: { value: 'worker-1' },
    });
    fireEvent.change(screen.getByLabelText('Nome do Treinamento / NR'), {
      target: { value: 'NR-35 Trabalho em Altura' },
    });
    fireEvent.change(screen.getByLabelText('Data de Conclusão'), {
      target: { value: '2026-12-10' },
    });
    fireEvent.change(screen.getByLabelText('Data de Vencimento'), {
      target: { value: '2027-12-10' },
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Registrar treinamento/ }),
    );

    await waitFor(() =>
      expect(trainingsService.create).toHaveBeenCalledTimes(1),
    );
    expect(trainingsService.replaceSignatures).not.toHaveBeenCalled();
    expect(signaturesService.create).not.toHaveBeenCalled();
    expect(mockRouter.push).toHaveBeenCalledWith('/dashboard/trainings');
  });

  it('mantém o id após falha na assinatura e, no segundo clique, reenvia só a assinatura (exatamente um POST /trainings)', async () => {
    jest.mocked(trainingsService.findAllLookupUsers).mockResolvedValue([
      {
        id: 'worker-1',
        nome: 'João Operador',
        funcao: 'Operador',
        role: 'user',
        company_id: 'company-1',
      },
    ]);
    jest.mocked(trainingsService.create).mockResolvedValue({
      id: 'training-new-2',
      nome: 'NR-35 Trabalho em Altura',
      data_conclusao: '2026-12-10',
      data_vencimento: '2027-12-10',
      user_id: 'worker-1',
      company_id: 'company-1',
    });
    jest
      .mocked(trainingsService.replaceSignatures)
      .mockRejectedValueOnce(new Error('Falha temporária na assinatura'))
      .mockResolvedValueOnce({ entityId: 'training-new-2', replaced: 1 });

    render(<TrainingForm />);

    await screen.findAllByRole('option', { name: /João Operador/ });
    fireEvent.change(screen.getByLabelText('Colaborador'), {
      target: { value: 'worker-1' },
    });
    fireEvent.change(screen.getByLabelText('Nome do Treinamento / NR'), {
      target: { value: 'NR-35 Trabalho em Altura' },
    });
    fireEvent.change(screen.getByLabelText('Data de Conclusão'), {
      target: { value: '2026-12-10' },
    });
    fireEvent.change(screen.getByLabelText('Data de Vencimento'), {
      target: { value: '2027-12-10' },
    });

    // Captura assinatura do trabalhador
    fireEvent.click(
      screen.getByRole('button', { name: /Assinar colaborador|^Assinar$/i }),
    );
    fireEvent.click(screen.getByText('Confirmar assinatura mock'));

    // 1º clique: cria o treinamento e falha ao enviar assinatura
    fireEvent.click(
      screen.getByRole('button', { name: /Registrar treinamento/ }),
    );

    await waitFor(() =>
      expect(trainingsService.replaceSignatures).toHaveBeenCalledTimes(1),
    );
    expect(trainingsService.create).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).not.toHaveBeenCalled();

    // 2º clique: não chama POST /trainings nem PATCH, apenas tenta novamente a assinatura
    fireEvent.click(
      screen.getByRole('button', { name: /Tentar assinatura|Salvar alterações|Registrar treinamento/i }),
    );

    await waitFor(() =>
      expect(trainingsService.replaceSignatures).toHaveBeenCalledTimes(2),
    );
    expect(trainingsService.create).toHaveBeenCalledTimes(1);
    expect(trainingsService.update).not.toHaveBeenCalled();
    expect(signaturesService.create).not.toHaveBeenCalled();
    expect(trainingsService.replaceSignatures).toHaveBeenNthCalledWith(
      2,
      'training-new-2',
      [
        {
          user_id: 'worker-1',
          signature_data: 'data:image/png;base64,MOCKSIG',
          type: 'drawn',
        },
      ],
      'company-1',
    );
    expect(mockRouter.push).toHaveBeenCalledWith('/dashboard/trainings');
  });

  it('lista na tela os itens faltantes da NR-1 (1.7.1.1) vindos do backend', async () => {
    mockAccess(false);
    jest.mocked(trainingsService.findOne).mockResolvedValue({
      id: 'training-1',
      nome: 'NR-35',
      data_conclusao: '2026-01-10',
      data_vencimento: '2028-01-10',
      user_id: 'user-1',
      company_id: 'company-1',
      certificate_readiness: {
        eligibleForCertificate: false,
        missingFields: [
          'Conteúdo programático',
          'Local de realização',
          'Assinatura do responsável técnico',
        ],
        documentTitle: 'COMPROVANTE DE TREINAMENTO',
        notice:
          'Comprovante interno. Não substitui o certificado da NR-1 (1.7.1.1).',
      },
    });

    render(<TrainingForm id="training-1" />);

    expect(
      await screen.findByText('Assinatura do responsável técnico'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Comprovante interno — requisitos da NR-1/)).toBeInTheDocument();
    expect(screen.getAllByText('Conteúdo programático').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Local de realização').length).toBeGreaterThanOrEqual(1);
  });

  it('pede confirmação (confirm_signature_reset) quando o backend avisa que a edição invalida assinaturas', async () => {
    mockAccess(false);
    jest.mocked(trainingsService.findAllLookupUsers).mockResolvedValue([
      {
        id: 'user-1',
        nome: 'João Operador',
        funcao: 'Operador',
        role: 'user',
        company_id: 'company-1',
      },
    ]);
    jest
      .mocked(trainingsService.update)
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: {
            message: 'Treinamento assinado não pode ser alterado',
            error: {
              code: 'BadRequestException',
              details: {
                signatureResetReasons: ['nome_changed'],
              },
            },
          },
        },
      })
      .mockResolvedValueOnce({
        id: 'training-1',
        nome: 'NR-35 Revisada',
        data_conclusao: '2026-01-10',
        data_vencimento: '2028-01-10',
        user_id: 'user-1',
        company_id: 'company-1',
      });

    render(<TrainingForm id="training-1" />);

    await waitFor(() =>
      expect(screen.getByLabelText('Nome do Treinamento / NR')).toHaveValue(
        'NR-35',
      ),
    );
    fireEvent.change(screen.getByLabelText('Nome do Treinamento / NR'), {
      target: { value: 'NR-35 Revisada' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Salvar alterações/ }),
    );

    expect(await screen.findByText(/Resetar assinaturas/i)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /Remover assinaturas e salvar/i }),
    );

    await waitFor(() =>
      expect(trainingsService.update).toHaveBeenNthCalledWith(
        2,
        'training-1',
        expect.objectContaining({
          nome: 'NR-35 Revisada',
          confirm_signature_reset: true,
        }),
      ),
    );
    expect(mockRouter.push).toHaveBeenCalledWith('/dashboard/trainings');
  });

  it('após reset confirmado com assinatura armazenada, não chama replaceSignatures e avisa que assinaturas precisam ser coletadas novamente', async () => {
    mockAccess(false);
    jest.mocked(trainingsService.findAllLookupUsers).mockResolvedValue([
      {
        id: 'user-1',
        nome: 'João Operador',
        funcao: 'Operador',
        role: 'user',
        company_id: 'company-1',
      },
    ]);
    jest.mocked(signaturesService.findByDocument).mockResolvedValue([
      {
        id: 'sig-old-1',
        document_id: 'training-1',
        document_type: 'TRAINING',
        user_id: 'user-1',
        signature_data: 'data:image/png;base64,OLDIMAGE',
        type: 'drawn',
      },
    ]);
    jest
      .mocked(trainingsService.update)
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: {
            message: 'Treinamento assinado não pode ser alterado',
            error: {
              code: 'BadRequestException',
              details: { signatureResetReasons: ['nome_changed'] },
            },
          },
        },
      })
      .mockResolvedValueOnce({
        id: 'training-1',
        nome: 'NR-35 Alterada',
        data_conclusao: '2026-01-10',
        data_vencimento: '2028-01-10',
        user_id: 'user-1',
        company_id: 'company-1',
      });

    render(<TrainingForm id="training-1" />);

    await waitFor(() =>
      expect(screen.getByLabelText('Nome do Treinamento / NR')).toHaveValue(
        'NR-35',
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Assinar colaborador' })).toBeDisabled(),
    );

    fireEvent.change(screen.getByLabelText('Nome do Treinamento / NR'), {
      target: { value: 'NR-35 Alterada' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Salvar alterações/ }));

    expect(await screen.findByText(/Resetar assinaturas/i)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /Remover assinaturas e salvar/i }),
    );

    await waitFor(() =>
      expect(trainingsService.update).toHaveBeenCalledTimes(2),
    );
    expect(trainingsService.replaceSignatures).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(/coletad.*novamente/i),
    );
    expect(mockRouter.push).toHaveBeenCalledWith('/dashboard/trainings');
  });

  it('após reset confirmado, envia somente a assinatura recém-capturada de quem não tinha assinatura armazenada', async () => {
    mockAccess(false);
    jest.mocked(trainingsService.findAllLookupUsers).mockResolvedValue([
      {
        id: 'user-1',
        nome: 'João Operador',
        funcao: 'Operador',
        role: 'user',
        company_id: 'company-1',
      },
      {
        id: 'tech-1',
        nome: 'Eng. Responsável',
        funcao: 'Engenheiro SST',
        role: 'admin',
        company_id: 'company-1',
      },
    ]);
    jest.mocked(signaturesService.findByDocument).mockResolvedValue([
      {
        id: 'sig-old-1',
        document_id: 'training-1',
        document_type: 'TRAINING',
        user_id: 'user-1',
        signature_data: 'data:image/png;base64,OLDWORKER',
        type: 'drawn',
      },
    ]);
    jest
      .mocked(trainingsService.update)
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: {
            message: 'Treinamento assinado não pode ser alterado',
            error: {
              code: 'BadRequestException',
              details: { signatureResetReasons: ['responsavel_tecnico_id_changed'] },
            },
          },
        },
      })
      .mockResolvedValueOnce({
        id: 'training-1',
        nome: 'NR-35',
        data_conclusao: '2026-01-10',
        data_vencimento: '2028-01-10',
        user_id: 'user-1',
        responsavel_tecnico_id: 'tech-1',
        company_id: 'company-1',
      });
    jest.mocked(trainingsService.replaceSignatures).mockResolvedValueOnce({
      entityId: 'training-1',
      replaced: 1,
    });

    render(<TrainingForm id="training-1" />);

    await screen.findAllByRole('option', { name: /Eng\. Responsável/ });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Assinar colaborador' })).toBeDisabled(),
    );

    fireEvent.change(screen.getByLabelText('Responsável técnico'), {
      target: { value: 'tech-1' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Assinar responsável técnico' }),
    );
    fireEvent.click(screen.getByText('Confirmar assinatura mock'));

    fireEvent.click(screen.getByRole('button', { name: /Salvar alterações/ }));
    expect(await screen.findByText(/Resetar assinaturas/i)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /Remover assinaturas e salvar/i }),
    );

    await waitFor(() =>
      expect(trainingsService.replaceSignatures).toHaveBeenCalledTimes(1),
    );
    expect(trainingsService.replaceSignatures).toHaveBeenCalledWith(
      'training-1',
      [
        {
          user_id: 'tech-1',
          signature_data: 'data:image/png;base64,MOCKSIG',
          type: 'drawn',
        },
      ],
      'company-1',
    );
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(/coletad.*novamente/i),
    );
  });

  it('ADMIN_GERAL abre treinamento existente e salva sem perder responsável técnico, e trocar empresa manualmente ainda limpa pessoas', async () => {
    jest.mocked(isAdminGeralAccount).mockReturnValue(true);
    mockAccess(false);
    jest.mocked(companiesService.findAll).mockResolvedValue([
      { id: 'company-1', razao_social: 'Empresa Um', cnpj: '11.111.111/0001-11' } as never,
      { id: 'company-2', razao_social: 'Empresa Dois', cnpj: '22.222.222/0001-22' } as never,
    ]);
    jest.mocked(trainingsService.findOne).mockResolvedValue({
      id: 'training-1',
      nome: 'NR-35',
      data_conclusao: '2026-01-10',
      data_vencimento: '2028-01-10',
      user_id: 'user-1',
      responsavel_tecnico_id: 'tech-1',
      auditado_por_id: 'auditor-1',
      company_id: 'company-1',
    });
    jest.mocked(trainingsService.findAllLookupUsers).mockResolvedValue([
      {
        id: 'user-1',
        nome: 'João Operador',
        funcao: 'Operador',
        role: 'user',
        company_id: 'company-1',
      },
      {
        id: 'tech-1',
        nome: 'Eng. Responsável',
        funcao: 'Engenheiro SST',
        role: 'admin',
        company_id: 'company-1',
      },
      {
        id: 'auditor-1',
        nome: 'Maria Auditora',
        funcao: 'Auditora',
        role: 'manager',
        company_id: 'company-1',
      },
    ]);
    jest.mocked(trainingsService.update).mockResolvedValue({
      id: 'training-1',
      nome: 'NR-35',
      data_conclusao: '2026-01-10',
      data_vencimento: '2028-01-10',
      user_id: 'user-1',
      responsavel_tecnico_id: 'tech-1',
      auditado_por_id: 'auditor-1',
      company_id: 'company-1',
    });

    render(<TrainingForm id="training-1" />);

    await waitFor(() =>
      expect(screen.getByLabelText('Responsável técnico')).toHaveValue('tech-1'),
    );
    expect(screen.getByLabelText('Colaborador')).toHaveValue('user-1');
    expect(screen.getByLabelText('Auditado por')).toHaveValue('auditor-1');

    fireEvent.click(screen.getByRole('button', { name: /Salvar alterações/ }));
    await waitFor(() =>
      expect(trainingsService.update).toHaveBeenCalledWith(
        'training-1',
        expect.objectContaining({
          user_id: 'user-1',
          responsavel_tecnico_id: 'tech-1',
          auditado_por_id: 'auditor-1',
        }),
      ),
    );

    // Trocar a empresa manualmente ainda deve limpar os três campos de pessoa
    fireEvent.change(screen.getByLabelText('Empresa'), {
      target: { value: 'company-2' },
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Colaborador')).toHaveValue('');
      expect(screen.getByLabelText('Responsável técnico')).toHaveValue('');
      expect(screen.getByLabelText('Auditado por')).toHaveValue('');
    });
  });

  it('quando a lista de pessoas chega depois do treinamento, os três selects exibem os nomes salvos', async () => {
    mockAccess(false);
    jest.mocked(trainingsService.findOne).mockResolvedValue({
      id: 'training-1',
      nome: 'NR-35',
      data_conclusao: '2026-01-10',
      data_vencimento: '2028-01-10',
      user_id: 'user-1',
      responsavel_tecnico_id: 'tech-1',
      auditado_por_id: 'auditor-1',
      company_id: 'company-1',
    });

    let resolveUsers!: (
      value: Awaited<ReturnType<typeof trainingsService.findAllLookupUsers>>,
    ) => void;
    jest.mocked(trainingsService.findAllLookupUsers).mockReturnValue(
      new Promise((resolve) => {
        resolveUsers = resolve;
      }),
    );

    render(<TrainingForm id="training-1" />);

    await waitFor(() =>
      expect(screen.getByLabelText('Nome do Treinamento / NR')).toHaveValue(
        'NR-35',
      ),
    );

    resolveUsers([
      {
        id: 'user-1',
        nome: 'João Operador',
        funcao: 'Operador',
        role: 'user',
        company_id: 'company-1',
      },
      {
        id: 'tech-1',
        nome: 'Eng. Responsável',
        funcao: 'Engenheiro SST',
        role: 'admin',
        company_id: 'company-1',
      },
      {
        id: 'auditor-1',
        nome: 'Maria Auditora',
        funcao: 'Auditora',
        role: 'manager',
        company_id: 'company-1',
      },
    ]);

    await waitFor(() => {
      expect(screen.getByLabelText('Colaborador')).toHaveValue('user-1');
      expect(screen.getByLabelText('Responsável técnico')).toHaveValue('tech-1');
      expect(screen.getByLabelText('Auditado por')).toHaveValue('auditor-1');
    });
  });

  it('lê motivos de reset somente de error.details (ignora chave de topo)', async () => {
    mockAccess(false);
    jest.mocked(trainingsService.findAllLookupUsers).mockResolvedValue([
      {
        id: 'user-1',
        nome: 'João Operador',
        funcao: 'Operador',
        role: 'user',
        company_id: 'company-1',
      },
    ]);
    jest.mocked(trainingsService.update).mockRejectedValueOnce({
      response: {
        status: 400,
        data: {
          message: 'Erro genérico',
          signatureResetReasons: ['nome_changed'],
        },
      },
    });

    render(<TrainingForm id="training-1" />);

    await waitFor(() =>
      expect(screen.getByLabelText('Nome do Treinamento / NR')).toHaveValue(
        'NR-35',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: /Salvar alterações/ }));

    await waitFor(() => expect(trainingsService.update).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Resetar assinaturas/i)).toBeNull();
  });
});
