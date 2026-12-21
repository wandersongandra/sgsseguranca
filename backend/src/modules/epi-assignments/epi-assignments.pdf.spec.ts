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
import { stringContainingMatcher } from '../../../test/helpers/typed-matchers';
import { markAuthorizedStorageReference } from '../../shared/storage/storage-object-reference';

describe('EpiAssignmentsService governed PDF', () => {
  it('gera o snapshot uma vez, escapa HTML e reutiliza o PDF já armazenado', async () => {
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
      },
      company: {} as never,
      epi: { id: 'epi-1', nome: 'Capacete <Seguro>' } as Epi,
      user: { id: 'user-1', nome: 'Pessoa <Teste>' } as User,
      site: { id: 'site-1', nome: 'Obra A' } as never,
      created_at: new Date('2026-08-16T12:00:00.000Z'),
      updated_at: new Date('2026-08-16T12:00:00.000Z'),
    };
    const generateFromHtmlMock = jest
      .fn()
      .mockImplementation((html: string) => {
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).toContain('signature-hash');
        expect(html).not.toContain(
          assignment.assinatura_entrega.signature_data,
        );
        expect(html).not.toContain('<script>alert(1)</script>');
        expect(html).toContain('Assinatura digital');
        expect(html).toContain('16/08/2026 09:00');
        expect(html).not.toContain('2026-08-16T12:00:00.000Z');
        return Buffer.from('%PDF-1.7 synthetic');
      });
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
      {} as never, // sitesRepository — not needed for PDF tests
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
});
