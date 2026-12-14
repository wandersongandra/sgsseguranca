import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockSearchValues: Record<string, string> = {};
const mockGetWorkerTimelineByCpf = jest.fn();
const mockGetWorkerTimelineById = jest.fn();
const mockSearchParams = {
  get: (key: string) => mockSearchValues[key] ?? null,
};

jest.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

jest.mock('@/services/usersService', () => ({
  usersService: {
    getWorkerTimelineByCpf: (...args: unknown[]) => mockGetWorkerTimelineByCpf(...args),
    getWorkerTimelineById: (...args: unknown[]) => mockGetWorkerTimelineById(...args),
  },
}));

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

const WorkerTimelinePage = require('./page').default;

beforeEach(() => {
  Object.keys(mockSearchValues).forEach((key) => delete mockSearchValues[key]);
  mockGetWorkerTimelineByCpf.mockReset().mockResolvedValue(null);
  mockGetWorkerTimelineById.mockReset().mockResolvedValue(null);
});

describe('WorkerTimelinePage URL privacy', () => {
  it('does not restore or fetch a CPF from the page query string', async () => {
    mockSearchValues.cpf = 'synthetic-cpf-001';

    render(<WorkerTimelinePage />);

    expect(
      screen.getByRole('textbox', { name: 'Pesquisar timeline do trabalhador por CPF' }),
    ).toHaveValue('');
    await waitFor(() => expect(mockGetWorkerTimelineByCpf).not.toHaveBeenCalled());
  });

  it('keeps the non-sensitive userId deep link and manual CPF search', async () => {
    mockSearchValues.userId = 'user-synthetic-001';

    render(<WorkerTimelinePage />);

    await waitFor(() =>
      expect(mockGetWorkerTimelineById).toHaveBeenCalledWith('user-synthetic-001'),
    );
    await waitFor(() =>
      expect(screen.getByText('Timeline pronta para consulta')).toBeInTheDocument(),
    );
    expect(mockGetWorkerTimelineByCpf).not.toHaveBeenCalled();

    const cpfInput = screen.getByRole('textbox', {
      name: 'Pesquisar timeline do trabalhador por CPF',
    });
    fireEvent.change(cpfInput, { target: { value: 'synthetic-cpf-001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Consultar timeline' }));

    await waitFor(() =>
      expect(mockGetWorkerTimelineByCpf).toHaveBeenCalledWith('synthetic-cpf-001'),
    );
  });
});
