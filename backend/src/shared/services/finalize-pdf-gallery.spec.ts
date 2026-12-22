type BboxWord = {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  text: string;
};

type BboxPage = {
  pageNumber: number;
  width: number;
  height: number;
  words: BboxWord[];
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const finalizer = require('../../../scripts/finalize-pdf-gallery.cjs') as {
  OFFICIAL_TOKEN_EXEMPT_PDFS: Set<string>;
  parseBboxPages: (xml: string) => BboxPage[];
  checkOrphanPageEndings: (pages: BboxPage[]) => {
    ok: boolean;
    violations: Array<{ page: number; line: string }>;
  };
  checkValidationUrls: (
    filename: string,
    pages: BboxPage[],
    fullText: string,
  ) => {
    ok: boolean;
    urls: Array<{
      page: number;
      url: string;
      code: string | null;
      hasToken: boolean;
    }>;
    violations: string[];
  };
  checkDraftValidityWording: (
    filename: string,
    fullText: string,
  ) => {
    ok: boolean;
    violations: string[];
  };
  validatePdfQuality: (input: {
    filename: string;
    pages: BboxPage[];
    fullText: string;
  }) => {
    ok: boolean;
    errors: string[];
  };
};

function makeLineWords(
  y: number,
  text: string,
  startX = 48,
  height = 10,
): BboxWord[] {
  let cursorX = startX;
  return text.split(/\s+/).map((token) => {
    const width = Math.max(8, token.length * 5);
    const word: BboxWord = {
      xMin: cursorX,
      yMin: y,
      xMax: cursorX + width,
      yMax: y + height,
      text: token,
    };
    cursorX += width + 4;
    return word;
  });
}

function makePage(
  pageNumber: number,
  lines: Array<{ y: number; text: string; x?: number }>,
  width = 595.28,
  height = 841.89,
): BboxPage {
  return {
    pageNumber,
    width,
    height,
    words: lines.flatMap((line) =>
      makeLineWords(line.y, line.text, line.x ?? 48),
    ),
  };
}

describe('finalize-pdf-gallery quality checks (5a, 5b, 5c)', () => {
  describe('5a — título de seção ou rótulo órfão no fim da página', () => {
    it('reprova página que termina com título de seção sem conteúdo abaixo', () => {
      const brokenPage = makePage(2, [
        { y: 60, text: 'Evidência fotográfica validada em campo.' },
        { y: 770, text: 'RESUMO DE NÃO CONFORMIDADES' },
        { y: 816, text: 'SGS · Segurança do Trabalho Página 2 de 3' },
      ]);

      const result = finalizer.checkOrphanPageEndings([brokenPage]);
      expect(result.ok).toBe(false);
      expect(result.violations).toEqual([
        { page: 2, line: 'RESUMO DE NÃO CONFORMIDADES' },
      ]);
    });

    it('reprova página que termina com rótulos de campo sem valor abaixo', () => {
      const brokenGridPage = makePage(1, [
        { y: 725, text: 'NOME REGISTRO PROFISSIONAL' },
        { y: 740, text: 'Técnico Sintético -' },
        { y: 770, text: 'ART', x: 48 },
        { y: 770, text: 'EMPRESA EXECUTORA', x: 305 },
        { y: 816, text: 'SGS · Segurança do Trabalho Página 1 de 3' },
      ]);

      const brokenColonPage = makePage(1, [
        { y: 120, text: 'Atividade liberada com bloqueio elétrico.' },
        { y: 760, text: 'Observações finais:' },
        { y: 815, text: 'Emitido pelo SGS Página 1 de 2' },
      ]);

      const gridResult = finalizer.checkOrphanPageEndings([brokenGridPage]);
      expect(gridResult.ok).toBe(false);
      expect(gridResult.violations[0]).toEqual({
        page: 1,
        line: 'ART EMPRESA EXECUTORA',
      });

      const colonResult = finalizer.checkOrphanPageEndings([brokenColonPage]);
      expect(colonResult.ok).toBe(false);
      expect(colonResult.violations[0]).toEqual({
        page: 1,
        line: 'Observações finais:',
      });
    });

    it('aprova páginas com conteúdo real acima do rodapé e marca d’água de rascunho', () => {
      const validPage = makePage(1, [
        { y: 60, text: 'OBSERVAÇÕES GERAIS' },
        {
          y: 78,
          text: 'Nenhuma não conformidade encontrada durante a vistoria.',
        },
        { y: 420, text: 'RASCUNHO - NÃO É DOCUMENTO OFICIAL', x: 140 },
        { y: 815, text: 'Emitido pelo SGS ID PT-2026-014 Página 1 de 2' },
      ]);

      const result = finalizer.checkOrphanPageEndings([validPage]);
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    });
  });

  describe('5b — URL de validação com token e código presente no texto do documento', () => {
    it('reprova amostra oficial que imprime URL de validação sem token=', () => {
      const brokenPage = makePage(2, [
        { y: 40, text: 'Código: DOS-EMP-A1B2C30B' },
        {
          y: 600,
          text: 'https://sgs.test.invalid/validar/DOS-EMP-A1B2C30B',
          x: 320,
        },
      ]);

      const result = finalizer.checkValidationUrls(
        'dossie-colaborador-template.pdf',
        [brokenPage],
        'Código: DOS-EMP-A1B2C30B\nhttps://sgs.test.invalid/validar/DOS-EMP-A1B2C30B',
      );
      expect(result.ok).toBe(false);
      expect(result.violations.join(' ')).toContain('sem parâmetro token=');
    });

    it('reprova documento quando o código da URL de validação não aparece como texto fora da URL', () => {
      const brokenXml = `
        <doc>
          <page width="595.28" height="841.89">
            <word xMin="48" yMin="40" xMax="180" yMax="50">Código:</word>
            <word xMin="185" yMin="40" xMax="290" yMax="50">DOS-EMP-CERTO001</word>
            <word xMin="340" yMin="600" xMax="540" yMax="608">https://sgs.test.invalid/validar/</word>
            <word xMin="340" yMin="610" xMax="540" yMax="618">DOS-EMP-ERRADO99?token=homolog-tok</word>
          </page>
        </doc>
      `;
      const pages = finalizer.parseBboxPages(brokenXml);
      const result = finalizer.checkValidationUrls(
        'dossie-colaborador-template.pdf',
        pages,
        'Código: DOS-EMP-CERTO001\nhttps://sgs.test.invalid/validar/DOS-EMP-ERRADO99?token=homolog-tok',
      );

      expect(result.ok).toBe(false);
      expect(result.violations.join(' ')).toContain('DOS-EMP-ERRADO99');
    });

    it('reprova PDF quebrado contendo apenas a própria URL de validação sem nenhum outro texto', () => {
      const urlOnlyXml = `
        <doc>
          <page width="595.28" height="841.89">
            <word xMin="340" yMin="600" xMax="540" yMax="608">https://sgs.test.invalid/validar/PT-2026-014?token=homolog-tok</word>
          </page>
        </doc>
      `;
      const pages = finalizer.parseBboxPages(urlOnlyXml);
      const result = finalizer.checkValidationUrls(
        'pt-template-final.pdf',
        pages,
        'https://sgs.test.invalid/validar/PT-2026-014?token=homolog-tok',
      );

      expect(result.ok).toBe(false);
      expect(result.violations.join(' ')).toContain('PT-2026-014');
    });

    it('lê a URL quebrada logo depois do domínio e ignora links que não são de validação', () => {
      const page = makePage(2, [
        { y: 40, text: 'Código: DOS-EMP-A1B2C30B' },
        { y: 90, text: 'https://treinamento.test.invalid/certificado/NR-35' },
        { y: 600, text: 'https://sgs.test.invalid/', x: 320 },
        { y: 610, text: 'validar/', x: 320 },
        { y: 620, text: 'DOS-EMP-A1B2C30B', x: 320 },
      ]);

      const result = finalizer.checkValidationUrls(
        'dossie-colaborador-template.pdf',
        [page],
        '',
      );
      expect(result.urls).toEqual([
        {
          page: 2,
          url: 'https://sgs.test.invalid/validar/DOS-EMP-A1B2C30B',
          code: 'DOS-EMP-A1B2C30B',
          hasToken: false,
        },
      ]);
      expect(result.violations.join(' ')).toContain('sem parâmetro token=');
    });

    it('reprova URL de validação impressa que a leitura não consegue montar', () => {
      const page = makePage(1, [
        { y: 40, text: 'Código: PT-2026-014' },
        { y: 600, text: '(https://sgs.test.invalid/vali', x: 320 },
        { y: 610, text: 'dar/PT-2026-014', x: 320 },
      ]);

      const result = finalizer.checkValidationUrls(
        'pt-template-final.pdf',
        [page],
        '',
      );
      expect(result.urls).toEqual([]);
      expect(result.violations).toEqual([
        'URL de validação impressa, mas não reconhecida pela checagem',
      ]);
    });

    it('exige correspondência de código mesmo nas 5 amostras isentas de token=', () => {
      const brokenExemptPage = makePage(3, [
        { y: 40, text: 'Código: APR-2026-CERTO001' },
        {
          y: 600,
          text: 'https://sgs.test.invalid/validar/APR-2026-ERRADO99',
          x: 320,
        },
      ]);

      expect(
        finalizer.OFFICIAL_TOKEN_EXEMPT_PDFS.has(
          'apr-template-final-assinada.pdf',
        ),
      ).toBe(true);

      const broken = finalizer.checkValidationUrls(
        'apr-template-final-assinada.pdf',
        [brokenExemptPage],
        'Código: APR-2026-CERTO001',
      );
      expect(broken.ok).toBe(false);
      expect(broken.violations.join(' ')).toContain('APR-2026-ERRADO99');
    });

    it('aprova URLs oficiais quebradas em múltiplas linhas e URLs relativas da APR da API', () => {
      const wrappedXml = `
        <doc>
          <page width="595.28" height="841.89">
            <word xMin="48" yMin="40" xMax="100" yMax="50">Código:</word>
            <word xMin="105" yMin="40" xMax="210" yMax="50">CAT-2026-A1B2C309</word>
            <word xMin="48" yMin="610" xMax="120" yMax="618">assinatura</word>
            <word xMin="340" yMin="600" xMax="540" yMax="608">https://sgs.test.invalid/validar/</word>
            <word xMin="340" yMin="610" xMax="540" yMax="618">CAT-2026-A1B2C309?token=homolog-tok&amp;module=cat</word>
          </page>
        </doc>
      `;
      const wrappedPages = finalizer.parseBboxPages(wrappedXml);
      const wrappedRes = finalizer.checkValidationUrls(
        'cat-template-fechada-assinada.pdf',
        wrappedPages,
        'Código: CAT-2026-A1B2C309',
      );
      expect(wrappedRes.ok).toBe(true);
      expect(wrappedRes.urls[0]).toMatchObject({
        code: 'CAT-2026-A1B2C309',
        hasToken: true,
      });

      const aprApiXml = `
        <doc>
          <page width="841.89" height="595.28">
            <word xMin="48" yMin="120" xMax="180" yMax="130">APR-A476698843</word>
            <word xMin="48" yMin="500" xMax="500" yMax="508">/public/aprs/verify?code=APR-A476698843&amp;token=tok-api-123</word>
          </page>
        </doc>
      `;
      const aprRes = finalizer.checkValidationUrls(
        'apr-final-assinada.pdf',
        finalizer.parseBboxPages(aprApiXml),
        'APR-A476698843',
      );
      expect(aprRes.ok).toBe(true);
      expect(aprRes.urls[0]).toMatchObject({
        code: 'APR-A476698843',
        hasToken: true,
      });
    });
  });

  describe('5c — rascunho declara ser rascunho e nunca afirma ser documento válido', () => {
    it('reprova rascunho que omite "rascunho" e exibe selo oficial no rodapé', () => {
      const brokenDraftText = [
        'PERMISSÃO DE TRABALHO',
        'Status: Documento final válido',
        'Emitido pelo SGS ID PT-2026-014 Página 1 de 1',
        'Gerado em 22/12/2026, 12:00:00 Documento eletrônico SGS',
      ].join('\n');

      const result = finalizer.checkDraftValidityWording(
        'pt-template-rascunho.pdf',
        brokenDraftText,
      );
      expect(result.ok).toBe(false);
      expect(result.violations).toEqual([
        'rascunho não informa explicitamente a palavra "rascunho"',
        'rascunho afirma ser "documento válido"',
        'rascunho exibe rodapé oficial "Documento eletrônico SGS"',
        'rascunho status declara documento válido/oficial',
      ]);
    });

    it('reprova rascunho que exibe "rascunho" mas mantém selo de "Documento final válido"', () => {
      const result = finalizer.checkDraftValidityWording(
        'apr-template-rascunho.pdf',
        'RASCUNHO - NÃO É DOCUMENTO OFICIAL\nStatus: Documento final válido',
      );
      expect(result.ok).toBe(false);
      expect(result.violations).toContain(
        'rascunho afirma ser "documento válido"',
      );
      expect(result.violations).toContain(
        'rascunho status declara documento válido/oficial',
      );
    });

    it('aprova rascunho que informa ser prévia não oficial sem selo de validade', () => {
      const result = finalizer.checkDraftValidityWording(
        'pt-template-rascunho.pdf',
        'RASCUNHO - NÃO É DOCUMENTO OFICIAL\nStatus: Rascunho - prévia não oficial\nPrévia - documento não oficial',
      );
      expect(result.ok).toBe(true);
      expect(result.violations).toEqual([]);
    });

    it('reprova relatorio-mensal-template.pdf quando exibe texto oficial ou omite "rascunho"', () => {
      const brokenMonthlyDraft = [
        'RELATÓRIO MENSAL DE SST',
        'Documento REL-2026-MOLOG001 emitido pelo sistema SGS para Empresa Fictícia de Teste, consolidando o período 03/2026.',
        'Emitido pelo SGS ID REL-2026-MOLOG001 Página 1 de 1',
        'Gerado em 22/12/2026 às 12:00 Documento eletrônico SGS',
      ].join('\n');

      const broken = finalizer.checkDraftValidityWording(
        'relatorio-mensal-template.pdf',
        brokenMonthlyDraft,
      );
      expect(broken.ok).toBe(false);
      expect(broken.violations).toContain(
        'rascunho não informa explicitamente a palavra "rascunho"',
      );
      expect(broken.violations).toContain(
        'rascunho exibe rodapé oficial "Documento eletrônico SGS"',
      );
      expect(broken.violations).toContain(
        'rascunho afirma ter sido "emitido pelo sistema SGS"',
      );

      const validMonthlyDraft = [
        'RELATÓRIO MENSAL DE SST',
        'Ativa',
        'Rascunho',
        'Rascunho - prévia local não oficial (REL-2026-MOLOG001) para Empresa Fictícia de Teste, consolidando o período 03/2026. A emissão oficial exige o PDF governado no SGS.',
        'RASCUNHO - NÃO É DOCUMENTO OFICIAL',
        'Prévia - documento não oficial',
      ].join('\n');

      const valid = finalizer.checkDraftValidityWording(
        'relatorio-mensal-template.pdf',
        validMonthlyDraft,
      );
      expect(valid.ok).toBe(true);
      expect(valid.violations).toEqual([]);
    });

    it('integra as três verificações (5a, 5b e 5c) em validatePdfQuality e falha com amostra quebrada', () => {
      const brokenPage = makePage(1, [
        { y: 40, text: 'Código: PT-2026-CERTO' },
        {
          y: 500,
          text: 'https://sgs.test.invalid/validar/PT-2026-ERRADO',
          x: 320,
        },
        { y: 770, text: 'OBSERVAÇÕES FINAIS' },
        { y: 816, text: 'Emitido pelo SGS Página 1 de 1' },
      ]);
      const res = finalizer.validatePdfQuality({
        filename: 'pt-template-rascunho.pdf',
        pages: [brokenPage],
        fullText: 'Código: PT-2026-CERTO\nStatus: Documento final válido',
      });
      expect(res.ok).toBe(false);
      expect(res.errors.length).toBe(3);
    });
  });
});
