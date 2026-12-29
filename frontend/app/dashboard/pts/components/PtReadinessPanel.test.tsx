import { render, screen } from '@testing-library/react';
import { PtReadinessPanel } from './PtReadinessPanel';

describe('PtReadinessPanel', () => {
  it('mantém prontidão e bloqueios para PT Pendente', () => {
    const { rerender } = render(
      <PtReadinessPanel
        status="Pendente"
        readyForRelease={false}
        blockers={['2 itens de checklist sem resposta', '1 assinatura pendente']}
        unansweredChecklistItems={2}
        adverseChecklistItems={0}
        pendingSignatures={1}
        hasRapidRiskBlocker={false}
      />,
    );

    expect(screen.getByText('Pendências antes da liberação')).toBeInTheDocument();
    expect(screen.getByText('2 itens de checklist sem resposta')).toBeInTheDocument();
    expect(screen.getByText('1 assinatura pendente')).toBeInTheDocument();
    expect(
      screen.queryByText(/Nenhuma pendência crítica detectada neste momento/i),
    ).not.toBeInTheDocument();

    rerender(
      <PtReadinessPanel
        status="Pendente"
        readyForRelease={true}
        blockers={[]}
        unansweredChecklistItems={0}
        adverseChecklistItems={0}
        pendingSignatures={0}
        hasRapidRiskBlocker={false}
      />,
    );

    expect(screen.getByText('PT pronta para revisão final')).toBeInTheDocument();
    expect(
      screen.getByText(/Nenhuma pendência crítica detectada neste momento/i),
    ).toBeInTheDocument();
  });

  it.each([
    { status: 'Aprovada', headline: 'PT aprovada', expectSuccess: true },
    { status: 'Encerrada', headline: 'PT encerrada', expectSuccess: false },
    { status: 'Expirada', headline: 'PT expirada', expectSuccess: false },
    { status: 'Cancelada', headline: 'PT cancelada', expectSuccess: false },
  ])(
    'oculta bloqueios e exibe status próprio para PT $status sem tornar Expirada/Cancelada pronta',
    ({ status, headline, expectSuccess }) => {
      const { container } = render(
        <PtReadinessPanel
          status={status}
          readyForRelease={true}
          blockers={['1 assinatura pendente']}
          unansweredChecklistItems={3}
          adverseChecklistItems={1}
          pendingSignatures={1}
          hasRapidRiskBlocker={false}
        />,
      );

      expect(screen.getByText(headline)).toBeInTheDocument();
      expect(screen.queryByText('Pendências antes da liberação')).not.toBeInTheDocument();
      expect(screen.queryByText('PT pronta para revisão final')).not.toBeInTheDocument();
      expect(screen.queryByText('Bloqueada')).not.toBeInTheDocument();
      expect(screen.queryByText('1 assinatura pendente')).not.toBeInTheDocument();
      expect(
        screen.queryByText(/Nenhuma pendência crítica detectada neste momento/i),
      ).not.toBeInTheDocument();

      // Contadores factuais do registro continuam visíveis
      expect(screen.getByText('3')).toBeInTheDocument();
      expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(2);

      const wrapper = container.firstElementChild as HTMLElement;
      if (expectSuccess) {
        expect(wrapper.className).toContain('--ds-color-success');
      } else {
        expect(wrapper.className).not.toContain('--ds-color-success');
      }
    },
  );
});
