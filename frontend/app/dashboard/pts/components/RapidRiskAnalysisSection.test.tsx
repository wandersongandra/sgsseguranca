import { fireEvent, render, screen, within } from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import { initialChecklists, type PtFormData } from './pt-schema-and-data';
import { RapidRiskAnalysisSection } from './RapidRiskAnalysisSection';

function TestForm() {
  const methods = useForm<PtFormData>({ defaultValues: initialChecklists });
  return (
    <FormProvider {...methods}>
      <RapidRiskAnalysisSection />
    </FormProvider>
  );
}

describe('RapidRiskAnalysisSection', () => {
  it('nomeia grupos de radios e associa o campo de observações', () => {
    render(<TestForm />);

    const firstQuestion = initialChecklists.analise_risco_rapida_checklist[0]?.pergunta;
    expect(firstQuestion).toBeDefined();
    expect(screen.getByRole('group', { name: firstQuestion })).toBeInTheDocument();
    expect(screen.getByLabelText('Observações e evidências')).toBeInTheDocument();
  });

  it('mostra campo Medida de controle quando hazard adicional é Sim e mantém alerta bloqueante mesmo com observações preenchidas', () => {
    render(<TestForm />);

    const hazardQuestion = initialChecklists.analise_risco_rapida_checklist.find(
      (q) => q.id === 'condicao_incomum_detectada',
    );
    expect(hazardQuestion).toBeDefined();
    const hazardGroup = screen.getByRole('group', {
      name: hazardQuestion!.pergunta,
    });
    const simRadio = hazardGroup.querySelector('input[type="radio"]')!;
    fireEvent.click(simRadio);

    expect(screen.getByLabelText(/Medida de controle/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Observações e evidências'), {
      target: { value: 'Texto na observação geral' },
    });
    expect(
      screen.getByText(/Há 1 resposta bloqueante na análise rápida/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/resposta\(s\) bloqueante\(s\)/i)).not.toBeInTheDocument();

    const firstControlQuestion = initialChecklists.analise_risco_rapida_checklist[0]!;
    const controlGroup = screen.getByRole('group', {
      name: firstControlQuestion.pergunta,
    });
    fireEvent.click(within(controlGroup).getByLabelText('Não'));

    expect(
      screen.getByText(/Há 2 respostas bloqueantes na análise rápida/i),
    ).toBeInTheDocument();
  });

  it('exibe Não aplicável e campo Motivo (Não aplicável) apenas em controle_prevencao_incendio e controle_prevencao_derramamento', () => {
    render(<TestForm />);

    const allowNaIds = new Set(['controle_prevencao_incendio', 'controle_prevencao_derramamento']);

    for (const q of initialChecklists.analise_risco_rapida_checklist) {
      const group = screen.getByRole('group', { name: q.pergunta });
      const naRadio = within(group).queryByLabelText('Não aplicável');
      if (allowNaIds.has(q.id)) {
        expect(naRadio).toBeInTheDocument();
      } else {
        expect(naRadio).not.toBeInTheDocument();
      }
    }

    const fireQuestion = initialChecklists.analise_risco_rapida_checklist.find(
      (q) => q.id === 'controle_prevencao_incendio',
    )!;
    const spillQuestion = initialChecklists.analise_risco_rapida_checklist.find(
      (q) => q.id === 'controle_prevencao_derramamento',
    )!;

    fireEvent.click(
      within(screen.getByRole('group', { name: fireQuestion.pergunta })).getByLabelText(
        'Não aplicável',
      ),
    );
    fireEvent.click(
      within(screen.getByRole('group', { name: spillQuestion.pergunta })).getByLabelText(
        'Não aplicável',
      ),
    );

    expect(screen.getAllByLabelText(/Motivo \(Não aplicável\)/i)).toHaveLength(2);
  });
});
