import { Repository } from 'typeorm';
import { DocumentGovernanceService } from '../document-registry/document-governance.service';
import { AuditService } from '../audit-trail/audit.service';
import { SignatureTimestampService } from '../../shared/services/signature-timestamp.service';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { PdfService } from '../../shared/services/pdf.service';
import { TenantService } from '../../shared/tenant/tenant.service';
import { Epi } from '../epis/entities/epi.entity';
import { User } from '../users/entities/user.entity';
import { EpiAssignment } from './entities/epi-assignment.entity';
import { EpiAssignmentsService } from './epi-assignments.service';
import {
  buildEpiAssignmentPdfHtml,
  buildEpiDocumentCode,
  type EpiAssignmentPdfData,
} from './epi-assignment-pdf.template';
import { stringContainingMatcher } from '../../../test/helpers/typed-matchers';
import { markAuthorizedStorageReference } from '../../shared/storage/storage-object-reference';

const VALID_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADIAAAAKCAIAAAB5dJomAAAAI0lEQVR4nGP4PygBw0A7ADsYdRYpYNRZpIBRZ5ECRp1FCgAAlEvWcDfvsVIAAAAASUVORK5CYII=';

describe('EpiAssignmentsService governed PDF', () => {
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

  it('gera o snapshot uma vez, escapa HTML, aplica rodapé unificado e reutiliza o PDF já armazenado', async () => {
    const assignment: EpiAssignment = {
      id: '11111111-1111-4111-8111-111111111111',
      company_id: 'company-1',
      epi_id: 'epi-1',
      user_id: 'user-1',
      site_id: 'site-1',
      ca: 'CA-123',
      validade_ca: new Date('2027-01-01'),
      quantidade: 2,
      status: 'entregue',
      entregue_em: new Date('2026-08-16T12:00:00.000Z'),
      observacoes: '<script>alert(1)</script>',
      assinatura_entrega: {
        signer_name: 'Colaborador',
        signature_data: '<img src="https://attacker.invalid/collect">',
        signature_type: 'digital',
        signature_hash: 'signature-hash',
        timestamp_token: 'timestamp-token',
        timestamp_issued_at: '2026-08-16T12:00:00.000Z',
        timestamp_authority: 'internal-timestamp-authority',
        timestamp_token_version: 'v1',
      },
      company: {
        id: 'company-1',
        razao_social: 'Empresa Teste Ltda',
        cnpj: '12345678000199',
      } as never,
      epi: { id: 'epi-1', nome: 'Capacete <Seguro>' } as Epi,
      user: { id: 'user-1', nome: 'Pessoa <Teste>' } as User,
      site: { id: 'site-1', nome: 'Obra A' } as never,
      created_at: new Date('2026-08-16T12:00:00.000Z'),
      updated_at: new Date('2026-08-16T12:00:00.000Z'),
    };
    const generateFromHtmlMock = jest
      .fn()
      .mockImplementation(
        (html: string, pdfOptions?: { footerTemplate?: string }) => {
          expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
          expect(html).not.toContain(
            assignment.assinatura_entrega.signature_data,
          );
          expect(html).not.toContain('<script>alert(1)</script>');
          expect(html).toContain('Assinatura do trabalhador');
          expect(html).not.toContain('Prova de assinatura');
          expect(html).toContain('Assinatura eletrônica');
          expect(html).not.toContain('Assinatura digital');
          expect(html).not.toContain('signature-hash');
          expect(html).not.toContain('Autoridade do carimbo');
          expect(html).not.toContain('Versão do carimbo');
          expect(html).not.toContain('Este PDF é um snapshot imutável');
          expect(html).not.toContain('Tenant resolvido no servidor');
          expect(html).toContain('16/08/2026 09:00');
          expect(html).not.toContain('2026-08-16T12:00:00.000Z');
          expect(pdfOptions?.footerTemplate).toContain('Emitido pelo SGS');
          expect(pdfOptions?.footerTemplate).toContain('Gerado em ');
          expect(pdfOptions?.footerTemplate).toContain(
            `ID ${buildEpiDocumentCode(assignment.id)}`,
          );
          expect(pdfOptions?.footerTemplate).toContain(
            'Documento eletrônico SGS',
          );
          return Buffer.from('%PDF-1.7 synthetic');
        },
      );
    const pdfService = {
      generateFromHtml: generateFromHtmlMock,
    } as unknown as PdfService;
    const uploadFileMock = jest.fn().mockResolvedValue(undefined);
    const storage: Pick<
      DocumentStorageService,
      | 'generateDocumentKey'
      | 'referenceForExistingObject'
      | 'uploadFile'
      | 'uploadFileWithCapability'
      | 'deleteFile'
      | 'getSignedUrl'
    > = {
      generateDocumentKey: jest
        .fn()
        .mockReturnValue(
          'documents/company-1/epi/sites/site-1/11111111-1111-4111-8111-111111111111/file.pdf',
        ),
      referenceForExistingObject: jest.fn(
        (
          key: string,
          owner: { resourceType: string; resourceId: string },
          purpose: string,
        ) => ({
          tenantId: 'company-1',
          key,
          owner,
          purpose,
          legacy: !key.startsWith('documents/company-1/'),
        }),
      ),
      uploadFile: uploadFileMock,
      uploadFileWithCapability: jest.fn((reference) =>
        Promise.resolve(markAuthorizedStorageReference(reference)),
      ),
      deleteFile: jest.fn().mockResolvedValue(undefined),
      getSignedUrl: jest
        .fn()
        .mockResolvedValue('https://storage.invalid/signed'),
    };
    const registerFinalDocumentMock = jest
      .fn()
      .mockResolvedValue({ hash: 'pdf-hash', registryEntry: {} });
    const governance = {
      registerFinalDocument: registerFinalDocumentMock,
    } as unknown as DocumentGovernanceService;
    const service = new EpiAssignmentsService(
      {} as Repository<EpiAssignment>,
      {} as Repository<Epi>,
      {} as never,
      {} as Repository<User>,
      {} as TenantService,
      {} as SignatureTimestampService,
      {} as AuditService,
      storage as unknown as DocumentStorageService,
      pdfService,
      governance,
    );
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValueOnce(assignment)
      .mockResolvedValueOnce({
        ...assignment,
        pdf_file_key: 'documents/company-1/epi/final.pdf',
      });
    jest.spyOn(service, 'getPdfAccess').mockResolvedValue({
      entityId: assignment.id,
      hasFinalPdf: true,
      availability: 'ready',
      message: 'PDF final governado disponível para acesso.',
      degraded: false,
      fileKey:
        'documents/company-1/epi/sites/site-1/11111111-1111-4111-8111-111111111111/file.pdf',
      folderPath: 'documents/company-1/epi/sites/site-1',
      originalName: 'EPI_ficha.pdf',
      url: 'https://storage.invalid/signed',
    });

    const result = await service.generateFinalPdf(assignment.id, 'actor-1');

    expect(result).toMatchObject({
      generated: true,
      hasFinalPdf: true,
      availability: 'ready',
      url: 'https://storage.invalid/signed',
    });
    expect(storage.referenceForExistingObject).toHaveBeenCalledWith(
      expect.stringContaining('documents/company-1/epi/sites/site-1/'),
      {
        resourceType: 'epi',
        resourceId: assignment.id,
      },
      'p1-document-storage-uploadFile',
    );
    expect(storage.uploadFileWithCapability).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'company-1',
        key: stringContainingMatcher('documents/company-1/epi/sites/site-1/'),
        purpose: 'p1-document-storage-uploadFile',
      }),
      expect.any(Buffer),
      'application/pdf',
    );
    expect(registerFinalDocumentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'company-1',
        module: 'epi',
        entityId: assignment.id,
        createdBy: 'actor-1',
      }),
    );

    const repeatedResult = await service.generateFinalPdf(
      assignment.id,
      'actor-2',
    );

    expect(repeatedResult).toMatchObject({
      generated: false,
      hasFinalPdf: true,
      availability: 'ready',
      url: 'https://storage.invalid/signed',
    });
    expect(generateFromHtmlMock).toHaveBeenCalledTimes(1);
    expect(storage.uploadFileWithCapability).toHaveBeenCalledTimes(1);
    expect(registerFinalDocumentMock).toHaveBeenCalledTimes(1);
  });

  it('falha antes de armazenar o PDF oficial quando a origem pública está ausente', async () => {
    delete process.env.FRONTEND_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;

    const assignment = {
      id: '33333333-3333-4333-8333-333333333333',
      company_id: 'company-1',
      epi_id: 'epi-1',
      user_id: 'user-1',
      site_id: 'site-1',
      ca: 'CA-123',
      status: 'entregue',
      entregue_em: new Date('2026-08-16T12:00:00.000Z'),
      assinatura_entrega: {
        signer_name: 'Colaborador',
        signature_data: VALID_PNG_DATA_URI,
        signature_type: 'drawn',
        signature_hash: 'signature-hash',
        timestamp_issued_at: '2026-08-16T12:00:00.000Z',
      },
      company: {
        id: 'company-1',
        razao_social: 'Empresa Teste Ltda',
        cnpj: '12345678000199',
      },
      epi: { id: 'epi-1', nome: 'Capacete' },
      user: { id: 'user-1', nome: 'Pessoa Teste' },
      site: { id: 'site-1', nome: 'Obra A' },
    } as unknown as EpiAssignment;

    const storage = {
      generateDocumentKey: jest.fn(),
      referenceForExistingObject: jest.fn(),
      uploadFile: jest.fn(),
      uploadFileWithCapability: jest.fn(),
      deleteFile: jest.fn(),
      getSignedUrl: jest.fn(),
    };
    const pdfService = {
      generateFromHtml: jest.fn(),
    };
    const governance = {
      registerFinalDocument: jest.fn(),
    };
    const grantService = {
      issueToken: jest.fn().mockResolvedValue('tok-epi-1'),
    };

    const service = new EpiAssignmentsService(
      {} as Repository<EpiAssignment>,
      {} as Repository<Epi>,
      {} as never,
      {} as Repository<User>,
      {} as TenantService,
      {} as SignatureTimestampService,
      {} as AuditService,
      storage as unknown as DocumentStorageService,
      pdfService as unknown as PdfService,
      governance as unknown as DocumentGovernanceService,
      grantService as never,
    );
    jest.spyOn(service, 'findOne').mockResolvedValueOnce(assignment);

    await expect(
      service.generateFinalPdf(assignment.id, 'actor-1'),
    ).rejects.toThrow(/origem pública/i);
    expect(pdfService.generateFromHtml).not.toHaveBeenCalled();
    expect(storage.uploadFileWithCapability).not.toHaveBeenCalled();
    expect(governance.registerFinalDocument).not.toHaveBeenCalled();
  });

  it('PR 5 seção 5: cabeçalho #1F4E79 sem caixa interna, assinatura inline 70x15 mm, PIN e proteção LGPD', () => {
    const baseData: EpiAssignmentPdfData = {
      id: '22222222-2222-4222-8222-222222222222',
      company_id: 'company-1',
      quantidade: 1,
      ca: '12345',
      validade_ca: '2027-06-01',
      entregue_em: '2026-12-22T12:00:00.000Z',
      observacoes: 'Entrega regular.',
      company: {
        razao_social: 'Empresa Teste Ltda',
        cnpj: '12345678000199',
      },
      site: { nome: 'Obra Norte' },
      user: { nome: 'João Trabalhador' },
      epi: { nome: 'Capacete Classe B' },
      assinatura_entrega: {
        signer_name: 'João Trabalhador',
        signature_data: VALID_PNG_DATA_URI,
        signature_type: 'drawn',
        signature_hash: 'a'.repeat(64),
        timestamp_issued_at: '2026-12-22T12:00:00.000Z',
        timestamp_authority: 'sgs-internal',
        timestamp_token_version: 'v1',
      },
    };

    const drawnHtml = buildEpiAssignmentPdfHtml(baseData, 'EPI-2026-0001', {
      generatedAt: '2026-12-22T12:00:00.000Z',
      validationUrl:
        'https://app.sgsseguranca.invalid/validar/EPI-2026-0001?token=' +
        'A'.repeat(43),
    });

    // Cabeçalho #1F4E79 sem caixa interna .header-status-box
    expect(drawnHtml).toContain('background: var(--brand);');
    expect(drawnHtml).not.toContain('background: var(--navy);');
    expect(drawnHtml).not.toContain('header-status-box');
    // Assinatura inline com limite 70x15 mm e proporção preservada
    expect(drawnHtml).toContain('Assinatura do trabalhador');
    expect(drawnHtml).not.toContain('Prova de assinatura');
    expect(drawnHtml).toContain(`src="${VALID_PNG_DATA_URI}"`);
    expect(drawnHtml).toContain('max-width: 70mm');
    expect(drawnHtml).toContain('max-height: 15mm');
    expect(drawnHtml).toContain('Assinatura desenhada');
    expect(drawnHtml).toContain('22/12/2026 09:00');
    expect(drawnHtml).not.toContain('a'.repeat(64));
    expect(drawnHtml).not.toContain('Autoridade do carimbo');
    expect(drawnHtml).not.toContain('Versão do carimbo');
    expect(drawnHtml).not.toContain('Este PDF é um snapshot imutável');
    expect(drawnHtml).not.toContain('Tenant resolvido no servidor');

    // PIN (hmac) imprime "PIN confirmado" sem imagem e sem hash
    const pinHtml = buildEpiAssignmentPdfHtml(
      {
        ...baseData,
        assinatura_entrega: {
          ...baseData.assinatura_entrega,
          signature_type: 'hmac',
          signature_data: 'b'.repeat(64),
          signature_hash: 'b'.repeat(64),
        },
      },
      'EPI-2026-0002',
      { generatedAt: '2026-12-22T12:00:00.000Z' },
    );
    expect(pinHtml).toContain('PIN confirmado');
    expect(pinHtml).toContain('Assinatura eletrônica por PIN');
    expect(pinHtml).not.toContain('<img class="signature-image"');
    expect(pinHtml).not.toContain('b'.repeat(64));

    // Rejeita SVG ou URL externa em signature_data
    const svgHtml = buildEpiAssignmentPdfHtml(
      {
        ...baseData,
        assinatura_entrega: {
          ...baseData.assinatura_entrega,
          signature_data: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        },
      },
      'EPI-2026-0003',
    );
    expect(svgHtml).not.toContain('data:image/svg+xml');
    expect(svgHtml).not.toContain('<img class="signature-image"');

    // Titular anonimizado pela LGPD não exibe imagem mesmo se signature_data contiver data:image
    const lgpdHtml = buildEpiAssignmentPdfHtml(
      {
        ...baseData,
        nome_trabalhador: 'João Trabalhador (retido)',
        user: { nome: 'Titular excluído (LGPD)' },
        assinatura_entrega: {
          ...baseData.assinatura_entrega,
          signature_data: VALID_PNG_DATA_URI,
        },
      },
      'EPI-2026-0004',
    );
    expect(lgpdHtml).not.toContain(VALID_PNG_DATA_URI);
    expect(lgpdHtml).toContain('Assinatura registrada');
  });
});
