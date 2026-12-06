import { getMetadataArgsStorage } from 'typeorm';
import { Dds } from '../../modules/dds/entities/dds.entity';
import { Rdo } from '../../modules/rdos/entities/rdo.entity';
import { Signature } from '../../modules/signatures/entities/signature.entity';

describe('database entity column contracts', () => {
  it('maps signatures.user_id to the UUID type used by the schema', () => {
    const userIdColumn = getMetadataArgsStorage().columns.find(
      (column) =>
        column.target === Signature && column.propertyName === 'user_id',
    );

    expect(userIdColumn?.options.type).toBe('uuid');
  });

  it('keeps DDS site_id required as declared by the database schema', () => {
    const metadata = getMetadataArgsStorage();
    const siteIdColumn = metadata.columns.find(
      (column) => column.target === Dds && column.propertyName === 'site_id',
    );
    const siteRelation = metadata.relations.find(
      (relation) => relation.target === Dds && relation.propertyName === 'site',
    );

    expect(siteIdColumn?.options.type).toBe('uuid');
    expect(siteIdColumn?.options.nullable).not.toBe(true);
    expect(siteRelation?.options.nullable).toBe(false);
    expect(siteRelation?.options.onDelete).toBeUndefined();
  });

  it('keeps RDO site and responsible references nullable as declared by the schema', () => {
    const metadata = getMetadataArgsStorage();
    for (const propertyName of ['site_id', 'responsavel_id']) {
      const column = metadata.columns.find(
        (candidate) =>
          candidate.target === Rdo && candidate.propertyName === propertyName,
      );

      expect(column?.options.nullable).toBe(true);
    }
  });
});
