import { render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { BasicInfoSection } from './BasicInfoSection';
import type { Site } from '@/services/sitesService';
import type { PtFormData } from './pt-schema-and-data';

jest.mock('@/lib/featureFlags', () => ({
  isAiEnabled: () => false,
}));

function Harness({
  filteredSites,
  initialSiteId,
}: {
  filteredSites: Array<Site & { isRemoved?: boolean }>;
  initialSiteId: string;
}) {
  const methods = useForm<PtFormData>({
    defaultValues: {
      numero: 'PT-001',
      titulo: 'PT Teste',
      status: 'Pendente',
      company_id: 'company-1',
      site_id: '',
      responsavel_id: 'user-1',
      data_hora_inicio: '2026-06-01T08:00',
      data_hora_fim: '2026-06-01T18:00',
    } as PtFormData,
  });

  useEffect(() => {
    methods.reset({
      ...methods.getValues(),
      company_id: 'company-1',
      site_id: initialSiteId,
    });
  }, [initialSiteId, methods]);

  return (
    <FormProvider {...methods}>
      <BasicInfoSection
        companies={[
          {
            id: 'company-1',
            razao_social: 'Empresa Teste',
            cnpj: '00000000000100',
            endereco: '',
            responsavel: '',
            status: true,
            created_at: '',
            updated_at: '',
          },
        ]}
        filteredSites={filteredSites}
        filteredAprs={[]}
        filteredUsers={[]}
        analyzing={false}
        onAiAnalysis={jest.fn()}
      />
    </FormProvider>
  );
}

describe('BasicInfoSection — select de obra', () => {
  it('mostra a obra selecionada no DOM quando filteredSites carrega depois do reset', async () => {
    const { rerender } = render(
      <Harness filteredSites={[]} initialSiteId="site-2" />,
    );

    const select = screen.getByLabelText(/Obra \/ Site/i) as HTMLSelectElement;
    expect(select.value).toBe('');

    rerender(
      <Harness
        filteredSites={[
          {
            id: 'site-1',
            nome: 'Obra A',
            company_id: 'company-1',
            created_at: '',
            updated_at: '',
          },
          {
            id: 'site-2',
            nome: 'Obra B',
            company_id: 'company-1',
            created_at: '',
            updated_at: '',
          },
        ]}
        initialSiteId="site-2"
      />,
    );

    await waitFor(() => {
      expect(select.value).toBe('site-2');
    });
  });

  it('exibe "<nome> (removido)" para obra marcada como removida', async () => {
    render(
      <Harness
        filteredSites={[
          {
            id: 'site-removed',
            nome: 'Obra Encerrada',
            company_id: 'company-1',
            created_at: '',
            updated_at: '',
            isRemoved: true,
          },
        ]}
        initialSiteId="site-removed"
      />,
    );

    const select = screen.getByLabelText(/Obra \/ Site/i) as HTMLSelectElement;
    await waitFor(() => {
      expect(select.value).toBe('site-removed');
      expect(
        screen.getByRole('option', { name: 'Obra Encerrada (removido)' }),
      ).toBeInTheDocument();
    });
  });
});
