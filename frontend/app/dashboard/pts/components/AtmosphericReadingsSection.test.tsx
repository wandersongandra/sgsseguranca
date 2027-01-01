import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FormProvider, useForm } from 'react-hook-form';
import AtmosphericReadingsSection from './AtmosphericReadingsSection';
import type { PtFormData } from './pt-schema-and-data';

const appendAtmosphericReading = jest.fn();

jest.mock('@/services/ptsService', () => ({
  ptsService: {
    appendAtmosphericReading: (...args: unknown[]) => appendAtmosphericReading(...args),
  },
}));

function renderDesktopReadings() {
  const Wrapper = () => {
    const methods = useForm<PtFormData>({
      defaultValues: {
        medicoes_atmosfericas: [
          {
            id: 'reading-1',
            hora: '08:30',
            oxigenio: 20.9,
            inflamaveis_lel: 0,
            co: 0,
            h2s: 0,
            instrumento: 'Detector XYZ',
            responsavel: 'Técnico',
          },
        ],
      },
    });

    return (
      <FormProvider {...methods}>
        <AtmosphericReadingsSection
          readOnly={false}
          canAppendReadings={false}
        />
      </FormProvider>
    );
  };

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

  return render(<Wrapper />);
}

describe('AtmosphericReadingsSection', () => {
  beforeEach(() => {
    appendAtmosphericReading.mockReset();
  });

  it('associa os cabeçalhos da tabela aos campos NR-33 de medição no desktop', () => {
    renderDesktopReadings();

    expect(screen.getByRole('combobox', { name: 'Tipo' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Hora' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'O2 (%)' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Instrumento' })).toBeInTheDocument();
    const medidoPor = screen.getByRole('textbox', { name: 'Medido por' });
    expect(medidoPor).toBeInTheDocument();
    expect(medidoPor).toBeDisabled();
    expect(screen.getByText('Conforme')).toBeInTheDocument();
  });

  it('destaca leitura fora dos limites NR-33 de oxigênio/gases', () => {
    const Wrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: {
          medicoes_atmosfericas: [
            {
              id: 'reading-bad',
              tipo: 'inicial',
              hora: '08:40',
              oxigenio: 18.8,
              inflamaveis_lel: 0,
              co: 2,
              h2s: 0,
              instrumento: 'Detector XYZ',
              calibracao_valida_ate: '2026-12-31',
              responsavel: 'Supervisor NR-33',
            },
          ],
        },
      });
      return (
        <FormProvider {...methods}>
          <AtmosphericReadingsSection readOnly={false} canAppendReadings={false} />
        </FormProvider>
      );
    };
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

    render(<Wrapper />);
    expect(screen.getByText('Fora dos limites')).toBeInTheDocument();
  });

  it('ignora um segundo registro enquanto o primeiro ainda está pendente', async () => {
    let resolveRequest!: () => void;
    appendAtmosphericReading.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveRequest = resolve;
      }),
    );

    const Wrapper = () => {
      const methods = useForm<PtFormData>();
      return (
        <FormProvider {...methods}>
          <AtmosphericReadingsSection
            ptId="pt-1"
            readOnly
            canAppendReadings
          />
        </FormProvider>
      );
    };

    render(<Wrapper />);
    fireEvent.change(screen.getByLabelText('Hora'), { target: { value: '08:30' } });
    fireEvent.change(screen.getByLabelText('O2 (%)'), { target: { value: '20.9' } });
    fireEvent.change(screen.getByLabelText('LIE (%)'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('CO (ppm)'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('H2S (ppm)'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('Instrumento'), { target: { value: 'Detector' } });
    fireEvent.change(screen.getByLabelText('Calibração até'), { target: { value: '2026-12-31' } });

    const submit = screen.getByRole('button', { name: 'Registrar medição' });
    fireEvent.click(submit);
    fireEvent.click(submit);

    await waitFor(() => expect(appendAtmosphericReading).toHaveBeenCalledTimes(1));
    resolveRequest();
  });

  it('usa o endpoint append-only para nova medição em PET pendente persistida e assinada', async () => {
    appendAtmosphericReading.mockResolvedValue({});

    const Wrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: {
          medicoes_atmosfericas: [
            {
              id: 'm-init-1',
              tipo: 'inicial',
              hora: '07:50',
              oxigenio: 20.9,
              inflamaveis_lel: 0,
              co: 0,
              h2s: 0,
              instrumento: 'Detector MX6',
              calibracao_valida_ate: '2026-12-31',
              responsavel: 'Carlos Supervisor',
              registrado_em: '2026-07-01T07:50:00.000Z',
            },
          ],
        },
      });
      return (
        <FormProvider {...methods}>
          <AtmosphericReadingsSection
            ptId="pet-signed-1"
            readOnly={false}
            canAppendReadings
            hasPersistedSignatures
            currentUserName="Carlos Supervisor"
          />
        </FormProvider>
      );
    };

    render(<Wrapper />);
    expect(
      screen.queryByRole('button', { name: '+ Adicionar medição' }),
    ).not.toBeInTheDocument();

    const appendSection = screen
      .getByText('Registrar nova medição (somente acréscimo)')
      .closest('div')?.parentElement;
    if (!appendSection) {
      throw new Error('Seção de acréscimo de medição não encontrada');
    }
    const scoped = within(appendSection);
    fireEvent.change(scoped.getByLabelText('Hora'), { target: { value: '09:10' } });
    fireEvent.change(scoped.getByLabelText('O2 (%)'), { target: { value: '20.9' } });
    fireEvent.change(scoped.getByLabelText('LIE (%)'), { target: { value: '0' } });
    fireEvent.change(scoped.getByLabelText('CO (ppm)'), { target: { value: '0' } });
    fireEvent.change(scoped.getByLabelText('H2S (ppm)'), { target: { value: '0' } });
    fireEvent.change(scoped.getByLabelText('Instrumento'), { target: { value: 'MX6-02' } });
    fireEvent.change(scoped.getByLabelText('Calibração até'), { target: { value: '2026-12-31' } });

    fireEvent.click(scoped.getByRole('button', { name: 'Registrar medição' }));

    await waitFor(() =>
      expect(appendAtmosphericReading).toHaveBeenCalledWith(
        'pet-signed-1',
        expect.objectContaining({
          hora: '09:10',
          instrumento: 'MX6-02',
        }),
      ),
    );
  });

  it('inicia data de calibração vazia sem leituras anteriores e pré-preenche a partir da leitura mais recente', () => {
    const EmptyWrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: { medicoes_atmosfericas: [] },
      });
      return (
        <FormProvider {...methods}>
          <AtmosphericReadingsSection
            ptId="pet-empty-calib"
            readOnly
            canAppendReadings
          />
        </FormProvider>
      );
    };

    const { unmount } = render(<EmptyWrapper />);
    expect(screen.getByLabelText('LIE (%)')).toBeInTheDocument();
    expect(screen.queryByLabelText('LEL (%)')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Instrumento')).toHaveValue('');
    expect(screen.getByLabelText('Calibração até')).toHaveValue('');
    unmount();

    const PrefillWrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: {
          medicoes_atmosfericas: [
            {
              id: 'm1',
              tipo: 'inicial',
              hora: '08:00',
              oxigenio: 20.9,
              inflamaveis_lel: 0,
              co: 0,
              h2s: 0,
              instrumento: 'MX4 antigo',
              calibracao_valida_ate: '2026-08-01',
              registrado_em: '2026-07-01T11:00:00.000Z',
            },
            {
              id: 'm2',
              tipo: 'durante',
              hora: '10:00',
              oxigenio: 20.8,
              inflamaveis_lel: 0,
              co: 0,
              h2s: 0,
              instrumento: 'MX6 recente',
              calibracao_valida_ate: '2027-03-15',
              registrado_em: '2026-07-01T13:00:00.000Z',
            },
          ],
        },
      });
      return (
        <FormProvider {...methods}>
          <AtmosphericReadingsSection
            ptId="pet-prefill-calib"
            readOnly
            canAppendReadings
          />
        </FormProvider>
      );
    };

    render(<PrefillWrapper />);
    const appendSection = screen
      .getByText('Registrar nova medição (somente acréscimo)')
      .closest('div')?.parentElement;
    if (!appendSection) {
      throw new Error('Seção de acréscimo de medição não encontrada');
    }
    const scoped = within(appendSection);
    expect(scoped.getByLabelText('Instrumento')).toHaveValue('MX6 recente');
    expect(scoped.getByLabelText('Calibração até')).toHaveValue('2027-03-15');
  });

  it('exibe aviso customizado em modo somente leitura e mantém o padrão quando omitido', () => {
    const CustomNoticeWrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: { medicoes_atmosfericas: [] },
      });
      return (
        <FormProvider {...methods}>
          <AtmosphericReadingsSection
            readOnly
            canAppendReadings={false}
            readOnlyNotice="Aviso customizado de medições."
          />
        </FormProvider>
      );
    };

    const { unmount } = render(<CustomNoticeWrapper />);
    expect(screen.getByText('Aviso customizado de medições.')).toBeInTheDocument();
    expect(
      screen.queryByText('As medições desta PT não aceitam mais alterações.'),
    ).not.toBeInTheDocument();
    unmount();

    const DefaultNoticeWrapper = () => {
      const methods = useForm<PtFormData>({
        defaultValues: { medicoes_atmosfericas: [] },
      });
      return (
        <FormProvider {...methods}>
          <AtmosphericReadingsSection readOnly canAppendReadings={false} />
        </FormProvider>
      );
    };

    render(<DefaultNoticeWrapper />);
    expect(
      screen.getByText('As medições desta PT não aceitam mais alterações.'),
    ).toBeInTheDocument();
  });
});
