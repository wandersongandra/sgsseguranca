import { clearSensitiveBrowserStorage } from './browser-sensitive-storage';
import { siteStore } from './siteStore';

type SelectedTenant = {
  companyId: string;
  companyName: string;
};

type Listener = (tenant: SelectedTenant | null) => void;

const STORAGE_KEY = 'cx_selected_tenant';

let current: SelectedTenant | null = null;
const listeners = new Set<Listener>();
let transition = Promise.resolve();
let transitionGeneration = 0;

function isValidTenant(value: unknown): value is SelectedTenant {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.companyId === 'string' && v.companyId.length > 0 && typeof v.companyName === 'string'
  );
}

function loadFromStorage(): SelectedTenant | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidTenant(parsed)) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    sessionStorage.removeItem(STORAGE_KEY);
    return null;
  }
}

function saveToStorage(tenant: SelectedTenant | null) {
  if (typeof window === 'undefined') return;
  if (tenant) {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(tenant));
  } else {
    sessionStorage.removeItem(STORAGE_KEY);
  }
}

export const selectedTenantStore = {
  get(): SelectedTenant | null {
    if (!current && typeof window !== 'undefined') {
      current = loadFromStorage();
    }
    return current;
  },

  set(tenant: SelectedTenant): Promise<void> {
    const requestGeneration = transitionGeneration;
    const applyTenant = async () => {
      if (requestGeneration !== transitionGeneration) return;
      const previousTenant = current ?? loadFromStorage();
      if (previousTenant?.companyId && previousTenant.companyId !== tenant.companyId) {
        await clearSensitiveBrowserStorage();
        if (requestGeneration !== transitionGeneration) return;
        // Quando a empresa muda, limpa a obra selecionada também
        siteStore.clear();
      }
      current = tenant;
      saveToStorage(tenant);
      for (const l of listeners) l(current);
    };
    // Uma troca que falhou não pode travar as seguintes na empresa anterior.
    transition = transition.then(applyTenant, applyTenant);
    return transition;
  },

  clear() {
    transitionGeneration += 1;
    current = null;
    saveToStorage(null);
    // A obra pertence à empresa: não pode sobreviver a ela.
    siteStore.clear();
    for (const l of listeners) l(null);
  },

  subscribe(listener: Listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
