import { PayloadTooLargeException } from '@nestjs/common';
import { FileParserService } from './file-parser.service';

// pdf-parse 2.x exposes a PDFParse class (no default export). The real module
// needs --experimental-vm-modules inside Jest (pdfjs worker), so the unit test
// uses a fake with the same shape; the flows suite runs the real module.
const pdfParseMock = {
  constructed: [] as Array<{ data: Buffer }>,
  destroyed: 0,
};
jest.mock('pdf-parse', () => ({
  PDFParse: class {
    constructor(options: { data: Buffer }) {
      pdfParseMock.constructed.push(options);
    }
    getText() {
      return Promise.resolve({ text: 'Relatorio sintetico de importacao' });
    }
    destroy() {
      pdfParseMock.destroyed += 1;
      return Promise.resolve();
    }
  },
}));

function makeOfficeZipWithDeclaredExpansion(uncompressedBytes: number): Buffer {
  const fileName = Buffer.from('[Content_Types].xml');
  const centralDirectory = Buffer.alloc(46 + fileName.length);
  centralDirectory.writeUInt32LE(0x02014b50, 0);
  centralDirectory.writeUInt32LE(uncompressedBytes, 24);
  centralDirectory.writeUInt16LE(fileName.length, 28);
  fileName.copy(centralDirectory, 46);

  const endOfCentralDirectory = Buffer.alloc(22);
  endOfCentralDirectory.writeUInt32LE(0x06054b50, 0);
  endOfCentralDirectory.writeUInt16LE(1, 8);
  endOfCentralDirectory.writeUInt16LE(1, 10);
  endOfCentralDirectory.writeUInt32LE(centralDirectory.length, 12);
  endOfCentralDirectory.writeUInt32LE(0, 16);

  return Buffer.concat([centralDirectory, endOfCentralDirectory]);
}

describe('FileParserService', () => {
  const originalMaxExpandedBytes =
    process.env.DOCUMENT_IMPORT_OFFICE_MAX_UNCOMPRESSED_BYTES;
  const originalMaxTextBytes =
    process.env.DOCUMENT_IMPORT_EXTRACTED_TEXT_MAX_BYTES;
  let service: FileParserService;

  beforeEach(() => {
    service = new FileParserService();
    process.env.DOCUMENT_IMPORT_OFFICE_MAX_UNCOMPRESSED_BYTES = '1024';
    process.env.DOCUMENT_IMPORT_EXTRACTED_TEXT_MAX_BYTES = '32';
  });

  afterAll(() => {
    if (originalMaxExpandedBytes === undefined) {
      delete process.env.DOCUMENT_IMPORT_OFFICE_MAX_UNCOMPRESSED_BYTES;
    } else {
      process.env.DOCUMENT_IMPORT_OFFICE_MAX_UNCOMPRESSED_BYTES =
        originalMaxExpandedBytes;
    }
    if (originalMaxTextBytes === undefined) {
      delete process.env.DOCUMENT_IMPORT_EXTRACTED_TEXT_MAX_BYTES;
    } else {
      process.env.DOCUMENT_IMPORT_EXTRACTED_TEXT_MAX_BYTES =
        originalMaxTextBytes;
    }
  });

  it('rejeita DOCX com expansao ZIP declarada acima do limite', async () => {
    await expect(
      service.extractText(
        makeOfficeZipWithDeclaredExpansion(2048),
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'documento.docx',
      ),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
  });

  it('rejeita texto extraido acima do limite antes da classificacao', async () => {
    await expect(
      service.extractText(
        Buffer.from('x'.repeat(64)),
        'text/plain',
        'documento.txt',
      ),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
  });

  it('extrai o texto de PDF pela API de classe do pdf-parse 2.x', async () => {
    process.env.DOCUMENT_IMPORT_EXTRACTED_TEXT_MAX_BYTES = '4096';
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1');

    const text = await service.extractTextFromPdf(pdf);

    expect(text).toBe('Relatorio sintetico de importacao');
    expect(pdfParseMock.constructed).toEqual([{ data: pdf }]);
    expect(pdfParseMock.destroyed).toBe(1);
  });
});
