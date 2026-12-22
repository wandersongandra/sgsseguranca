import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cinco anos depois de 29/02 não há 29/02: o prazo vence em 01/03, como na
 * emissão. O PostgreSQL recuaria para 28/02.
 */
const FIVE_YEARS_AFTER_DOCUMENT = `document_date + INTERVAL '5 years'
        + CASE WHEN to_char(document_date, 'MM-DD') = '02-29'
            THEN INTERVAL '1 day' ELSE INTERVAL '0 days' END`;

/**
 * A ficha de EPI e o certificado de treinamento passam a ser guardados por 20
 * anos, como o PPP (IN INSS 128/2022, art. 284, § 9º).
 *
 * Os demais prazos de 5 anos eram gravados como 1825 dias corridos e venciam um
 * ou dois dias antes dos 5 anos de calendário que a NR-35 pede; também são
 * acertados aqui.
 *
 * O prazo é gravado no registro na emissão do PDF, então documento já emitido
 * precisa desta correção. Só estende: não encurta prazo, não toca em documento
 * já descartado e não altera o PDF.
 */
export class ExtendEpiAndTrainingDocumentRetention1709000000434 implements MigrationInterface {
  name = 'ExtendEpiAndTrainingDocumentRetention1709000000434';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      queryRunner.connection.options.type === 'sqlite' ||
      queryRunner.connection.options.type === 'better-sqlite3'
    ) {
      return;
    }

    await queryRunner.query(`
      UPDATE public.document_registry
      SET expires_at = document_date + INTERVAL '20 years'
      WHERE module IN ('epi', 'training')
        AND status = 'ACTIVE'
        AND expires_at < document_date + INTERVAL '20 years'
    `);

    await queryRunner.query(`
      UPDATE public.document_registry
      SET expires_at = ${FIVE_YEARS_AFTER_DOCUMENT}
      WHERE status = 'ACTIVE'
        AND expires_at >= document_date + INTERVAL '1825 days'
        AND expires_at < ${FIVE_YEARS_AFTER_DOCUMENT}
    `);
  }

  public async down(): Promise<void> {
    // Voltar aos prazos menores faria a rotina diária apagar PDFs antes da hora.
  }
}
