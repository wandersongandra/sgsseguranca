import { clearSensitiveBrowserStorage } from './browser-sensitive-storage';
import { siteStore } from './siteStore';

jest.mock('./browser-sensitive-storage', () => ({
  clearSensitiveBrowserStorage: jest.fn(),
}));

const clearSensitiveStorageMock = jest.mocked(clearSensitiveBrowserStorage);

const site = (siteId: string) => ({
  siteId,
  siteName: `Obra ${siteId}`,
  companyId: 'tenant-a',
});

describe('siteStore isolation', () => {
  beforeEach(() => {
    siteStore.clear();
    sessionStorage.clear();
    clearSensitiveStorageMock.mockReset();
    clearSensitiveStorageMock.mockResolvedValue(undefined);
  });

  it('não ressuscita a obra depois de um clear durante a limpeza', async () => {
    await siteStore.set(site('a'));
    let finishClear!: () => void;
    clearSensitiveStorageMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishClear = resolve;
        }),
    );

    const changing = siteStore.set(site('b'));
    await Promise.resolve();
    siteStore.clear();
    finishClear();
    await changing;

    expect(siteStore.get()).toBeNull();
    expect(sessionStorage.getItem('cx_selected_site')).toBeNull();
  });

  it('continua aceitando trocas depois de uma limpeza que falhou', async () => {
    await siteStore.set(site('a'));
    clearSensitiveStorageMock.mockRejectedValueOnce(new Error('indexeddb'));

    await expect(siteStore.set(site('b'))).rejects.toThrow('indexeddb');
    expect(siteStore.get()?.siteId).toBe('a');

    await siteStore.set(site('c'));
    expect(siteStore.get()?.siteId).toBe('c');
  });
});
