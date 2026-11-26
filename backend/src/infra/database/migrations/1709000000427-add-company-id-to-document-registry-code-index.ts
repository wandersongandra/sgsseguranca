import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * F22 — adiciona `company_id` ao índice único de document_code no document_registry.
 *
 * O índice anterior era apenas em (module, upper(document_code)), sem company_id.
 * Dois tenants com o mesmo nr_codigo (ex: "NR35") e o mesmo ano geravam o mesmo
 * document_code (ex: "TRN-2024-NR35"), e o segundo insert esbarrava na constraint.
 *
 * O novo índice é (company_id, module, upper(document_code)), mantendo unicidade
 * dentro do mesmo tenant, mas permitindo que tenants distintos usem os mesmos
 * códigos de documento.
 */
export class AddCompanyIdToDocumentRegistryCodeIndex1709000000427
  implements MigrationInterface
{
  public transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX CONCURRENTLY IF EXISTS "UQ_document_registry_module_document_code_ci_active"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "UQ_document_registry_module_document_code_ci_active"
       ON "document_registry" ("company_id", "module", upper("document_code"::text))
       WHERE "deleted_at" IS NULL AND "document_code" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX CONCURRENTLY IF EXISTS "UQ_document_registry_module_document_code_ci_active"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "UQ_document_registry_module_document_code_ci_active"
       ON "document_registry" ("module", upper("document_code"::text))
       WHERE "deleted_at" IS NULL AND "document_code" IS NOT NULL`,
    );
  }
}
