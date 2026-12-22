import { BadRequestException } from '@nestjs/common';
import { PdfValidatorService } from './pdf-validator.service';

const buildPdfBuffer = (content: string): Buffer => {
  const pdf = `%PDF-1.7
1 0 obj
<< /Type /Catalog >>
endobj
2 0 obj
<< ${content} >>
endobj
trailer
<< /Root 1 0 R >>
%%EOF
${' '.repeat(120)}`;

  return Buffer.from(pdf, 'latin1');
};

describe('PdfValidatorService', () => {
  let service: PdfValidatorService;

  beforeEach(() => {
    service = new PdfValidatorService();
  });

  it('aceita PDFs governados com /AA sem script ativo no contexto de geração', () => {
    const buffer = buildPdfBuffer(
      '/Type /Annot /Subtype /Link /AA << /E << /S /GoTo /D [3 0 R /Fit] >> >>',
    );

    expect(() => service.validatePdfBuffer(buffer, 'generation')).not.toThrow();
  });

  it('aceita PDFs governados com /AA sem script ativo no contexto de assinatura', () => {
    const buffer = buildPdfBuffer(
      '/Type /Annot /Subtype /Link /AA << /E << /S /GoTo /D [3 0 R /Fit] >> >>',
    );

    expect(() => service.validatePdfBuffer(buffer, 'sign')).not.toThrow();
  });

  it('aceita PDFs com /OpenAction benigno sem ação ativa', () => {
    const buffer = buildPdfBuffer('/OpenAction 2 0 R');

    expect(() => service.validatePdfBuffer(buffer, 'generation')).not.toThrow();
  });

  it('rejeita PDFs com OpenAction malicioso', () => {
    const buffer = buildPdfBuffer(
      '/OpenAction << /S /JavaScript /JS (app.alert("x")) >>',
    );

    expect(() => service.validatePdfBuffer(buffer, 'generation')).toThrow(
      BadRequestException,
    );
  });

  it('rejeita PDFs com Launch action', () => {
    const buffer = buildPdfBuffer('/A << /S /Launch /F (cmd.exe) >>');

    expect(() => service.validatePdfBuffer(buffer, 'sign')).toThrow(
      BadRequestException,
    );
  });

  it('aceita foto ou trecho comprimido que contém os bytes /JS por acaso', () => {
    const photo = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x91, 0x07]),
      Buffer.from('/JS', 'latin1'),
      Buffer.from([0x8e, 0x00, 0xf3, 0xff, 0xd9]),
    ]).toString('latin1');
    const buffer = buildPdfBuffer(
      `/Type /XObject /Subtype /Image /Filter /DCTDecode /Length ${photo.length} >>\nstream\n${photo}\nendstream\nendobj\n3 0 obj\n<< /Type /Page`,
    );

    expect(() => service.validatePdfBuffer(buffer, 'generation')).not.toThrow();
    expect(() => service.validatePdfBuffer(buffer, 'sign')).not.toThrow();
  });

  it('aceita texto do usuário com /JS, como as iniciais de quem elaborou', () => {
    const buffer = buildPdfBuffer('/Title (Elaborado por WG/JS)');

    expect(() => service.validatePdfBuffer(buffer, 'sign')).not.toThrow();
  });

  it('aceita mídia sem script', () => {
    const buffer = buildPdfBuffer('/A << /S /Rendition /OP 0 /R 3 0 R >>');

    expect(() => service.validatePdfBuffer(buffer, 'sign')).not.toThrow();
  });

  it.each([
    ['script em ação de mídia', '/A << /S /Rendition /JS (app.alert(1)) >>'],
    [
      'script com o nome disfarçado',
      '/OpenAction << /S /J#61vaScript /JS (app.alert(1)) >>',
    ],
    [
      'script de mídia com os nomes disfarçados',
      '/A << /S /Rendi#74ion /J#53 (app.alert(1)) >>',
    ],
    [
      'programa externo com o nome disfarçado',
      '/A << /S /La#75nch /F (cmd.exe) >>',
    ],
    ['árvore de scripts do documento', '/Names << /JavaScript 3 0 R >>'],
  ])('rejeita %s', (_caso, content) => {
    expect(() =>
      service.validatePdfBuffer(buildPdfBuffer(content), 'sign'),
    ).toThrow(BadRequestException);
  });
});
