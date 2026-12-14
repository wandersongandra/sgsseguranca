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
  it('associa cada rótulo de resgate e vigia ao seu campo', () => {
    renderSection();

    expect(screen.getByLabelText(/Contato de emergência/)).toBeInTheDocument();
    expect(screen.getByLabelText('Ponto de encontro')).toBeInTheDocument();
    expect(screen.getByLabelText(/Plano de resgate/)).toBeInTheDocument();
    expect(screen.getByLabelText('Usuário do sistema')).toBeInTheDocument();
    expect(screen.getByLabelText('Ou nome do vigia (externo)')).toBeInTheDocument();
  });
});
