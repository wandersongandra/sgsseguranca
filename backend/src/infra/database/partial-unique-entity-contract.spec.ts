import { getMetadataArgsStorage } from 'typeorm';
import { Cat } from '../../modules/cats/entities/cat.entity';
import { Company } from '../../modules/companies/entities/company.entity';
import { UserMfaCredential } from '../../modules/auth/entities/user-mfa-credential.entity';
import { DocumentRegistryEntry } from '../../modules/document-registry/entities/document-registry.entity';
import { PhotographicReportDay } from '../../modules/photographic-reports/entities/photographic-report-day.entity';
import { PhotographicReportImage } from '../../modules/photographic-reports/entities/photographic-report-image.entity';
import { Rdo } from '../../modules/rdos/entities/rdo.entity';
import { ServiceOrder } from '../../modules/service-orders/entities/service-order.entity';
import { Site } from '../../modules/sites/entities/site.entity';
import { User } from '../../modules/users/entities/user.entity';
import { PushSubscription } from '../../infra/push/entities/push-subscription.entity';
import { Pt } from '../../modules/pts/entities/pt.entity';
import { Apr } from '../../modules/aprs/entities/apr.entity';
import { Dds } from '../../modules/dds/entities/dds.entity';
import { Arr } from '../../modules/arrs/entities/arr.entity';
import { PhotographicReport } from '../../modules/photographic-reports/entities/photographic-report.entity';
import { NonConformity } from '../../modules/nonconformities/entities/nonconformity.entity';

function getIndex(target: object, name: string) {
  return getMetadataArgsStorage().indices.find(
    (index) => index.target === target && index.name === name,
  );
}

describe('soft-delete unique index entity contract', () => {
  const activeUniqueIndexes: ReadonlyArray<readonly [object, string]> = [
    [Apr, 'UQ_aprs_company_numero_active'],
    [Apr, 'UQ_aprs_verification_code_active'],
    [Dds, 'UQ_dds_document_code_active'],
    [Arr, 'UQ_arrs_document_code_company_active'],
    [PhotographicReport, 'UQ_photographic_reports_company_verification_code'],
    [NonConformity, 'UQ_nonconformities_company_codigo_nc_active'],
    [Company, 'UQ_companies_cnpj_active'],
    [Cat, 'UQ_cats_company_numero_active'],
    [Rdo, 'UQ_rdos_company_numero_active'],
    [ServiceOrder, 'UQ_service_orders_company_numero_active'],
    [PushSubscription, 'UQ_push_subscriptions_endpoint_active'],
    [UserMfaCredential, 'IDX_user_mfa_credentials_user_type_active'],
    [User, 'IDX_users_auth_user_id_active'],
    [User, 'UQ_users_email_company_active'],
    [User, 'UQ_users_cpf_hash_active'],
    [Pt, 'UQ_pts_company_numero'],
    [DocumentRegistryEntry, 'UQ_document_registry_source_active'],
    [PhotographicReportDay, 'UQ_photographic_report_days_report_date_active'],
    [
      PhotographicReportImage,
      'UQ_photographic_report_images_report_order_active',
    ],
  ];

  it.each(activeUniqueIndexes)(
    '%s declares its active-row unique index',
    (target: object, indexName: string) => {
      const index = getIndex(target, indexName);

      expect(index?.unique).toBe(true);
      expect(index?.where).toContain('"deleted_at" IS NULL');
    },
  );

  it('does not reintroduce global CNPJ uniqueness through a column constraint', () => {
    const cnpj = getMetadataArgsStorage().columns.find(
      (column) => column.target === Company && column.propertyName === 'cnpj',
    );

    expect(cnpj?.options.unique).not.toBe(true);
  });

  it('matches public verification-code index keys and predicates to the schema', () => {
    const expected = [
      [
        Apr,
        'UQ_aprs_verification_code_active',
        ['verification_code'],
        '"verification_code" IS NOT NULL AND "deleted_at" IS NULL',
      ],
      [
        Dds,
        'UQ_dds_document_code_active',
        ['document_code'],
        '"document_code" IS NOT NULL AND "deleted_at" IS NULL',
      ],
      [
        Arr,
        'UQ_arrs_document_code_company_active',
        ['company_id', 'document_code'],
        '"document_code" IS NOT NULL AND "deleted_at" IS NULL',
      ],
      [
        PhotographicReport,
        'UQ_photographic_reports_company_verification_code',
        ['company_id', 'verification_code'],
        '"verification_code" IS NOT NULL AND "deleted_at" IS NULL',
      ],
    ] as const;

    for (const [target, name, columns, where] of expected) {
      expect(getIndex(target, name)).toMatchObject({
        unique: true,
        columns,
        where,
      });
    }
  });

  it('declares the composite unique keys required by tenant-scoped foreign keys', () => {
    expect(getIndex(User, 'UQ_users_id_company_id')?.unique).toBe(true);
    expect(getIndex(Site, 'UQ_sites_id_company_id')?.unique).toBe(true);
  });

  it('leaves the expression index for case-insensitive document codes migration-managed', () => {
    expect(
      getIndex(
        DocumentRegistryEntry,
        'UQ_document_registry_module_document_code_ci_active',
      ),
    ).toMatchObject({ synchronize: false });
  });
});
