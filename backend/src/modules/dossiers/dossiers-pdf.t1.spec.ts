import { jsPDF } from 'jspdf';
import { PDFDocument } from 'pdf-lib';
import { ConfigService } from '@nestjs/config';
import { DataSource, Repository } from 'typeorm';
import {
  STANDARD_PDF,
  drawStandardMetadataGrid,
  type StandardPdfContext,
} from '../../shared/services/pdf-standard-jspdf';
import { PublicValidationGrant } from '../../shared/entities/public-validation-grant.entity';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { TenantService } from '../../shared/tenant/tenant.service';
import { DossiersService } from './dossiers.service';

describe('DossiersService PDF — Variant B & R14 parity (T1)', () => {
  const originalFrontendUrl = process.env.FRONTEND_URL;
  const originalNextPublicAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const originalAppUrl = process.env.APP_URL;

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://app.sgs.example';
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;
  });

  afterEach(() => {
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originalFrontendUrl;
    if (originalNextPublicAppUrl === undefined)
      delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalNextPublicAppUrl;
    if (originalAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalAppUrl;
  });

  it('renders Employee Dossier PDF with Variant B layout, CNPJ, accents and all R14 tables', async () => {
    const issueToken = jest.fn().mockResolvedValue('token-sintetico');
    const service = new DossiersService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findByDocument: jest.fn().mockResolvedValue({
          document_code: 'DOS-EMP-2026-0001',
        }),
      } as never,
      { issueToken } as never,
    );

    const mockBundle = {
      user: {
        id: 'user-1',
        nome: 'Colaborador Sintético 01',
        cpf: '111.222.333-44',
        funcao: 'Eletricista',
        status: true,
        company_id: 'company-1',
        company: {
          id: 'company-1',
          razao_social: 'EMPRESA SINTÉTICA LTDA',
          cnpj: '12.345.678/0001-99',
          logo_url: null,
          logo_storage_key: null,
        },
        profile: { nome: 'Operacional' },
        site: { nome: 'Unidade Sintética Norte' },
      },
      trainings: [
        {
          id: 'trn-1',
          nome: 'NR-10 Básico',
          nr_codigo: 'NR-10',
          data_conclusao: '2026-01-10',
          data_vencimento: '2027-01-10',
        },
      ],
      assignments: [
        {
          id: 'epi-1',
          epi_id: 'e-1',
          epi: { nome: 'Capacete Classe B' },
          ca: '12345',
          validade_ca: '2027-06-01',
          status: 'entregue',
          entregue_em: '2026-02-01',
          devolvido_em: null,
        },
      ],
      pts: [
        {
          id: 'pt-1',
          numero: 'PT-2026-001',
          titulo: 'Manutenção Painel',
          status: 'Aprovada',
          responsavel: { nome: 'Supervisor SST' },
          data_hora_inicio: '2026-05-01T08:00:00.000Z',
          data_hora_fim: '2026-05-01T17:00:00.000Z',
        },
      ],
      cats: [
        {
          id: 'cat-1',
          numero: 'CAT-2026-001',
          status: 'investigacao',
          gravidade: 'moderada',
          data_ocorrencia: '2026-04-15T10:00:00.000Z',
          descricao: 'Incidente sintético para teste.',
        },
      ],
      attachmentLines: [],
      governedDocumentLines: [],
      pendingGovernedDocumentLines: [],
      governedArtifacts: [],
      truncation: {
        limit: 100,
        truncated: false,
        datasets: {
          trainings: false,
          assignments: false,
          pts: false,
          cats: false,
          workers: false,
        },
      },
    };

    jest
      .spyOn(
        service as unknown as {
          loadEmployeeDossierBundle: () => Promise<unknown>;
        },
        'loadEmployeeDossierBundle',
      )
      .mockResolvedValue(mockBundle);

    const { filename, buffer } =
      await service.generateEmployeeDossier('user-1');

    expect(filename).toMatch(
      /^dossie_colaborador_user-1_\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buffer.length).toBeGreaterThan(2000);

    // Validade derivada continua impressa como texto e o fechamento/rodapé
    // seguem o mesmo desenho do dossiê do frontend (R14).
    // jsPDF grava os fluxos de conteúdo sem compressão: lê os literais (… ) Tj.
    const raw = buffer.toString('latin1');
    const text = Array.from(raw.matchAll(/\((?:\\.|[^\\)])*\)\s*Tj/g))
      .map((match) =>
        match[0]
          .slice(1, match[0].lastIndexOf(')'))
          .replace(/\\([()\\])/g, '$1'),
      )
      .join('\n');
    const lines = text.split('\n').map((line) => line.trim());
    expect(lines).not.toContain('CRITICIDADE');
    expect(lines).not.toContain('VALIDADE');
    expect(text).toContain('DOCUMENTOS OFICIAIS');
    expect(text).toContain('DOCUMENTOS OFICIAIS PENDENTES');
    expect(text).toContain('ANEXOS');
    expect(text).not.toContain('URL/Chave');
    expect(text).not.toContain('SÍNTESE INSTITUCIONAL');
    expect(text).not.toContain('TITULAR DO DOSSIÊ');
    expect(text).toContain('Entregue');
    expect(text).toContain('Em investigação');
    expect(text).toContain('VALIDAÇÃO E AUTENTICIDADE');
    expect(text).not.toContain('RESPONSABILIDADES E ASSINATURAS');
    expect(text).toContain('VERIFICAÇÃO DO DOCUMENTO');
    expect(text).toContain('Status: Documento final válido');
    expect(text).toContain('Emitido pelo SGS');
    expect(text).toContain('Documento eletrônico SGS');
    expect(text).not.toContain('AUTENTICIDADE E VERIFICAÇÃO');
    // O portal público recusa o código sem token: o link impresso leva os dois.
    expect(text.replace(/\s+/g, '')).toContain(
      'https://app.sgs.example/validar/DOS-EMP-2026-0001?token=token-sintetico',
    );
    expect(text).not.toContain('app.sgsseguranca.com.br');
    expect(issueToken).toHaveBeenCalledWith({
      code: 'DOS-EMP-2026-0001',
      companyId: 'company-1',
      portal: 'dossier_public_validation',
      documentId: 'user-1',
    });
    expect(text).not.toContain('company-1');
    expect(text).not.toContain('site-1');
  });

  it('mantém o dossiê do colaborador em 2 páginas com token emitido pelo PublicValidationGrantService real e domínio de produção', async () => {
    const previousUrl = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://app.sgsseguranca.invalid';
    try {
      const companyId = '11111111-1111-4111-8111-111111111111';
      const userId = '22222222-2222-4222-8222-222222222222';
      const grantRepo = {
        create: jest.fn((v: Partial<PublicValidationGrant>) => ({ ...v })),
        save: jest.fn((v: Partial<PublicValidationGrant>) =>
          Promise.resolve(v),
        ),
      };
      const grantService = new PublicValidationGrantService(
        grantRepo as unknown as Repository<PublicValidationGrant>,
        {} as unknown as DataSource,
        {
          get: jest.fn((_key: string, fallback?: unknown) => fallback),
        } as unknown as ConfigService,
        {
          run: jest.fn((_ctx: unknown, cb: () => Promise<unknown>) => cb()),
        } as unknown as TenantService,
      );
      const service = new DossiersService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {
          findByDocument: jest.fn().mockResolvedValue({
            document_code: 'DOS-EMP-2026-0001',
          }),
        } as never,
        grantService,
      );

      jest
        .spyOn(
          service as unknown as {
            loadEmployeeDossierBundle: () => Promise<unknown>;
          },
          'loadEmployeeDossierBundle',
        )
        .mockResolvedValue({
          user: {
            id: userId,
            nome: 'Colaborador Sintético 01',
            cpf: '111.222.333-44',
            funcao: 'Eletricista',
            status: true,
            company_id: companyId,
            company: {
              id: companyId,
              razao_social: 'EMPRESA SINTÉTICA LTDA',
              cnpj: '12.345.678/0001-99',
              logo_url: null,
              logo_storage_key: null,
            },
            profile: { nome: 'Operacional' },
            site: { nome: 'Unidade Sintética Norte' },
          },
          trainings: [
            {
              id: 'trn-1',
              nome: 'NR-10 Básico',
              nr_codigo: 'NR-10',
              data_conclusao: '2026-01-10',
              data_vencimento: '2027-01-10',
            },
          ],
          assignments: [
            {
              id: 'epi-1',
              epi_id: 'e-1',
              epi: { nome: 'Capacete Classe B' },
              ca: '12345',
              validade_ca: '2027-06-01',
              status: 'entregue',
              entregue_em: '2026-02-01',
              devolvido_em: null,
            },
          ],
          pts: [],
          cats: [],
          attachmentLines: [],
          governedDocumentLines: [],
          pendingGovernedDocumentLines: [],
          governedArtifacts: [],
          truncation: {
            limit: 100,
            truncated: false,
            datasets: {
              trainings: false,
              assignments: false,
              pts: false,
              cats: false,
              workers: false,
            },
          },
        });

      const { buffer } = await service.generateEmployeeDossier(userId);
      const pdfDoc = await PDFDocument.load(buffer);
      expect(pdfDoc.getPageCount()).toBe(2);

      const savedGrant = grantRepo.save.mock.calls[0]?.[0] as Record<
        string,
        unknown
      >;
      expect(savedGrant.token_hash).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      if (previousUrl === undefined) {
        delete process.env.FRONTEND_URL;
      } else {
        process.env.FRONTEND_URL = previousUrl;
      }
    }
  });

  it('never prints raw company_id or UUID when company name is absent or ID-shaped', async () => {
    const rawUuid = '550e8400-e29b-41d4-a716-446655440000';
    const service = new DossiersService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findByDocument: jest.fn().mockResolvedValue({
          document_code: 'DOS-EMP-2026-RAW',
        }),
      } as never,
      { issueToken: jest.fn().mockResolvedValue('token-sintetico') } as never,
    );
    jest
      .spyOn(
        service as unknown as {
          loadEmployeeDossierBundle: (id: string) => Promise<unknown>;
        },
        'loadEmployeeDossierBundle',
      )
      .mockResolvedValue({
        user: {
          id: 'user-raw',
          nome: 'Colaborador Sem Empresa',
          cpf: '111.222.333-44',
          funcao: 'Operador',
          status: true,
          company_id: rawUuid,
          company: { id: rawUuid, razao_social: 'EMP-001', cnpj: null },
          site: { id: 'site-1', nome: 'SITE-001' },
          profile: { nome: 'Operacional' },
        },
        trainings: [],
        assignments: [],
        pts: [],
        cats: [],
        attachmentLines: [],
        governedDocumentLines: [],
        pendingGovernedDocumentLines: [],
        governedArtifacts: [],
        truncation: {
          limit: 100,
          truncated: false,
          datasets: {
            trainings: false,
            assignments: false,
            pts: false,
            cats: false,
            workers: false,
          },
        },
      });

    const { buffer } = await service.generateEmployeeDossier('user-raw');
    const raw = buffer.toString('latin1');
    expect(raw).not.toContain(rawUuid);
    expect(raw).not.toContain('EMP-001');
    expect(raw).not.toContain('SITE-001');
  });

  it('drawStandardMetadataGrid never leaves a single widow row on a continuation page', () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const calls: Array<{ page: number; text: string }> = [];
    const origText = doc.text.bind(doc) as (...args: unknown[]) => jsPDF;
    doc.text = ((
      text: string | string[],
      x: number,
      y: number,
      options?: unknown,
      transform?: unknown,
    ) => {
      const joined = Array.isArray(text) ? text.join(' ') : String(text);
      calls.push({ page: doc.getCurrentPageInfo().pageNumber, text: joined });
      return origText(text, x, y, options, transform);
    }) as jsPDF['text'];

    const ctx: StandardPdfContext = { doc, y: STANDARD_PDF.contentTopY };
    // Position near bottom so 3 rows fit and 1 would otherwise spill alone
    ctx.y = 228;

    drawStandardMetadataGrid(ctx, 'Grade de metadados', [
      { label: 'Campo 1', value: 'Valor 1' },
      { label: 'Campo 2', value: 'Valor 2' },
      { label: 'Campo 3', value: 'Valor 3' },
      { label: 'Campo 4', value: 'Valor 4' },
      { label: 'Campo 5', value: 'Valor 5' },
      { label: 'Campo 6', value: 'Valor 6' },
      { label: 'Campo 7', value: 'Valor 7' },
      { label: 'Campo 8', value: 'Valor 8' },
    ]);

    const page2Labels = calls.filter(
      (c) => c.page === 2 && /^CAMPO \d+$/.test(c.text),
    );
    if (page2Labels.length > 0) {
      expect(page2Labels.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('falha com erro claro quando a origem pública não está configurada', async () => {
    delete process.env.FRONTEND_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;

    const service = new DossiersService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findByDocument: jest.fn().mockResolvedValue({
          document_code: 'DOS-EMP-2026-0001',
        }),
      } as never,
      { issueToken: jest.fn().mockResolvedValue('tok-123') } as never,
    );

    jest
      .spyOn(
        service as unknown as {
          loadEmployeeDossierBundle: () => Promise<unknown>;
        },
        'loadEmployeeDossierBundle',
      )
      .mockResolvedValue({
        user: {
          id: 'user-no-origin',
          nome: 'Pessoa Teste',
          company_id: 'company-1',
          company: { id: 'company-1', razao_social: 'EMPRESA LTDA' },
        },
        trainings: [],
        assignments: [],
        pts: [],
        cats: [],
        attachmentLines: [],
        governedDocumentLines: [],
        pendingGovernedDocumentLines: [],
        governedArtifacts: [],
      });

    await expect(
      service.generateEmployeeDossier('user-no-origin'),
    ).rejects.toThrow(/origem pública/i);
  });
});
