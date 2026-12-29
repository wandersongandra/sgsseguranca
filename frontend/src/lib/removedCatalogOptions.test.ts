import React from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useForm, type UseFormGetValues, type UseFormSetValue } from 'react-hook-form';
import {
  formatCatalogOptionLabel,
  mergeSelectedRemovedList,
  mergeSelectedRemovedOption,
  useRhfSelectReconciliation,
} from './removedCatalogOptions';

describe('removedCatalogOptions', () => {
  it('mantém opção removida enquanto selecionada e mostra "(removido)" após carregar catálogo ativo', () => {
    const active = [{ id: 'site-1', nome: 'Obra Ativa', company_id: 'c1' }];
    const stored = { id: 'site-old', nome: 'Obra Antiga', company_id: 'c1' };

    const withSelected = mergeSelectedRemovedOption(active, stored, 'site-old', true);
    expect(withSelected).toHaveLength(2);
    const removedOption = withSelected.find((item) => item.id === 'site-old');
    expect(removedOption?.isRemoved).toBe(true);
    expect(formatCatalogOptionLabel(removedOption?.nome, removedOption?.isRemoved)).toBe(
      'Obra Antiga (removido)',
    );

    const afterUnselect = mergeSelectedRemovedOption(active, stored, 'site-1', true);
    expect(afterUnselect.some((item) => item.id === 'site-old')).toBe(false);
  });

  it('não exibe "(removido)" antes do catálogo terminar de carregar quando deleted_at não veio preenchido', () => {
    const emptyActive: Array<{
      id: string;
      nome: string;
      company_id: string;
      deleted_at?: string | null;
    }> = [];
    const stored = { id: 'site-1', nome: 'Obra A', company_id: 'c1' };

    const loading = mergeSelectedRemovedOption(emptyActive, stored, 'site-1', false);
    expect(loading).toHaveLength(1);
    const first = loading[0];
    expect(first).toBeDefined();
    expect(first?.isRemoved).toBeFalsy();
    expect(formatCatalogOptionLabel(first?.nome, first?.isRemoved)).toBe('Obra A');
  });

  it('marca imediatamente como removido quando deleted_at está preenchido', () => {
    const emptyActive: Array<{
      id: string;
      nome: string;
      company_id: string;
      deleted_at?: string | null;
    }> = [];
    const stored = {
      id: 'site-old',
      nome: 'Obra Deletada',
      company_id: 'c1',
      deleted_at: '2026-01-01T00:00:00.000Z',
    };

    const result = mergeSelectedRemovedOption(emptyActive, stored, 'site-old', false);
    const first = result[0];
    expect(first).toBeDefined();
    expect(first?.isRemoved).toBe(true);
    expect(formatCatalogOptionLabel(first?.nome, first?.isRemoved)).toBe(
      'Obra Deletada (removido)',
    );
  });

  it('preserva múltiplos itens removidos selecionados e remove cada um assim que for desmarcado', () => {
    const active = [{ id: 'epi-1', nome: 'Capacete', company_id: 'c1' }];
    const stored = [
      { id: 'epi-1', nome: 'Capacete', company_id: 'c1' },
      { id: 'epi-old', nome: 'Luva Antiga', company_id: 'c1' },
    ];

    const withBoth = mergeSelectedRemovedList(
      active,
      stored,
      ['epi-1', 'epi-old'],
      true,
    );
    const removedEpi = withBoth.find((item) => item.id === 'epi-old');
    expect(removedEpi?.isRemoved).toBe(true);
    expect(formatCatalogOptionLabel(removedEpi?.nome, removedEpi?.isRemoved)).toBe(
      'Luva Antiga (removido)',
    );

    const afterUnselect = mergeSelectedRemovedList(active, stored, ['epi-1'], true);
    expect(afterUnselect.some((item) => item.id === 'epi-old')).toBe(false);
  });

  it('reconcilia valor de select nativo no RHF quando opções carregam depois do reset', () => {
    const setValueMock = jest.fn();
    const getValuesMock = jest.fn(() => 'site-late');
    const setValue = setValueMock as unknown as UseFormSetValue<{ site_id: string }>;
    const getValues = getValuesMock as unknown as UseFormGetValues<{ site_id: string }>;
    const options: Array<{ id: string }> = [];

    const { rerender } = renderHook(
      ({ items }) => useRhfSelectReconciliation('site_id', items, getValues, setValue),
      { initialProps: { items: options } },
    );

    expect(setValueMock).not.toHaveBeenCalled();

    rerender({ items: [{ id: 'site-late' }, { id: 'site-other' }] });

    expect(setValueMock).toHaveBeenCalledTimes(1);
    expect(setValueMock).toHaveBeenCalledWith('site_id', 'site-late', {
      shouldDirty: false,
      shouldTouch: false,
      shouldValidate: false,
    });

    // Nova referência de array com o mesmo conjunto de IDs (em outra ordem) não dispara setValue novamente.
    rerender({ items: [{ id: 'site-other' }, { id: 'site-late' }] });

    expect(setValueMock).toHaveBeenCalledTimes(1);
  });

  it('mantém contagem de renderizações estável em idle com react-hook-form e filtro novo por render', async () => {
    let renderCount = 0;

    function SelectReconciliationHarness({
      sites,
    }: {
      sites: Array<{ id: string; nome: string; company_id: string }>;
    }) {
      renderCount += 1;
      const { register, watch, getValues, setValue } = useForm<{
        company_id: string;
        site_id: string;
      }>({
        defaultValues: { company_id: 'c1', site_id: 'site-1' },
      });
      const selectedCompanyId = watch('company_id');
      const activeCompanySites = sites.filter(
        (site) => site.company_id === selectedCompanyId,
      );
      useRhfSelectReconciliation(
        'site_id',
        activeCompanySites,
        getValues,
        setValue,
      );

      return React.createElement(
        'select',
        { 'aria-label': 'Obra', ...register('site_id') },
        React.createElement('option', { value: '' }, 'Selecione...'),
        activeCompanySites.map((site) =>
          React.createElement(
            'option',
            { key: site.id, value: site.id },
            site.nome,
          ),
        ),
      );
    }

    const { rerender } = render(
      React.createElement(SelectReconciliationHarness, { sites: [] }),
    );
    const loadedSites = [
      { id: 'site-1', nome: 'Obra 1', company_id: 'c1' },
      { id: 'site-2', nome: 'Obra 2', company_id: 'c1' },
    ];
    rerender(
      React.createElement(SelectReconciliationHarness, { sites: loadedSites }),
    );

    const select = screen.getByLabelText('Obra') as HTMLSelectElement;
    await waitFor(() => {
      expect(select.value).toBe('site-1');
    });

    const stableRenderCount = renderCount;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });

    expect(renderCount).toBe(stableRenderCount);

    // Re-render com nova referência contendo o mesmo conjunto de IDs não dispara loop extra.
    rerender(
      React.createElement(SelectReconciliationHarness, {
        sites: [
          { id: 'site-2', nome: 'Obra 2', company_id: 'c1' },
          { id: 'site-1', nome: 'Obra 1', company_id: 'c1' },
        ],
      }),
    );

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });

    expect(renderCount).toBe(stableRenderCount + 1);
  });
});
