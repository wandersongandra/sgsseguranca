import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import MedicalExamsPage from './page';
import {
  medicalExamsService,
  type MedicalExam,
} from '@/services/medicalExamsService';
import { sessionStore } from '@/lib/sessionStore';
import { selectedTenantStore } from '@/lib/selectedTenantStore';

jest.mock('@/services/medicalExamsService', () => ({
  TIPO_EXAME_LABEL: {
    admissional: 'Admissional',
    periodico: 'Periódico',
    retorno: 'Retorno ao Trabalho',
    demissional: 'Demissional',
    mudanca_funcao: 'Mudança de Função',
  },
  RESULTADO_LABEL: {
    apto: 'Apto',
    inapto: 'Inapto',
    apto_com_restricoes: 'Apto c/ Restrições',
  },
  EXPOSICAO_ANEXO_V_LABEL: {
    nenhuma: 'Nenhuma',
    substancia_quimica_cancerigena:
      'Substância química cancerígena (guarda de 40 anos)',
    radiacao_ionizante: 'Radiação ionizante (guarda de 30 anos)',
  },
  medicalExamsService: {
    findPaginated: jest.fn(),
    getExpirySummary: jest.fn(),
    findAllLookupUsers: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
  },
}));

jest.mock('@/lib/download-excel', () => ({
  downloadExcel: jest.fn(),
}));

describe('MedicalExamsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    selectedTenantStore.clear();
    sessionStore.set({
      userId: 'user-1',
      companyId: 'company-1',
      user: {
        id: 'user-1',
        companyId: 'company-1',
        isAdminGeral: false,
      },
    });
    jest.mocked(medicalExamsService.getExpirySummary).mockResolvedValue({
      total: 1,
      expired: 0,
      expiringSoon: 0,
      valid: 1,
    });
    jest.mocked(medicalExamsService.findAllLookupUsers).mockResolvedValue([
      {
        id: 'worker-1',
        nome: 'Carlos Silva',
        funcao: 'Operador',
        role: 'user',
        company_id: 'company-1',
      },
    ]);
    jest.mocked(medicalExamsService.findPaginated).mockResolvedValue({
      data: [
        {
          id: 'exam-1',
          tipo_exame: 'periodico',
          resultado: 'apto',
          exposicao_anexo_v: 'radiacao_ionizante',
          data_realizacao: '2026-03-01',
          data_vencimento: '2027-03-01',
          medico_responsavel: 'Dra. Helena',
          crm_medico: 'CRM/SP 1234',
          observacoes: 'Sem restrições',
          user_id: 'worker-1',
          company_id: 'company-1',
          user: { id: 'worker-1', nome: 'Carlos Silva' },
          created_at: '2026-03-01T00:00:00.000Z',
          updated_at: '2026-03-01T00:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      lastPage: 1,
    });
  });

  it('renderiza a exposição do Anexo V da NR-7 na listagem, no formulário e no detalhe do exame', async () => {
    jest.mocked(medicalExamsService.findOne).mockResolvedValue({
      id: 'exam-1',
      tipo_exame: 'periodico',
      resultado: 'apto',
      exposicao_anexo_v: 'radiacao_ionizante',
      data_realizacao: '2026-03-01',
      data_vencimento: '2027-03-01',
      medico_responsavel: 'Dra. Helena',
      crm_medico: 'CRM/SP 1234',
      observacoes: 'Sem restrições',
      user_id: 'worker-1',
      company_id: 'company-1',
      user: { id: 'worker-1', nome: 'Carlos Silva' },
      created_at: '2026-03-01T00:00:00.000Z',
      updated_at: '2026-03-01T00:00:00.000Z',
    });

    render(<MedicalExamsPage />);

    expect(await screen.findAllByText('Carlos Silva')).not.toHaveLength(0);
    expect(
      screen.getAllByText('Radiação ionizante (guarda de 30 anos)'),
    ).not.toHaveLength(0);

    const [detailsButton] = screen.getAllByTitle('Detalhes do exame');
    if (!detailsButton) {
      throw new Error('Botão de detalhes do exame não encontrado');
    }
    fireEvent.click(detailsButton);
    expect(
      await screen.findByText('Detalhes do exame médico'),
    ).toBeInTheDocument();
    expect(medicalExamsService.findOne).toHaveBeenCalledWith(
      'exam-1',
      'company-1',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    fireEvent.click(screen.getByRole('button', { name: /Registrar exame/i }));

    const select = await screen.findByLabelText('Exposição do Anexo V da NR-7');
    expect(select).toHaveValue('nenhuma');
    const options = Array.from(select.querySelectorAll('option')).map(
      (o) => o.textContent,
    );
    expect(options).toEqual([
      'Nenhuma',
      'Substância química cancerígena (guarda de 40 anos)',
      'Radiação ionizante (guarda de 30 anos)',
    ]);

    jest.mocked(medicalExamsService.create).mockResolvedValue({
      id: 'exam-2',
      tipo_exame: 'periodico',
      resultado: 'apto',
      exposicao_anexo_v: 'substancia_quimica_cancerigena',
      data_realizacao: '2026-04-01',
      data_vencimento: null,
      medico_responsavel: null,
      crm_medico: null,
      observacoes: null,
      user_id: 'worker-1',
      company_id: 'company-1',
      created_at: '2026-04-01T00:00:00.000Z',
      updated_at: '2026-04-01T00:00:00.000Z',
    });

    await waitFor(() =>
      expect(screen.getByLabelText('Funcionário do exame médico')).not.toBeDisabled(),
    );
    fireEvent.change(screen.getByLabelText('Funcionário do exame médico'), {
      target: { value: 'worker-1' },
    });
    fireEvent.change(screen.getByLabelText('Data de realização do exame'), {
      target: { value: '2026-04-01' },
    });
    fireEvent.change(select, {
      target: { value: 'substancia_quimica_cancerigena' },
    });
    const submitButton = screen
      .getAllByRole('button', { name: 'Registrar exame' })
      .at(-1);
    if (!submitButton) {
      throw new Error('Botão de envio não encontrado');
    }
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(medicalExamsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'worker-1',
          data_realizacao: '2026-04-01',
          exposicao_anexo_v: 'substancia_quimica_cancerigena',
        }),
        'company-1',
      );
    });
  });

  it('não reabre o modal de detalhes se a requisição terminar depois do fechamento', async () => {
    let resolvePending!: (exam: MedicalExam) => void;
    jest.mocked(medicalExamsService.findOne).mockImplementationOnce(
      () =>
        new Promise<MedicalExam>((resolve) => {
          resolvePending = resolve;
        }),
    );

    render(<MedicalExamsPage />);
    expect(await screen.findAllByText('Carlos Silva')).not.toHaveLength(0);

    const [detailsButton] = screen.getAllByTitle('Detalhes do exame');
    if (!detailsButton) {
      throw new Error('Botão de detalhes do exame não encontrado');
    }
    fireEvent.click(detailsButton);
    expect(
      await screen.findByText('Detalhes do exame médico'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => {
      expect(
        screen.queryByText('Detalhes do exame médico'),
      ).not.toBeInTheDocument();
    });

    await act(async () => {
      resolvePending({
        id: 'exam-1',
        tipo_exame: 'periodico',
        resultado: 'apto',
        exposicao_anexo_v: 'radiacao_ionizante',
        data_realizacao: '2026-03-01',
        data_vencimento: '2027-03-01',
        medico_responsavel: 'Dra. Helena',
        crm_medico: 'CRM/SP 1234',
        observacoes: 'Resposta tardia após fechar',
        user_id: 'worker-1',
        company_id: 'company-1',
        user: { id: 'worker-1', nome: 'Carlos Silva' },
        created_at: '2026-03-01T00:00:00.000Z',
        updated_at: '2026-03-01T00:00:00.000Z',
      });
    });

    expect(
      screen.queryByText('Detalhes do exame médico'),
    ).not.toBeInTheDocument();
  });

  it('ignora resposta obsoleta ao trocar de exame antes de a primeira requisição concluir', async () => {
    const examOne: MedicalExam = {
      id: 'exam-1',
      tipo_exame: 'periodico',
      resultado: 'apto',
      exposicao_anexo_v: 'nenhuma',
      data_realizacao: '2026-03-01',
      data_vencimento: '2027-03-01',
      medico_responsavel: 'Dra. Helena',
      crm_medico: 'CRM/SP 1234',
      observacoes: 'Observação obsoleta do Carlos',
      user_id: 'worker-1',
      company_id: 'company-1',
      user: { id: 'worker-1', nome: 'Carlos Silva' },
      created_at: '2026-03-01T00:00:00.000Z',
      updated_at: '2026-03-01T00:00:00.000Z',
    };
    const examTwo: MedicalExam = {
      id: 'exam-2',
      tipo_exame: 'admissional',
      resultado: 'apto',
      exposicao_anexo_v: 'radiacao_ionizante',
      data_realizacao: '2026-03-10',
      data_vencimento: '2027-03-10',
      medico_responsavel: 'Dr. Marcos',
      crm_medico: 'CRM/SP 5678',
      observacoes: 'Observação atual da Maria',
      user_id: 'worker-2',
      company_id: 'company-1',
      user: { id: 'worker-2', nome: 'Maria Oliveira' },
      created_at: '2026-03-10T00:00:00.000Z',
      updated_at: '2026-03-10T00:00:00.000Z',
    };

    jest.mocked(medicalExamsService.findPaginated).mockResolvedValueOnce({
      data: [
        { ...examOne, observacoes: 'Resumo Carlos' },
        { ...examTwo, observacoes: 'Resumo Maria' },
      ],
      total: 2,
      page: 1,
      lastPage: 1,
    });

    let resolveFirst!: (exam: MedicalExam) => void;
    let resolveSecond!: (exam: MedicalExam) => void;
    jest
      .mocked(medicalExamsService.findOne)
      .mockImplementationOnce(
        () =>
          new Promise<MedicalExam>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<MedicalExam>((resolve) => {
            resolveSecond = resolve;
          }),
      );

    render(<MedicalExamsPage />);
    expect(await screen.findAllByText('Maria Oliveira')).not.toHaveLength(0);

    const rowOne = screen
      .getAllByText('Carlos Silva')
      .map((el) => el.closest('tr, article'))
      .find((el): el is HTMLElement => el !== null);
    const rowTwo = screen
      .getAllByText('Maria Oliveira')
      .map((el) => el.closest('tr, article'))
      .find((el): el is HTMLElement => el !== null);
    if (!rowOne || !rowTwo) {
      throw new Error('Linhas da tabela de exames não encontradas');
    }

    const detailsButtonOne = within(rowOne).getByTitle('Detalhes do exame');
    const detailsButtonTwo = within(rowTwo).getByTitle('Detalhes do exame');

    fireEvent.click(detailsButtonOne);
    fireEvent.click(detailsButtonTwo);

    await act(async () => {
      resolveSecond(examTwo);
    });
    expect(
      await screen.findByText('Observação atual da Maria'),
    ).toBeInTheDocument();

    await act(async () => {
      resolveFirst(examOne);
    });

    expect(
      screen.getByText('Observação atual da Maria'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Observação obsoleta do Carlos'),
    ).not.toBeInTheDocument();
  });
});
