import { render, screen } from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import { EmergencyRescueSection } from './EmergencyRescueSection';
import type { PtFormData } from './pt-schema-and-data';

function renderSection() {
  const Wrapper = () => {
    const methods = useForm<PtFormData>({
      defaultValues: {
        espaco_confinado: true,
        epis_obrigatorios: [],
        vigia_user_id: '',
        vigia_nome: '',
      },
    });

    return (
      <FormProvider {...methods}>
        <EmergencyRescueSection users={[]} />
      </FormProvider>
    );
  };

  return render(<Wrapper />);
}

describe('EmergencyRescueSection', () => {
  it('associa campos de resgate e exibe aviso NR-33 sem vigia por texto livre em PET', () => {
    renderSection();

    expect(screen.getByLabelText(/Contato de emergência/)).toBeInTheDocument();
    expect(screen.getByLabelText('Ponto de encontro')).toBeInTheDocument();
    expect(screen.getByLabelText(/Plano de resgate/)).toBeInTheDocument();
    expect(
      screen.getByText('Supervisores de entrada e vigias (NR-33)'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Ou nome do vigia (externo)')).not.toBeInTheDocument();
  });

  it('mantém leitura de vigia legado quando já salvo em registro anterior', () => {
    const Wrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: {
          espaco_confinado: true,
          epis_obrigatorios: [],
          vigia_user_id: '',
          vigia_nome: 'Vigia Legado',
        },
      });
      return (
        <FormProvider {...methods}>
          <EmergencyRescueSection users={[]} />
        </FormProvider>
      );
    };
    render(<Wrapper />);
    expect(screen.getByText(/Vigia Legado/)).toBeInTheDocument();
  });
});
