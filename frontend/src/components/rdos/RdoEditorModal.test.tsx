import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Building2 } from 'lucide-react';
import { RdoEditorModal } from './RdoEditorModal';
import type { RdoFormState } from './rdo-modal-types';

function makeForm(siteId: string): RdoFormState {
  return {
    data: '2026-06-10',
    site_id: siteId,
    responsavel_id: 'user-1',
    clima_manha: 'ensolarado',
    clima_tarde: 'ensolarado',
    temperatura_min: '20',
    temperatura_max: '30',
    condicao_terreno: 'seco',
    mao_de_obra: [],
    equipamentos: [],
    materiais_recebidos: [],
    servicos_executados: [],
    ocorrencias: [],
    houve_acidente: false,
    houve_paralisacao: false,
    motivo_paralisacao: '',
    observacoes: '',
    programa_servicos_amanha: '',
  };
}

describe('RdoEditorModal — obra removida', () => {
  it('exibe "(removido)" para obra excluída selecionada e a remove ao trocar de obra', async () => {
    const activeSites = [
      {
        id: 'site-1',
        nome: 'Obra Ativa RDO',
        company_id: 'company-1',
        created_at: '',
        updated_at: '',
      },
    ];
    const removedSite = {
      id: 'site-removed',
      nome: 'Obra Encerrada RDO',
      company_id: 'company-1',
      deleted_at: '2026-01-01T00:00:00.000Z',
      created_at: '',
      updated_at: '',
    };
    let currentForm = makeForm('site-removed');
    const setForm = jest.fn((updater) => {
      currentForm =
        typeof updater === 'function' ? updater(currentForm) : updater;
    });

    const { rerender } = render(
      <RdoEditorModal
        open
        editingId="rdo-1"
        currentStep={0}
        steps={[{ label: 'Dados Gerais', icon: Building2 }]}
        form={currentForm}
        setForm={setForm}
        sites={activeSites}
        storedSite={removedSite}
        users={[]}
        saving={false}
        formInputClassName="input"
        formInputSmClassName="input-sm"
        onClose={jest.fn()}
        onSave={jest.fn()}
        setCurrentStep={jest.fn()}
        addMaoDeObra={jest.fn()}
        removeMaoDeObra={jest.fn()}
        updateMaoDeObra={jest.fn()}
        addEquipamento={jest.fn()}
        removeEquipamento={jest.fn()}
        updateEquipamento={jest.fn()}
        addMaterial={jest.fn()}
        removeMaterial={jest.fn()}
        updateMaterial={jest.fn()}
        addServico={jest.fn()}
        removeServico={jest.fn()}
        updateServico={jest.fn()}
        getPendingActivityPhotos={jest.fn(() => [])}
        onAddActivityPhotos={jest.fn()}
        onRemoveActivityPhoto={jest.fn()}
        resolveActivityPhotoSrc={jest.fn((photo) => photo)}
        addOcorrencia={jest.fn()}
        removeOcorrencia={jest.fn()}
        updateOcorrencia={jest.fn()}
      />,
    );

    const siteSelect = screen.getByLabelText(/Obra \/ Setor/i) as HTMLSelectElement;
    expect(siteSelect.value).toBe('site-removed');
    expect(
      screen.getByRole('option', { name: 'Obra Encerrada RDO (removido)' }),
    ).toBeInTheDocument();

    fireEvent.change(siteSelect, { target: { value: 'site-1' } });
    expect(setForm).toHaveBeenCalled();

    rerender(
      <RdoEditorModal
        open
        editingId="rdo-1"
        currentStep={0}
        steps={[{ label: 'Dados Gerais', icon: Building2 }]}
        form={makeForm('site-1')}
        setForm={setForm}
        sites={activeSites}
        storedSite={removedSite}
        users={[]}
        saving={false}
        formInputClassName="input"
        formInputSmClassName="input-sm"
        onClose={jest.fn()}
        onSave={jest.fn()}
        setCurrentStep={jest.fn()}
        addMaoDeObra={jest.fn()}
        removeMaoDeObra={jest.fn()}
        updateMaoDeObra={jest.fn()}
        addEquipamento={jest.fn()}
        removeEquipamento={jest.fn()}
        updateEquipamento={jest.fn()}
        addMaterial={jest.fn()}
        removeMaterial={jest.fn()}
        updateMaterial={jest.fn()}
        addServico={jest.fn()}
        removeServico={jest.fn()}
        updateServico={jest.fn()}
        getPendingActivityPhotos={jest.fn(() => [])}
        onAddActivityPhotos={jest.fn()}
        onRemoveActivityPhoto={jest.fn()}
        resolveActivityPhotoSrc={jest.fn((photo) => photo)}
        addOcorrencia={jest.fn()}
        removeOcorrencia={jest.fn()}
        updateOcorrencia={jest.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        screen.queryByRole('option', { name: 'Obra Encerrada RDO (removido)' }),
      ).not.toBeInTheDocument();
    });
  });
});
