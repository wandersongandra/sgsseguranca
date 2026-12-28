import { getMetadataArgsStorage } from 'typeorm';
import { encryptedTextTransformer } from '../../../shared/security/encrypted-column.transformer';
import { MedicalExam } from './medical-exam.entity';

describe('MedicalExam entity metadata', () => {
  it('decrypts sensitive fields for every TypeORM repository consumer', () => {
    const columns = getMetadataArgsStorage().columns.filter(
      (column) => column.target === MedicalExam,
    );

    for (const propertyName of [
      'resultado',
      'medico_responsavel',
      'crm_medico',
      'observacoes',
      'resultado_auditoria',
      'notas_auditoria',
    ]) {
      const column = columns.find(
        (entry) => entry.propertyName === propertyName,
      );

      expect(column?.options.transformer).toBe(encryptedTextTransformer);
    }
  });

  it('preserves the varchar database type used by existing migrations', () => {
    const columns = getMetadataArgsStorage().columns.filter(
      (column) => column.target === MedicalExam,
    );

    expect(
      columns.find((column) => column.propertyName === 'resultado_auditoria')
        ?.options.type,
    ).toBe('varchar');

    const annexVColumn = columns.find(
      (column) => column.propertyName === 'exposicao_anexo_v',
    );
    expect(annexVColumn?.options.type).toBe('varchar');
    expect(annexVColumn?.options.default).toBe('nenhuma');
  });
});
