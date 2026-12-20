import { normalizePdfWinAnsiText } from './pdf-winansi.util';

describe('T5 backend WinAnsi glyph fallback (normalizePdfWinAnsiText)', () => {
  it('aplica o mapa normativo completo de símbolos', () => {
    expect(normalizePdfWinAnsiText('O2 ≥ 19.5% e ≤ 23.5%')).toBe(
      'O2 >= 19.5% e <= 23.5%',
    );
    expect(normalizePdfWinAnsiText('Fluxo → controle ← retorno')).toBe(
      'Fluxo -> controle <- retorno',
    );
    expect(normalizePdfWinAnsiText('Status ✓ ✔ ✗ ✘')).toBe('Status OK OK X X');
    expect(normalizePdfWinAnsiText('CO₂ • nota — fim…')).toBe(
      'CO2 - nota - fim...',
    );
  });

  it('preserva acentuação pt-BR e símbolos WinAnsi nativos', () => {
    expect(normalizePdfWinAnsiText('Revisão nº 3ª — ação § 2º 25°C')).toBe(
      'Revisão nº 3ª - ação § 2º 25°C',
    );
  });

  it('converte emojis e caracteres não-WinAnsi em "?" sem perda silenciosa', () => {
    expect(normalizePdfWinAnsiText('Risco ⚠️ fogo 🔥 ok ✅')).toBe(
      'Risco ? fogo ? ok ?',
    );
    expect(normalizePdfWinAnsiText('Valor Ω ≠ ∞')).toBe('Valor ? ? ?');
  });

  it('não muta dados de origem', () => {
    const record = { text: 'Teste ≥ 10 🚀' };
    const before = { ...record };
    expect(normalizePdfWinAnsiText(record.text)).toBe('Teste >= 10 ?');
    expect(record).toEqual(before);
  });
});
