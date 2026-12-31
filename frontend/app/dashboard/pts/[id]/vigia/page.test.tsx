import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PetVigiaPage from './page';
import { Permission } from '@/lib/permissions';
import { ptsService } from '@/services/ptsService';
import { toast } from 'sonner';

const mockUseParams = jest.fn(() => ({ id: 'pet-1' }));
const mockUseAuth = jest.fn();

jest.mock('next/navigation', () => ({
  useParams: () => mockUseParams(),
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

jest.mock('@/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

jest.mock('@/services/ptsService', () => ({
  ptsService: {
    getAccessLog: jest.fn(),
    getApprovalRules: jest.fn(),
    recordAccess: jest.fn(),
    appendAtmosphericReading: jest.fn(),
  },
}));

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}));

function buildSnapshot(overrides?: {
  headcount?: number;
  operacao_status?: 'aberta' | 'parada' | 'abandono';
  acessos?: unknown[];
  status?: string;
  pdf_file_key?: string | null;
}) {
  const headcount = overrides?.headcount ?? 1;
  const operacao_status = overrides?.operacao_status ?? 'aberta';
  return {
    pt: {
      id: 'pet-1',
      numero: 'PET-2026-015',
      titulo: 'Inspeção no tanque TQ-02',
      status: overrides?.status ?? 'Aprovada',
      espaco_confinado: true,
      identificacao_espaco_confinado: 'Tanque decantador TQ-02',
      objetivo_entrada: 'Inspeção interna',
      data_hora_inicio: '2026-12-29T12:00:00.000Z',
      data_hora_fim: '2026-12-29T20:00:00.000Z',
      pdf_file_key: overrides?.pdf_file_key ?? null,
      supervisores_entrada: [
        { id: 'sup-1', nome: 'Carlos Supervisor', funcao: 'Engenheiro SST' },
      ],
      vigias: [{ id: 'vig-1', nome: 'Bruno Vigia', funcao: 'TST' }],
      executantes: [
        { id: 'exec-1', nome: 'João Caldeireiro', funcao: 'Caldeireiro' },
        { id: 'exec-2', nome: 'Maria Soldadora', funcao: 'Soldadora' },
      ],
      medicoes_atmosfericas: [
        {
          id: 'm1',
          tipo: 'inicial',
          hora: '08:40',
          oxigenio: 20.9,
          inflamaveis_lel: 0,
          co: 0,
          h2s: 0,
          instrumento: 'MX6',
          calibracao_valida_ate: '2027-06-01',
          responsavel: 'Carlos Supervisor',
          registrado_em: '2026-12-29T11:40:00.000Z',
        },
      ],
    },
    acessos: overrides?.acessos ?? [
      {
        id: 'acc-1',
        pt_id: 'pet-1',
        tipo: 'entrada',
        executante_id: 'exec-1',
        executante: { id: 'exec-1', nome: 'João Caldeireiro', funcao: 'Caldeireiro' },
        registrado_por_id: 'vig-1',
        registrado_por: { id: 'vig-1', nome: 'Bruno Vigia', funcao: 'TST' },
        observacao: 'Com multigás',
        registrado_em: '2026-12-29T12:05:00.000Z',
      },
    ],
    resumo: {
      operacao_status,
      headcount,
      dentro:
        headcount > 0
          ? [
              {
                executante_id: 'exec-1',
                nome: 'João Caldeireiro',
                funcao: 'Caldeireiro',
                entrada_em: '2026-12-29T12:05:00.000Z',
                ultimo_acesso_id: 'acc-1',
              },
            ]
          : [],
      intervalos_parada_retomada: [],
      prefill_extension: {
        intervalos_parada_retomada: '',
        continuidade_e_substituicoes: '',
      },
    },
  };
}

describe('PetVigiaPage (/dashboard/pts/[id]/vigia)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseParams.mockReturnValue({ id: 'pet-1' });
    mockUseAuth.mockReturnValue({
      user: { id: 'vig-1', nome: 'Bruno Vigia' },
      hasPermission: (perm: string) => perm === Permission.CAN_VIEW_PT,
    });
    (ptsService.getApprovalRules as jest.Mock).mockResolvedValue({
      petJornadaHoras: 8,
      petValidadeMedicaoInicialMinutos: 30,
      petO2MinPercent: 19.5,
      petO2MaxPercent: 23,
      petMaxLelPercent: 10,
      petMaxCoPpm: 39,
      petMaxH2sPpm: 8,
    });
  });

  it('bloqueia acesso quando usuário não tem Permission.CAN_VIEW_PT', () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'vig-1', nome: 'Bruno Vigia' },
      hasPermission: () => false,
    });

    render(<PetVigiaPage />);
    expect(screen.getByText(/Acesso restrito/i)).toBeInTheDocument();
    expect(ptsService.getAccessLog).not.toHaveBeenCalled();
  });

  it('exibe resumo da PET, contagem de trabalhadores dentro e dispara entrada/saída online', async () => {
    (ptsService.getAccessLog as jest.Mock).mockResolvedValue(buildSnapshot({ headcount: 1 }));
    (ptsService.recordAccess as jest.Mock).mockResolvedValue(
      buildSnapshot({
        headcount: 0,
        acessos: [
          {
            id: 'acc-1',
            pt_id: 'pet-1',
            tipo: 'entrada',
            executante_id: 'exec-1',
            executante: { id: 'exec-1', nome: 'João Caldeireiro', funcao: 'Caldeireiro' },
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno Vigia', funcao: 'TST' },
            registrado_em: '2026-12-29T12:05:00.000Z',
          },
          {
            id: 'acc-2',
            pt_id: 'pet-1',
            tipo: 'saida',
            executante_id: 'exec-1',
            executante: { id: 'exec-1', nome: 'João Caldeireiro', funcao: 'Caldeireiro' },
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno Vigia', funcao: 'TST' },
            registrado_em: '2026-12-29T14:00:00.000Z',
          },
        ],
      }),
    );

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(screen.getByText(/PET-2026-015/)).toBeInTheDocument();
    });
    expect(screen.getByText(/Tanque decantador TQ-02/)).toBeInTheDocument();
    expect(screen.getByTestId('pet-vigia-headcount')).toHaveTextContent('1');

    // João está dentro -> botão Registrar saída; Maria está fora -> botão Registrar entrada
    fireEvent.click(
      screen.getByRole('button', { name: /Registrar saída de João Caldeireiro/i }),
    );
    await waitFor(() => {
      expect(ptsService.recordAccess).toHaveBeenCalledWith('pet-1', {
        tipo: 'saida',
        executante_id: 'exec-1',
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('pet-vigia-headcount')).toHaveTextContent('0');
    });
  });

  it('exige confirmação com motivo para parada/abandono e exibe erro claro sem gravar localmente quando offline', async () => {
    (ptsService.getAccessLog as jest.Mock).mockResolvedValue(buildSnapshot({ headcount: 1 }));
    (ptsService.recordAccess as jest.Mock).mockRejectedValue({
      code: 'ERR_NETWORK',
      message: 'Sem conexão com o servidor.',
    });

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Registrar parada' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Registrar parada' }));
    // Tenta confirmar sem motivo
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar registro' }));
    expect(ptsService.recordAccess).not.toHaveBeenCalled();

    const reasonInput = screen.getByLabelText(/Motivo/i);
    fireEvent.change(reasonInput, { target: { value: 'Intervalo de almoço' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar registro' }));

    await waitFor(() => {
      expect(ptsService.recordAccess).toHaveBeenCalledWith('pet-1', {
        tipo: 'parada',
        motivo: 'Intervalo de almoço',
      });
    });
    expect(toast.error).toHaveBeenCalled();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      /Sem resposta do servidor: não foi possível confirmar o registro/i,
    );
    expect(alert).toHaveTextContent(/confira o histórico/i);
    expect(alert).toHaveTextContent(/horário real/i);
    expect(alert).not.toHaveTextContent(/Nada foi salvo/i);
    // Headcount não é alterado localmente quando falha
    expect(screen.getByTestId('pet-vigia-headcount')).toHaveTextContent('1');
  });

  it('informa que a tela exige conexão quando o primeiro carregamento falha por rede', async () => {
    (ptsService.getAccessLog as jest.Mock).mockRejectedValueOnce({
      code: 'ERR_NETWORK',
    });

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(
        screen.getByText(/Sem conexão com o servidor\. O controle do vigia exige conexão ativa para carregar os dados da PET\./i),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/confira o histórico/i)).not.toBeInTheDocument();
  });

  it('não exibe erro de tela como problema de conexão ao registrar evento', async () => {
    (ptsService.getAccessLog as jest.Mock).mockResolvedValue(buildSnapshot({ headcount: 0 }));
    (ptsService.recordAccess as jest.Mock).mockRejectedValueOnce(
      new TypeError('Cannot read properties of undefined'),
    );

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Registrar entrada de João Caldeireiro/i }),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Registrar entrada de João Caldeireiro/i }),
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /erro inesperado na tela/i,
      );
    });
    expect(screen.getByRole('alert')).not.toHaveTextContent(
      /conexão|Sem resposta|Nada foi salvo/i,
    );
  });

  it('exibe orientação sem botão de retomada/correção durante abandono e mostra leituras em tabela somente leitura', async () => {
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query === '(min-width: 768px)',
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));

    (ptsService.getAccessLog as jest.Mock).mockResolvedValue(
      buildSnapshot({
        headcount: 1,
        operacao_status: 'abandono',
        acessos: [
          {
            id: 'acc-1',
            pt_id: 'pet-1',
            tipo: 'entrada',
            executante_id: 'exec-1',
            executante: { id: 'exec-1', nome: 'João Caldeireiro', funcao: 'Caldeireiro' },
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno Vigia', funcao: 'TST' },
            registrado_em: '2026-12-29T12:05:00.000Z',
          },
          {
            id: 'acc-2',
            pt_id: 'pet-1',
            tipo: 'abandono',
            motivo: 'Alarme de gás',
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno Vigia', funcao: 'TST' },
            registrado_em: '2026-12-29T12:30:00.000Z',
          },
        ],
      }),
    );

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(screen.getByText(/Evacuação ordenada em andamento/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Registrar retomada' })).not.toBeInTheDocument();
    expect(screen.getAllByText(/não pode ser retomada/i)).toHaveLength(1);
    expect(screen.getByTestId('pet-vigia-updated-at')).toHaveTextContent(/Atualizado às \d{2}:\d{2}:\d{2}/);

    // Somente a entrada pode ter botão Corrigir; o abandono nunca pode ser anulado
    expect(screen.getAllByRole('button', { name: 'Corrigir' })).toHaveLength(1);

    // Leituras registradas em tabela somente leitura com LIE (%) e vírgula decimal
    const readingsTable = screen.getByLabelText('Medições atmosféricas registradas');
    expect(readingsTable).toHaveTextContent('LIE (%)');
    expect(readingsTable).toHaveTextContent('20,9');
    expect(readingsTable).toHaveTextContent('Conforme');
    expect(readingsTable.querySelectorAll('input, select')).toHaveLength(0);
  });

  it('mantém a orientação de abandono uma única vez no banner quando todos já saíram', async () => {
    (ptsService.getAccessLog as jest.Mock).mockResolvedValue(
      buildSnapshot({
        headcount: 0,
        operacao_status: 'abandono',
        acessos: [
          {
            id: 'acc-1',
            pt_id: 'pet-1',
            tipo: 'abandono',
            motivo: 'Alarme de gás',
            registrado_por_id: 'vig-1',
            registrado_por: { id: 'vig-1', nome: 'Bruno Vigia', funcao: 'TST' },
            registrado_em: '2026-12-29T12:30:00.000Z',
          },
        ],
      }),
    );

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(screen.getByText('Ordem de abandono registrada')).toBeInTheDocument();
    });
    expect(screen.getAllByText(/não pode ser retomada/i)).toHaveLength(1);
  });

  it('mantém supervisor não listado como vigia em modo leitura com orientação NR-33 33.3.3 g e onde lançar medições', async () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'sup-1', nome: 'Carlos Supervisor' },
      hasPermission: (perm: string) => perm === Permission.CAN_VIEW_PT,
    });
    (ptsService.getAccessLog as jest.Mock).mockResolvedValue(
      buildSnapshot({ headcount: 1, status: 'Aprovada', pdf_file_key: null }),
    );

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(screen.getByText(/NR-33 33\.3\.3 g/i)).toBeInTheDocument();
    });
    expect(
      screen.queryByText('As medições desta PT não aceitam mais alterações.'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Supervisores de entrada listados podem registrar novas medições abrindo a PET em "Ver PET" \(seção Medições Atmosféricas\)\./i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Registrar saída de João Caldeireiro/i }),
    ).toBeDisabled();
  });

  it('exibe aviso padrão de medições bloqueadas quando a PET está encerrada', async () => {
    (ptsService.getAccessLog as jest.Mock).mockResolvedValue(
      buildSnapshot({ headcount: 0, status: 'Encerrada' }),
    );

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(
        screen.getByText('As medições desta PT não aceitam mais alterações.'),
      ).toBeInTheDocument();
    });
  });

  it('mantém o último snapshot com aviso de contagem desatualizada quando refresh falha após carregar e descarta resposta fora de ordem', async () => {
    let resolveStaleRefresh!: (value: unknown) => void;
    const staleRefreshPromise = new Promise((resolve) => {
      resolveStaleRefresh = resolve;
    });

    (ptsService.getAccessLog as jest.Mock)
      .mockResolvedValueOnce(buildSnapshot({ headcount: 0 }))
      .mockReturnValueOnce(staleRefreshPromise)
      .mockRejectedValueOnce({ code: 'ERR_NETWORK' });

    (ptsService.recordAccess as jest.Mock).mockResolvedValueOnce(
      buildSnapshot({ headcount: 1 }),
    );

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(screen.getByTestId('pet-vigia-headcount')).toHaveTextContent('0');
    });

    // Inicia refresh silencioso antigo via focus antes de registrar entrada
    fireEvent.focus(window);
    fireEvent.click(
      screen.getByRole('button', { name: /Registrar entrada de João Caldeireiro/i }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('pet-vigia-headcount')).toHaveTextContent('1');
    });

    // Resposta antiga resolve depois -> NÃO pode regredir headcount para 0
    resolveStaleRefresh(buildSnapshot({ headcount: 0 }));
    await Promise.resolve();
    expect(screen.getByTestId('pet-vigia-headcount')).toHaveTextContent('1');

    // Novo refresh falha -> mantém o console e mostra aviso de contagem desatualizada
    fireEvent.focus(window);
    await waitFor(() => {
      expect(screen.getByTestId('pet-vigia-stale-warning')).toHaveTextContent(
        /Sem conexão: a contagem pode estar desatualizada/i,
      );
    });
    expect(screen.getByTestId('pet-vigia-headcount')).toHaveTextContent('1');
  });

  it('recarrega automaticamente o snapshot quando o servidor retorna conflito (409/400) por ação de outro registrador', async () => {
    (ptsService.getAccessLog as jest.Mock)
      .mockResolvedValueOnce(buildSnapshot({ headcount: 0 }))
      .mockResolvedValueOnce(buildSnapshot({ headcount: 1 }));
    (ptsService.recordAccess as jest.Mock).mockRejectedValueOnce({
      response: {
        status: 400,
        data: {
          message:
            'Este trabalhador autorizado já possui entrada registrada e ainda não saiu.',
        },
      },
    });

    render(<PetVigiaPage />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Registrar entrada de João Caldeireiro/i }),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Registrar entrada de João Caldeireiro/i }),
    );

    await waitFor(() => {
      expect(ptsService.getAccessLog).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.getByTestId('pet-vigia-headcount')).toHaveTextContent('1');
    });
  });
});
