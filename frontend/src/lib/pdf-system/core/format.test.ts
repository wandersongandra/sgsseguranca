import {
  buildDocumentCode,
  buildValidationUrl,
  formatAprActivityTypeLabel,
  formatCatAttachmentCategoryLabel,
  formatCatTipoLabel,
  formatControlHierarchyLabel,
  formatDate,
  formatDateTime,
  formatResidualRiskLabel,
  formatRoleLabel,
  normalizeWinAnsiText,
  sanitize,
} from './format';

describe('buildDocumentCode', () => {
  it('usa a data documental quando informada', () => {
    expect(
      buildDocumentCode(
        'CHK',
        '12345678-1234-1234-1234-abcdef123456',
        '2025-12-30',
      ),
    ).toBe('CHK-2025-EF123456');
  });

  it('mantem fallback para o ano atual quando a data e invalida', () => {
    const currentYear = new Date().getFullYear();

    expect(
      buildDocumentCode('CHK', 'abc-123456', 'data-invalida'),
    ).toBe(`CHK-${currentYear}-BC123456`);
  });
});

describe('formatDate', () => {
  it('preserva datas no formato YYYY-MM-DD sem deslocar pelo timezone', () => {
    expect(formatDate('2026-03-15')).toBe('15/03/2026');
  });
});

describe('formatDateTime', () => {
  it('formata data e hora sem vírgula e sem segundos em America/Sao_Paulo', () => {
    expect(formatDateTime('2026-12-22T12:00:00.000Z')).toBe('22/12/2026 09:00');
  });
});

describe('buildValidationUrl', () => {
  const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;

  afterEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
  });

  it('inclui token publico assinado sem module nem mode na URL', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.example.com/base';

    expect(
      buildValidationUrl('DDS-2026-DDS1', 'token-123'),
    ).toBe(
      'http://localhost/validar/DDS-2026-DDS1?token=token-123',
    );
    expect(buildValidationUrl('DDS-2026-DDS1', 'token-123')).not.toContain(
      'module=',
    );
    expect(buildValidationUrl('DDS-2026-DDS1', 'token-123')).not.toContain(
      'mode=',
    );
  });
});

describe('sanitize', () => {
  it('normaliza caracteres problemáticos para o PDF', () => {
    expect(sanitize('Garantir extintores de CO₂ — “próximos”\x00')).toBe(
      'Garantir extintores de CO2 - "próximos"',
    );
  });

  it('remove controles invisíveis sem destruir quebras de linha', () => {
    expect(sanitize('Linha 1\x13\nLinha 2')).toBe('Linha 1\nLinha 2');
  });

  it('não insere espaços no meio de tokens ou links longos (120 caracteres)', () => {
    const longToken = `https://app.sgsseguranca.invalid/validar/APR-2026-001?token=${'A'.repeat(60)}`;
    expect(longToken.length).toBeGreaterThanOrEqual(120);
    const sanitized = sanitize(longToken);

    expect(sanitized).toBe(longToken);
    expect(sanitized).not.toContain(' ');
  });
});

describe('T5 WinAnsi glyph fallback (normalizeWinAnsiText)', () => {
  it('aplica o mapa explícito de símbolos sem descartar caracteres', () => {
    expect(normalizeWinAnsiText('O2 ≥ 19.5% e ≤ 23.5%')).toBe(
      'O2 >= 19.5% e <= 23.5%',
    );
    expect(normalizeWinAnsiText('Entrada → Isolamento ← Saída')).toBe(
      'Entrada -> Isolamento <- Saída',
    );
    expect(normalizeWinAnsiText('Item ✓ ✔ ✗ ✘')).toBe('Item OK OK X X');
    expect(normalizeWinAnsiText('CO₂ H₂S • item — fim…')).toBe(
      'CO2 H2S - item - fim...',
    );
  });

  it('preserva integralmente a acentuação pt-BR e símbolos WinAnsi nativos', () => {
    const ptBr = 'Atenção: inspeção técnica nº 12 — 3ª revisão § 4º (25°C, R$ 100,00)';
    expect(normalizeWinAnsiText(ptBr)).toBe(
      'Atenção: inspeção técnica nº 12 - 3ª revisão § 4º (25°C, R$ 100,00)',
    );
  });

  it('substitui emojis e caracteres fora de WinAnsi por "?" sem desaparecer silenciosamente', () => {
    expect(normalizeWinAnsiText('Alerta ⚠️ fogo 🔥 ok ✅ foguete 🚀')).toBe(
      'Alerta ? fogo ? ok ? foguete ?',
    );
    expect(normalizeWinAnsiText('Resistência Ω ≠ ∞')).toBe(
      'Resistência ? ? ?',
    );
  });

  it('nunca muta o objeto de entrada original', () => {
    const storedRecord = {
      titulo: 'Inspeção ≥ 10m ⚠️',
      nota: 'Checklist ✓ → aprovado',
    };
    const snapshot = { ...storedRecord };
    // O fallback WinAnsi é aplicado apenas no momento do desenho (doc.text),
    // para não alterar o comportamento de sanitize nos documentos fora do piloto.
    const rendered = normalizeWinAnsiText(sanitize(storedRecord.titulo));
    expect(rendered).toBe('Inspeção >= 10m ?');
    expect(normalizeWinAnsiText(storedRecord.nota)).toBe(
      'Checklist OK -> aprovado',
    );
    expect(storedRecord).toEqual(snapshot);
  });
});

describe('Portuguese enum/code label formatters', () => {
  it('traduz risco residual e preserva fallback', () => {
    expect(formatResidualRiskLabel('LOW')).toBe('Baixo');
    expect(formatResidualRiskLabel('MEDIUM')).toBe('Médio');
    expect(formatResidualRiskLabel('HIGH')).toBe('Alto');
    expect(formatResidualRiskLabel('CRITICAL')).toBe('Crítico');
    expect(formatResidualRiskLabel(null)).toBe('-');
    expect(formatResidualRiskLabel('Customizado')).toBe('Customizado');
  });

  it('traduz tipo de atividade, hierarquia de controle, CAT e papéis', () => {
    expect(formatAprActivityTypeLabel('trabalho_altura')).toBe('Trabalho em Altura');
    expect(formatAprActivityTypeLabel('eletrica')).toBe('Serviços Elétricos');
    expect(formatAprActivityTypeLabel('manutencao_mecanica')).toBe(
      'Manutenção Mecânica',
    );
    expect(formatControlHierarchyLabel('epc')).toBe('Controle de engenharia (EPC)');
    expect(formatControlHierarchyLabel('administrativo')).toBe(
      'Controle administrativo',
    );
    expect(formatCatTipoLabel('tipico')).toBe('Acidente típico');
    expect(formatCatTipoLabel('trajeto')).toBe('Acidente de trajeto');
    expect(formatCatAttachmentCategoryLabel('abertura')).toBe('Abertura');
    expect(formatCatAttachmentCategoryLabel('investigacao')).toBe('Investigação');
    expect(formatRoleLabel('SUPER_ADMIN')).toBe('Super Administrador');
    expect(formatRoleLabel('Técnico de Segurança do Trabalho (TST)')).toBe(
      'Técnico de Segurança do Trabalho (TST)',
    );
  });
});
