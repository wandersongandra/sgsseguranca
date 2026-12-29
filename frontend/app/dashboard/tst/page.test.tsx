import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import TstFieldPage from './page';
import type { TstDayDashboard } from '@/services/dashboardService';

const mockDashboard: TstDayDashboard = {
  summary: {
    pendingPtApprovals: 2,
    criticalNonConformities: 0,
    overdueInspections: 0,
    expiringDocuments: 0,
  },
  pendingPtApprovals: [
    {
      id: 'pt-high',
      numero: 'PT-101',
      titulo: 'Trabalho em altura',
      status: 'Pendente',
      site: 'Obra Norte',
      responsavel: 'Responsável 1',
      residual_risk: 'HIGH',
    },
    {
      id: 'pt-critical',
      numero: 'PT-102',
      titulo: 'Espaço confinado',
      status: 'Pendente',
      site: 'Obra Sul',
      responsavel: 'Responsável 2',
      residual_risk: 'CRITICAL',
    },
  ],
  criticalNonConformities: [],
  overdueInspections: [],
  expiringDocuments: {
    medicalExams: [],
    trainings: [],
  },
};

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

jest.mock('@/hooks/useCachedFetch', () => ({
  useCachedFetch: () => ({
    fetch: jest.fn().mockResolvedValue(mockDashboard),
    invalidateAll: jest.fn(),
  }),
}));

jest.mock('@/hooks/useApiStatus', () => ({
  useApiStatus: () => ({ isOffline: false, apiBaseUrl: 'https://api.example' }),
}));

jest.mock('@/hooks/useApiReconnect', () => ({
  useApiReconnect: () => ({ isReconnecting: false, reconnect: jest.fn() }),
}));

jest.mock('@/lib/offline-sync', () => ({
  flushOfflineQueue: jest.fn(),
  getOfflineQueueCount: jest.fn().mockResolvedValue(0),
  getOfflineQueueSnapshot: jest.fn().mockResolvedValue([]),
  removeOfflineQueueItem: jest.fn(),
  retryOfflineQueueItem: jest.fn(),
}));

jest.mock('@/lib/temporarilyHiddenModules', () => ({
  isTemporarilyHiddenDashboardRoute: () => false,
  isTemporarilyVisibleDashboardRoute: () => true,
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    info: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
  },
}));

describe('TstFieldPage', () => {
  it('traduz residual_risk das PTs pendentes para português (Alto e Crítico)', async () => {
    render(<TstFieldPage />);

    expect(await screen.findByText('Alto')).toBeInTheDocument();
    expect(screen.getByText('Crítico')).toBeInTheDocument();
    expect(screen.queryByText('HIGH')).not.toBeInTheDocument();
    expect(screen.queryByText('CRITICAL')).not.toBeInTheDocument();
  });
});
