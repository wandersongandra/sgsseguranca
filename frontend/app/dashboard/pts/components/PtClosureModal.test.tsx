import { fireEvent, render, screen } from '@testing-library/react';
import { PtClosureModal } from './PtClosureModal';

describe('PtClosureModal', () => {
  it('expõe diálogo modal e associa os rótulos aos campos sem exigir motivo NR-33 em PT comum', () => {
    const onConfirm = jest.fn();
    render(
      <PtClosureModal
        pt={
          {
            id: 'pt-1',
            numero: 'PT-001',
            espaco_confinado: false,
            data_hora_inicio: '2026-07-01T08:00:00.000Z',
          } as never
        }
        loading={false}
        onClose={jest.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'Encerrar PT PT-001' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Condição da área/)).toBeInTheDocument();
    expect(screen.getByLabelText('Data/hora real de término')).toBeInTheDocument();
    expect(screen.getByLabelText('Observações de encerramento')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Motivo do encerramento/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Condição da área/), {
      target: { value: 'Limpa e liberada' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar PT' }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ condicao_area: 'Limpa e liberada' }),
    );
  });

  it('exige seleção do motivo NR-33 quando o documento é uma PET em espaço confinado', () => {
    const onConfirm = jest.fn();
    render(
      <PtClosureModal
        pt={
          {
            id: 'pet-1',
            numero: 'PT-2026-015',
            espaco_confinado: true,
            data_hora_inicio: '2026-07-01T08:00:00.000Z',
          } as never
        }
        loading={false}
        onClose={jest.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Condição da área/), {
      target: { value: 'Limpa e liberada' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar PT' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('NR-33');

    fireEvent.change(screen.getByLabelText(/Motivo do encerramento/), {
      target: { value: 'Substituição de vigia por outro não relacionado na PET' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar PT' }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        condicao_area: 'Limpa e liberada',
        motivo_encerramento: 'Substituição de vigia por outro não relacionado na PET',
      }),
    );
  });

  it('pré-seleciona "Condição não prevista" quando a PET possui ordem de abandono', () => {
    const onConfirm = jest.fn();
    render(
      <PtClosureModal
        pt={
          {
            id: 'pet-abandono',
            numero: 'PT-2026-022',
            espaco_confinado: true,
            data_hora_inicio: '2026-07-01T08:00:00.000Z',
            acessos: [
              {
                id: 'acc-ab-1',
                tipo: 'abandono',
                motivo: 'Alarme de H2S',
                registrado_em: '2026-07-01T10:00:00.000Z',
              },
            ],
          } as never
        }
        loading={false}
        onClose={jest.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByLabelText(/Motivo do encerramento/)).toHaveValue(
      'Condição não prevista',
    );
    expect(screen.getByText(/Ordem de abandono registrada/i)).toBeInTheDocument();
  });
});
