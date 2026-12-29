import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import ChecklistSection from './ChecklistSection';
import {
  alturaQuestions,
  confinadoQuestions,
  initialChecklists,
  type PtFormData,
} from './pt-schema-and-data';

const getChecklistItemAttachmentAccess = jest.fn();
const attachChecklistItemFile = jest.fn();

jest.mock('@/services/ptsService', () => ({
  ptsService: {
    getChecklistItemAttachmentAccess: (...args: unknown[]) =>
      getChecklistItemAttachmentAccess(...args),
    attachChecklistItemFile: (...args: unknown[]) => attachChecklistItemFile(...args),
  },
}));

function renderChecklistSection(withAttachment = false) {
  const Wrapper = () => {
    const methods = useForm<PtFormData>({
      defaultValues: {
        numero: 'PT-1',
        titulo: 'Checklist legado',
        descricao: '',
        data_hora_inicio: '',
        data_hora_fim: '',
        status: 'Pendente',
        company_id: 'company-1',
        site_id: 'site-1',
        apr_id: '',
        responsavel_id: 'user-1',
        trabalho_altura: true,
        espaco_confinado: false,
        trabalho_quente: false,
        eletricidade: false,
        escavacao: false,
        analise_risco_rapida_checklist: [],
        analise_risco_rapida_observacoes: '',
        recomendacoes_gerais_checklist: [],
        trabalho_altura_checklist: [
          {
            id: 'legacy_unknown_question',
            pergunta: 'Pergunta legada preservada',
            resposta: 'Sim',
            justificativa: '',
            anexo_nome: '',
            anexo_ref: withAttachment ? 'attachment-ref' : '',
          },
        ],
        trabalho_eletrico_checklist: [],
        trabalho_quente_checklist: [],
        trabalho_espaco_confinado_checklist: [],
        trabalho_escavacao_checklist: [],
        executantes: ['user-1'],
        auditado_por_id: '',
        data_auditoria: '',
        resultado_auditoria: '',
        notas_auditoria: '',
      },
    });

    return (
      <FormProvider {...methods}>
        <ChecklistSection
          name="trabalho_altura_checklist"
          title="Altura"
          description="Teste"
          questions={[]}
          baseResponses={['Sim', 'Não', 'Não aplicável']}
          showJustificationOn={['Não', 'Não aplicável']}
          ptId={withAttachment ? 'pt-1' : undefined}
        />
      </FormProvider>
    );
  };

  return render(<Wrapper />);
}

describe('ChecklistSection', () => {
  beforeEach(() => {
    getChecklistItemAttachmentAccess.mockReset();
    attachChecklistItemFile.mockReset();
  });

  it('keeps rendering legacy question text when the catalog changes', () => {
    renderChecklistSection();

    expect(screen.getByText('Pergunta legada preservada')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Pergunta legada preservada' })).toBeInTheDocument();
  });

  it('bloqueia URL de anexo com esquema inseguro', async () => {
    getChecklistItemAttachmentAccess.mockResolvedValue({
      url: 'javascript:alert(document.cookie)',
    });
    const openSpy = jest.spyOn(window, 'open').mockReturnValue(null);

    renderChecklistSection(true);
    fireEvent.click(screen.getByRole('button', { name: 'Ver anexo' }));

    await waitFor(() =>
      expect(getChecklistItemAttachmentAccess).toHaveBeenCalledWith(
        'pt-1',
        'trabalho_altura_checklist',
        0,
      ),
    );
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('ignora um segundo upload enquanto o primeiro ainda está pendente', async () => {
    let resolveUpload!: (value: { anexoNome: string; anexoReference: string }) => void;
    attachChecklistItemFile.mockReturnValue(
      new Promise((resolve) => {
        resolveUpload = resolve;
      }),
    );

    renderChecklistSection(true);
    const input = screen.getByLabelText('Anexo (opcional)');
    const file = new File(['conteúdo'], 'evidencia.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(attachChecklistItemFile).toHaveBeenCalledTimes(1));
    resolveUpload({ anexoNome: 'evidencia.pdf', anexoReference: 'ref-1' });
  });

  it('exibe Medição e medida de controle ao marcar Sim em atmosfera_explosiva_possivel e exibe marcador crítico sem preencher resposta', () => {
    const Wrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: {
          numero: 'PT-2',
          titulo: 'Trabalho a quente',
          descricao: '',
          data_hora_inicio: '',
          data_hora_fim: '',
          status: 'Pendente',
          company_id: 'company-1',
          site_id: 'site-1',
          apr_id: '',
          responsavel_id: 'user-1',
          trabalho_altura: false,
          espaco_confinado: false,
          trabalho_quente: true,
          eletricidade: false,
          escavacao: false,
          analise_risco_rapida_checklist: [],
          analise_risco_rapida_observacoes: '',
          recomendacoes_gerais_checklist: [],
          trabalho_altura_checklist: [],
          trabalho_eletrico_checklist: [],
          trabalho_quente_checklist: [
            {
              id: 'atmosfera_explosiva_possivel',
              pergunta: 'Há possibilidade de atmosfera explosiva no local do serviço?',
              justificativa: '',
              anexo_nome: '',
            },
          ],
          trabalho_espaco_confinado_checklist: [],
          trabalho_escavacao_checklist: [],
          executantes: ['user-1'],
        },
      });

      return (
        <FormProvider {...methods}>
          <ChecklistSection
            name="trabalho_quente_checklist"
            title="Quente"
            description="Teste"
            questions={[
              {
                id: 'atmosfera_explosiva_possivel',
                pergunta: 'Há possibilidade de atmosfera explosiva no local do serviço?',
              },
            ]}
            baseResponses={['Sim', 'Não', 'Não aplicável']}
            highlightedQuestionIds={['atmosfera_explosiva_possivel']}
          />
        </FormProvider>
      );
    };

    render(<Wrapper />);

    expect(screen.getByText('Ponto crítico')).toBeInTheDocument();
    const simRadio = screen.getByLabelText('Sim') as HTMLInputElement;
    expect(simRadio.checked).toBe(false);

    fireEvent.click(simRadio);
    expect(screen.getByLabelText(/Medição e medida de controle/i)).toBeInTheDocument();
  });

  it('alterna desligamento_nr10_realizado ao mudar proximidade_energia_presente de Não para Sim usando id de domínio com useFieldArray', () => {
    const Wrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: {
          numero: 'PT-3',
          titulo: 'Altura com proximidade elétrica',
          descricao: '',
          data_hora_inicio: '',
          data_hora_fim: '',
          status: 'Pendente',
          company_id: 'company-1',
          site_id: 'site-1',
          apr_id: '',
          responsavel_id: 'user-1',
          trabalho_altura: true,
          espaco_confinado: false,
          trabalho_quente: false,
          eletricidade: false,
          escavacao: false,
          ...initialChecklists,
          executantes: ['user-1'],
        },
      });

      return (
        <FormProvider {...methods}>
          <ChecklistSection
            name="trabalho_altura_checklist"
            title="Altura"
            description="Teste"
            questions={alturaQuestions}
            baseResponses={['Sim', 'Não', 'Não aplicável']}
          />
        </FormProvider>
      );
    };

    render(<Wrapper />);

    const proximityQuestion = alturaQuestions.find((q) => q.id === 'proximidade_energia_presente')!;
    const shutdownQuestion = alturaQuestions.find((q) => q.id === 'desligamento_nr10_realizado')!;

    const proximityGroup = screen.getByRole('group', {
      name: new RegExp(proximityQuestion.pergunta.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    });
    const shutdownGroup = screen.getByRole('group', {
      name: new RegExp(shutdownQuestion.pergunta.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    });

    const shutdownSim = within(shutdownGroup).getByLabelText('Sim') as HTMLInputElement;
    const shutdownNao = within(shutdownGroup).getByLabelText('Não') as HTMLInputElement;
    const shutdownNa = within(shutdownGroup).getByLabelText('Não aplicável') as HTMLInputElement;

    fireEvent.click(within(proximityGroup).getByLabelText('Não'));
    expect(shutdownNa.checked).toBe(true);
    expect(shutdownSim.checked).toBe(false);
    expect(shutdownNao.checked).toBe(false);

    fireEvent.click(within(proximityGroup).getByLabelText('Sim'));
    expect(shutdownNa.checked).toBe(false);
    expect(shutdownSim.checked).toBe(false);
    expect(shutdownNao.checked).toBe(false);

    fireEvent.click(shutdownNa);
    expect(within(shutdownGroup).getByRole('alert')).toHaveTextContent(
      'se aplica porque a atividade está próxima a linhas ou equipamentos energizados.',
    );
    expect(
      within(shutdownGroup).queryByLabelText(/Motivo \(Não aplicável\)/i),
    ).not.toBeInTheDocument();
  });

  it('agrupa itens por section mesmo com ids gerados pelo useFieldArray', () => {
    const Wrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: {
          numero: 'PT-4',
          titulo: 'Espaço confinado com seções',
          descricao: '',
          data_hora_inicio: '',
          data_hora_fim: '',
          status: 'Pendente',
          company_id: 'company-1',
          site_id: 'site-1',
          apr_id: '',
          responsavel_id: 'user-1',
          trabalho_altura: false,
          espaco_confinado: true,
          trabalho_quente: false,
          eletricidade: false,
          escavacao: false,
          ...initialChecklists,
          executantes: ['user-1'],
        },
      });

      return (
        <FormProvider {...methods}>
          <ChecklistSection
            name="trabalho_espaco_confinado_checklist"
            title="Espaço confinado"
            description="Teste"
            questions={confinadoQuestions}
            baseResponses={['Sim', 'Não', 'Não aplicável']}
          />
        </FormProvider>
      );
    };

    render(<Wrapper />);
    const expectedSection = confinadoQuestions.find((q) => Boolean(q.section))?.section;
    expect(expectedSection).toBeTruthy();
    expect(screen.getByText(expectedSection!)).toBeInTheDocument();
  });

  it('alterna espaco_vaporizado_resfriado ao mudar espaco_vaporizado_ocorreu e exibe mensagem própria da dependência', () => {
    const Wrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: {
          numero: 'PT-5',
          titulo: 'Espaço confinado vaporizado',
          descricao: '',
          data_hora_inicio: '',
          data_hora_fim: '',
          status: 'Pendente',
          company_id: 'company-1',
          site_id: 'site-1',
          apr_id: '',
          responsavel_id: 'user-1',
          trabalho_altura: false,
          espaco_confinado: true,
          trabalho_quente: false,
          eletricidade: false,
          escavacao: false,
          ...initialChecklists,
          executantes: ['user-1'],
        },
      });

      return (
        <FormProvider {...methods}>
          <ChecklistSection
            name="trabalho_espaco_confinado_checklist"
            title="Espaço confinado"
            description="Teste"
            questions={confinadoQuestions}
            baseResponses={['Sim', 'Não', 'Não aplicável']}
          />
        </FormProvider>
      );
    };

    render(<Wrapper />);

    const steamedQuestion = confinadoQuestions.find(
      (q) => q.id === 'espaco_vaporizado_ocorreu',
    )!;
    const cooledQuestion = confinadoQuestions.find(
      (q) => q.id === 'espaco_vaporizado_resfriado',
    )!;

    const steamedGroup = screen.getByRole('group', {
      name: new RegExp(steamedQuestion.pergunta.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    });
    const cooledGroup = screen.getByRole('group', {
      name: new RegExp(cooledQuestion.pergunta.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    });

    const cooledNa = within(cooledGroup).getByLabelText('Não aplicável') as HTMLInputElement;
    fireEvent.click(within(steamedGroup).getByLabelText('Não'));
    expect(cooledNa.checked).toBe(true);

    fireEvent.click(within(steamedGroup).getByLabelText('Sim'));
    expect(cooledNa.checked).toBe(false);

    fireEvent.click(cooledNa);
    const alert = within(cooledGroup).getByRole('alert');
    expect(alert).toHaveTextContent('o espaço foi vaporizado antes da entrada.');
    expect(alert).not.toHaveTextContent('NR-10');
  });
});
