import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A ARR passa a ser guardada por 5 anos, como a APR e a PT (NR-35, 35.3.1 "j").
 *
 * O prazo é gravado no registro na emissão do PDF, então as ARRs já emitidas
 * continuariam com 2 anos e seriam descartadas antes da hora. A migration só
 * estende: não encurta prazo maior, não toca em ARR já descartada e não altera
 * o documento.
 */
export class ExtendArrDocumentRetention1709000000433 implements MigrationInterface {
  name = 'ExtendArrDocumentRetention1709000000433';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      queryRunner.connection.options.type === 'sqlite' ||
      queryRunner.connection.options.type === 'better-sqlite3'
    ) {
      return;
    }

    await queryRunner.query(`
      UPDATE public.document_registry
      SET expires_at = document_date + INTERVAL '1825 days'
      WHERE module = 'arr'
        AND status = 'ACTIVE'
        AND expires_at < document_date + INTERVAL '1825 days'
    `);
  }

  public async down(): Promise<void> {
    // Voltar aos 2 anos faria a rotina diária apagar PDFs que a norma manda guardar.
  }
}
