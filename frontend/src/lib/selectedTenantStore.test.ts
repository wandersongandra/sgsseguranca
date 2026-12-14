import { clearSensitiveBrowserStorage } from './browser-sensitive-storage';
import { selectedTenantStore } from './selectedTenantStore';
import { siteStore } from './siteStore';

jest.mock('./browser-sensitive-storage', () => ({
  clearSensitiveBrowserStorage: jest.fn(),
}));

const clearSensitiveStorageMock = jest.mocked(clearSensitiveBrowserStorage);

describe('selectedTenantStore isolation', () => {
  beforeEach(() => {
    selectedTenantStore.clear();
    sessionStorage.clear();
    clearSensitiveStorageMock.mockReset();
    clearSensitiveStorageMock.mockResolvedValue(undefined);
  });

  it('limpa a obra selecionada ao limpar o tenant', async () => {
    await selectedTenantStore.set({ companyId: 'tenant-a', companyName: 'Empresa A' });
    await siteStore.set({ siteId: 'site-a', siteName: 'Obra A', companyId: 'tenant-a' });

    selectedTenantStore.clear();

    expect(siteStore.get()).toBeNull();
    expect(sessionStorage.getItem('cx_selected_site')).toBeNull();
  });

  it('continua aceitando trocas depois de uma limpeza que falhou', async () => {
    await selectedTenantStore.set({ companyId: 'tenant-a', companyName: 'Empresa A' });
    clearSensitiveStorageMock.mockRejectedValueOnce(new Error('indexeddb'));

    await expect(
      selectedTenantStore.set({ companyId: 'tenant-b', companyName: 'Empresa B' }),
    ).rejects.toThrow('indexeddb');
    // Sem limpar os dados anteriores, a empresa não muda.
    expect(selectedTenantStore.get()?.companyId).toBe('tenant-a');

    await selectedTenantStore.set({ companyId: 'tenant-c', companyName: 'Empresa C' });
    expect(selectedTenantStore.get()?.companyId).toBe('tenant-c');
  });

  it('clears offline data before changing to another tenant', async () => {
    await selectedTenantStore.set({ companyId: 'tenant-a', companyName: 'Empresa A' });
    await selectedTenantStore.set({ companyId: 'tenant-b', companyName: 'Empresa B' });
    expect(clearSensitiveStorageMock).toHaveBeenCalledTimes(1);
    expect(selectedTenantStore.get()?.companyId).toBe('tenant-b');
  });

  it('does not discard offline work when selecting the same tenant', async () => {
    await selectedTenantStore.set({ companyId: 'tenant-a', companyName: 'Empresa A' });
    await selectedTenantStore.set({ companyId: 'tenant-a', companyName: 'Empresa A atualizada' });
    expect(clearSensitiveStorageMock).not.toHaveBeenCalled();
  });

  it('só notifica o novo tenant depois da limpeza assíncrona', async () => {
    await selectedTenantStore.set({ companyId: 'tenant-a', companyName: 'Empresa A' });
    let finishClear!: () => void;
    clearSensitiveStorageMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishClear = resolve;
        }),
    );
    const listener = jest.fn();
    const unsubscribe = selectedTenantStore.subscribe(listener);

    const changing = selectedTenantStore.set({ companyId: 'tenant-b', companyName: 'Empresa B' });
    await Promise.resolve();
    expect(listener).not.toHaveBeenCalled();
    expect(selectedTenantStore.get()?.companyId).toBe('tenant-a');

    finishClear();
    await changing;
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'tenant-b' }));
    unsubscribe();
  });

  it('descarta seleção enfileirada depois de limpar o contexto', async () => {
    const pending = selectedTenantStore.set({
      companyId: 'tenant-stale',
      companyName: 'Empresa stale',
    });

    selectedTenantStore.clear();
    await pending;

    expect(selectedTenantStore.get()).toBeNull();
  });
});
