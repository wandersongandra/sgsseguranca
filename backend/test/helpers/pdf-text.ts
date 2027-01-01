import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type PdfParser = new (options: { data: Buffer | Uint8Array }) => {
  getText(): Promise<{ text?: string }>;
  destroy(): Promise<void>;
};

type PdfParseModule = {
  PDFParse: PdfParser & {
    setWorker?: (workerSrc: string) => string;
  };
};

type NativeModule = typeof import('node:module') & {
  _load?: (request: string, parent: unknown, isMain: boolean) => unknown;
};

const nativeModule = process.getBuiltinModule?.('module') as
  NativeModule | undefined;
const requirePdfParse = (nativeModule?.createRequire ?? createRequire)(
  `${process.cwd()}/package.json`,
);
const packageEntry = requirePdfParse.resolve('pdf-parse');
const packageRoot = resolve(dirname(packageEntry), '..', '..', '..');
const pdfParseEntry = resolve(packageRoot, 'dist/pdf-parse/cjs/index.cjs');
const nativeLoad = nativeModule?._load;
const loadPdfParse = nativeLoad
  ? (request: string) => nativeLoad(request, null, false)
  : (request: string) => requirePdfParse(request) as unknown;
const { PDFParse } = loadPdfParse(pdfParseEntry) as PdfParseModule;
const pdfWorkerPath = resolve(
  dirname(pdfParseEntry),
  '..',
  'esm',
  'pdf.worker.mjs',
);
const globalWithPdfjsWorker = globalThis as typeof globalThis & {
  pdfjsWorker?: unknown;
};
if (!globalWithPdfjsWorker.pdfjsWorker) {
  globalWithPdfjsWorker.pdfjsWorker = loadPdfParse(pdfWorkerPath);
}
PDFParse.setWorker?.(pathToFileURL(pdfWorkerPath).href);

/** Extracts visible text from the PDF instead of searching compressed bytes. */
export async function extractPdfText(
  buffer: Buffer | Uint8Array,
): Promise<string> {
  const parser = new PDFParse({ data: buffer });
  try {
    return (await parser.getText()).text ?? '';
  } finally {
    await parser.destroy();
  }
}
