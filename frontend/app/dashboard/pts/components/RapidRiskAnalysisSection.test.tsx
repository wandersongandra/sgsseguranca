import { fireEvent, render, screen } from '@testing-library/react';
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

    const firstQuestion =
      initialChecklists.analise_risco_rapida_checklist[0]?.pergunta;
    expect(firstQuestion).toBeDefined();
    expect(
      screen.getByRole('group', { name: firstQuestion }),
    ).toBeInTheDocument();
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
      screen.getByText(/Há resposta\(s\) bloqueante\(s\) na análise rápida/i),
    ).toBeInTheDocument();
  });
});
