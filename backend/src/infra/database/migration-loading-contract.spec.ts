import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { ConnectionMetadataBuilder } from 'typeorm/connection/ConnectionMetadataBuilder';

// O TypeORM trata TODA função exportada por um arquivo de migration como uma
// migration. Uma auxiliar exportada vira uma "migration" sem `up()`:
// `migration:run` falha e o guard de produção a considera pendente.
describe('carregamento das migrations pelo TypeORM', () => {
  it('carrega só classes de migration', async () => {
    const builder = new ConnectionMetadataBuilder(
      new DataSource({ type: 'postgres' }),
    );

    const migrations = await builder.buildMigrations([
      join(__dirname, 'migrations', '*.ts').replace(/\\/g, '/'),
    ]);

    expect(migrations.length).toBeGreaterThan(300);
    expect(
      migrations
        .filter((migration) => typeof migration.up !== 'function')
        .map((migration) => migration.constructor.name),
    ).toEqual([]);
  }, 15_000);
});
