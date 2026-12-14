import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Sparkles } from 'lucide-react';
import { AIChatPanel } from './AIChatPanel';
import { aiService } from '@/services/aiService';

jest.mock('@/services/aiService', () => ({
  aiService: {
    chat: jest.fn(),
    analyzeImageRisk: jest.fn(),
  },
}));

const context = {
  icon: Sparkles,
  title: 'Chat da SOPHIE',
  subtitle: 'Apoio SST',
  assistantIntro: 'Introdução do contexto',
  promptPrefix: 'Contexto seguro',
  suggestions: [],
};

const response = { answer: 'Resposta atual' } as Awaited<
  ReturnType<typeof aiService.chat>
>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function renderPanel(scopeKey: string) {
  return render(
    <AIChatPanel
      isOpen
      onClose={jest.fn()}
      context={context}
      scopeKey={scopeKey}
    />,
  );
}

async function sendText(text: string) {
  fireEvent.change(screen.getByPlaceholderText(/Peça ideias/), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }));
}

describe('AIChatPanel scope isolation', () => {
  beforeAll(() => {
    HTMLElement.prototype.scrollIntoView = jest.fn();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('apaga histórico e anexo ao trocar de tenant', async () => {
    (aiService.chat as jest.Mock).mockResolvedValueOnce(response);
    const { rerender } = renderPanel('tenant-a:site-a');
    await sendText('mensagem privada tenant A');
    await screen.findByText('Resposta atual');

    fireEvent.change(screen.getByLabelText('Selecionar imagem para análise de risco'), {
      target: { files: [new File(['img'], 'foto.png', { type: 'image/png' })] },
    });
    rerender(
      <AIChatPanel isOpen onClose={jest.fn()} context={context} scopeKey="tenant-b:site-b" />,
    );

    (aiService.chat as jest.Mock).mockResolvedValueOnce(response);
    await sendText('mensagem tenant B');
    await waitFor(() => expect(aiService.chat).toHaveBeenCalledTimes(2));
    const payload = (aiService.chat as jest.Mock).mock.calls[1][1];
    expect(payload.conversationHistory.map((message: { content: string }) => message.content))
      .not.toContain('mensagem privada tenant A');
    expect(aiService.analyzeImageRisk).not.toHaveBeenCalled();
  });

  it.each([
    ['tenant', 'tenant-a:site-a', 'tenant-b:site-a'],
    ['obra', 'tenant-a:site-a', 'tenant-a:site-b'],
  ])('descarta resposta pendente após troca de %s', async (_kind, oldScope, newScope) => {
    const pending = deferred<Awaited<ReturnType<typeof aiService.chat>>>();
    (aiService.chat as jest.Mock).mockReturnValueOnce(pending.promise);
    const { rerender } = renderPanel(oldScope);
    await sendText('pergunta do contexto antigo');

    rerender(
      <AIChatPanel isOpen onClose={jest.fn()} context={context} scopeKey={newScope} />,
    );
    expect((aiService.chat as jest.Mock).mock.calls[0][1].signal.aborted).toBe(true);
    pending.resolve({ ...response, answer: 'Resposta obsoleta' });

    await waitFor(() => expect(screen.queryByText('Resposta obsoleta')).not.toBeInTheDocument());
    expect(screen.queryByText('pergunta do contexto antigo')).not.toBeInTheDocument();
  });

  it('apaga histórico e anexo ao trocar de obra', async () => {
    (aiService.chat as jest.Mock).mockResolvedValueOnce(response);
    const { rerender } = renderPanel('tenant-a:site-a');
    await sendText('mensagem privada obra A');
    await screen.findByText('Resposta atual');

    fireEvent.change(screen.getByLabelText('Selecionar imagem para análise de risco'), {
      target: { files: [new File(['img'], 'foto.png', { type: 'image/png' })] },
    });
    rerender(
      <AIChatPanel isOpen onClose={jest.fn()} context={context} scopeKey="tenant-a:site-b" />,
    );

    (aiService.chat as jest.Mock).mockResolvedValueOnce(response);
    await sendText('mensagem obra B');
    await waitFor(() => expect(aiService.chat).toHaveBeenCalledTimes(2));
    const payload = (aiService.chat as jest.Mock).mock.calls[1][1];
    expect(payload.conversationHistory.map((message: { content: string }) => message.content))
      .not.toContain('mensagem privada obra A');
    expect(aiService.analyzeImageRisk).not.toHaveBeenCalled();
  });
});
