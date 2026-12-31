import { fireEvent, render, screen } from '@testing-library/react';
import { PtExtensionModal } from './PtExtensionModal';

describe('PtExtensionModal', () => {
  const basePet = {
    id: 'pet-1',
    numero: 'PT-2026-015',
    espaco_confinado: true,
    data_hora_inicio: '2026-07-01T08:00:00.000Z',
    data_hora_fim: '2026-07-01T16:00:00.000Z',
    medicoes_atmosfericas: [
      {
        id: 'm1',
        tipo: 'inicial',
        hora: '07:50',
        oxigenio: 20.9,
        inflamaveis_lel: 0,
        co: 0,
        h2s: 0,
        instrumento: 'MX6-01',
        calibracao_valida_ate: '2027-01-01',
      },
    ],
  } as never;

  it('recusa envio sem confirmar alíneas NR-33 (a–g) e aceita prorrogação válida com nova medição', () => {
    const onConfirm = jest.fn();
    render(
      <PtExtensionModal
        pt={basePet}
        loading={false}
        onClose={jest.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar prorrogação' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('NR-33');

    const checkboxes = screen.getAllByRole('checkbox');
    for (const cb of checkboxes) {
      fireEvent.click(cb);
    }

    const textareas = screen.getAllByRole('textbox');
    expect(textareas.length).toBeGreaterThanOrEqual(2);
    fireEvent.change(textareas[0]!, { target: { value: 'Parada 12h00-13h00' } });
    fireEvent.change(textareas[1]!, { target: { value: 'Mesmos trabalhadores' } });

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar prorrogação' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        mesmas_atividades_e_riscos: true,
        intervalos_parada_retomada: 'Parada 12h00-13h00',
        mesmos_trabalhadores_vigias_supervisores: true,
        continuidade_e_substituicoes: 'Mesmos trabalhadores',
        monitoramento_continuo_atmosfera: true,
        presenca_continua_vigia: true,
        medidas_prevencao_reavaliadas: true,
        nova_leitura: expect.objectContaining({
          tipo: 'durante',
          instrumento: 'MX6-01',
        }),
      }),
    );
  });

  it('pré-preenche as alíneas b) e d) a partir do log de acessos do vigia e mantém os campos editáveis', () => {
    const onConfirm = jest.fn();
    const petWithAccessLog = {
      ...(basePet as object),
      executantes: [
        { id: 'exec-1', nome: 'Marcos Silva', funcao: 'Soldador' },
      ],
      acessos: [
        {
          id: 'a1',
          pt_id: 'pet-1',
          tipo: 'entrada',
          executante_id: 'exec-1',
          executante: { id: 'exec-1', nome: 'Marcos Silva', funcao: 'Soldador' },
          registrado_em: '2026-07-01T12:05:00.000Z',
        },
        {
          id: 'a2',
          pt_id: 'pet-1',
          tipo: 'parada',
          motivo: 'Pausa técnica programada',
          registrado_em: '2026-07-01T15:00:00.000Z',
        },
        {
          id: 'a3',
          pt_id: 'pet-1',
          tipo: 'retomada',
          registrado_em: '2026-07-01T15:30:00.000Z',
        },
      ],
    } as never;

    render(
      <PtExtensionModal
        pt={petWithAccessLog}
        loading={false}
        onClose={jest.fn()}
        onConfirm={onConfirm}
      />,
    );

    const textareas = screen.getAllByRole('textbox') as HTMLTextAreaElement[];
    expect(textareas[0]?.value).toContain('Pausa técnica programada');
    expect(textareas[1]?.value).toContain('Marcos Silva');
    expect(textareas[1]?.value).toContain('1 entrada');

    // Campos continuam editáveis
    fireEvent.change(textareas[0]!, {
      target: { value: 'Pausa ajustada manualmente 12h00–12h30' },
    });
    expect(textareas[0]?.value).toBe('Pausa ajustada manualmente 12h00–12h30');
  });
});
