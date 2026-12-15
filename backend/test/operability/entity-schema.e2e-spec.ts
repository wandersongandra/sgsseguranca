/**
 * Entity and schema agreement.
 *
 * Boots the application against the schema rebuilt from migrations and checks
 * that every column TypeORM maps (including soft-delete, version and relation
 * columns) exists in the table, view or materialized view the entity points
 * to. A mapped column the migrations never created breaks every query on that
 * entity at runtime ("column X does not exist"), and no unit test sees it
 * because unit tests mock the repository.
 */
import type { EntityMetadata } from 'typeorm';
import { TestApp } from '../helpers/test-app';

const describeE2E =
  process.env.E2E_INFRA_AVAILABLE === 'false' ? describe.skip : describe;

function qualifiedName(metadata: EntityMetadata): string {
  const schema = metadata.schema ?? 'public';
  return `"${schema.replace(/"/g, '""')}"."${metadata.tableName.replace(/"/g, '""')}"`;
}

describeE2E('Entity and schema agreement', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await TestApp.create();
  }, 300_000);

  afterAll(async () => {
    await testApp?.close();
  });

  it('maps every entity column to a column that exists in the database', async () => {
    const problems: string[] = [];
    const metadatas = testApp.dataSource.entityMetadatas.filter(
      (metadata) =>
        metadata.tableType !== 'entity-child' && !metadata.expression,
    );

    for (const metadata of metadatas) {
      const rows: Array<{ attname: string }> = await testApp.dataSource.query(
        `SELECT attname
           FROM pg_attribute
          WHERE attrelid = to_regclass($1)
            AND attnum > 0
            AND NOT attisdropped`,
        [qualifiedName(metadata)],
      );
      if (rows.length === 0) {
        problems.push(
          `${metadata.name}: relation ${qualifiedName(metadata)} not found`,
        );
        continue;
      }
      const existing = new Set(rows.map((row) => row.attname));
      for (const column of metadata.columns) {
        if (!existing.has(column.databaseName)) {
          problems.push(
            `${metadata.name}.${column.propertyPath}: column "${column.databaseName}" not found in ${qualifiedName(metadata)}`,
          );
        }
      }
    }

    expect(metadatas.length).toBeGreaterThanOrEqual(50);
    expect(problems).toEqual([]);
  });
});
