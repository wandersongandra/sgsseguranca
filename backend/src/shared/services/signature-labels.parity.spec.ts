import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import {
  resolveServerSignatureTypeLabel,
  SERVER_SIGNATURE_TYPE_LABELS,
} from './pdf-signature-labels';

const FRONTEND_SIGNATURE_PRESENTATION_PATH = path.resolve(
  __dirname,
  '../../../../frontend/src/lib/pdf-system/signaturePresentation.ts',
);

function loadFrontendSignaturePresentation(): {
  SIGNATURE_TYPE_LABELS: Record<string, string>;
  resolveSignatureTypeLabel: (type?: string | null) => string;
} {
  const source = fs.readFileSync(FRONTEND_SIGNATURE_PRESENTATION_PATH, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: FRONTEND_SIGNATURE_PRESENTATION_PATH,
  });

  const exportsObj: Record<string, unknown> = {};
  const moduleObj = { exports: exportsObj };
  const localRequire = (specifier: string): Record<string, unknown> => {
    if (specifier === './core/format') {
      return {
        sanitize: (value?: string | number | null) => {
          const text = String(value ?? '').trim();
          return text || '-';
        },
      };
    }
    throw new Error(`Unexpected import in signaturePresentation: ${specifier}`);
  };

  vm.runInNewContext(
    transpiled.outputText,
    { require: localRequire, module: moduleObj, exports: exportsObj },
    { filename: FRONTEND_SIGNATURE_PRESENTATION_PATH },
  );

  return moduleObj.exports as {
    SIGNATURE_TYPE_LABELS: Record<string, string>;
    resolveSignatureTypeLabel: (type?: string | null) => string;
  };
}

describe('Signature labels parity (browser <-> server, item 2.4)', () => {
  it('usa exatamente os mesmos rótulos no navegador e no servidor e nunca imprime tipo cru ou Assinatura digital', () => {
    expect(fs.existsSync(FRONTEND_SIGNATURE_PRESENTATION_PATH)).toBe(true);
    const frontend = loadFrontendSignaturePresentation();

    expect(SERVER_SIGNATURE_TYPE_LABELS).toEqual(
      frontend.SIGNATURE_TYPE_LABELS,
    );

    const sampleInputs = [
      'hmac',
      'HMAC',
      'drawn',
      'draw',
      'upload',
      'acknowledgement',
      'simple',
      'facial',
      'digital',
      'cpf_pin',
      'Responsavel tecnico',
      'custom_unknown',
      '',
      null,
      undefined,
    ];

    for (const input of sampleInputs) {
      const browserLabel = frontend.resolveSignatureTypeLabel(input);
      const serverLabel = resolveServerSignatureTypeLabel(input);
      expect(serverLabel).toBe(browserLabel);
      expect(serverLabel).not.toBe('Assinatura digital');
      expect(serverLabel).not.toBe('Responsavel tecnico');
      expect(serverLabel).not.toBe('custom_unknown');
    }
  });
});
