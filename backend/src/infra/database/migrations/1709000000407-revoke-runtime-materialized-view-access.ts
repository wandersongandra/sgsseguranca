import { MigrationInterface, QueryRunner } from 'typeorm';

const MATERIALIZED_VIEWS = [
  'company_dashboard_metrics',
  'apr_risk_rankings',
] as const;

export class RevokeRuntimeMaterializedViewAccess1709000000407 implements MigrationInterface {
  name = 'RevokeRuntimeMaterializedViewAccess1709000000407';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ current_user: currentUser }] = (await queryRunner.query(
      'SELECT current_user',
    )) as Array<{ current_user: string }>;
    const relations = (await queryRunner.query(
      `
      SELECT c.relname AS name, c.relkind, owner_role.rolname AS owner
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_roles owner_role ON owner_role.oid = c.relowner
      WHERE n.nspname = 'public'
        AND c.relname = ANY($1::text[])
    `,
      [[...MATERIALIZED_VIEWS]],
    )) as Array<{
      name: string;
      relkind: string;
      owner: string;
    }>;

    for (const viewName of MATERIALIZED_VIEWS) {
      const relation = relations.find(({ name }) => name === viewName);
      if (!relation) continue;
      if (relation.relkind !== 'm') {
        throw new Error(
          `0407 expected public.${viewName} to be a materialized view`,
        );
      }
      if (relation.owner === 'sgs_app') {
        if (currentUser === 'sgs_app') {
          throw new Error(
            `0407 cannot remove runtime ownership of public.${viewName} using sgs_app`,
          );
        }
        await queryRunner.query(
          `ALTER MATERIALIZED VIEW public."${viewName}" OWNER TO CURRENT_USER`,
        );
      }
      await queryRunner.query(
        `REVOKE ALL PRIVILEGES ON TABLE public."${viewName}" FROM PUBLIC`,
      );
      await queryRunner.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_app') THEN
            EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public."${viewName}" FROM sgs_app';
          END IF;
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sgs_admin') THEN
            GRANT SELECT ON TABLE public."${viewName}" TO sgs_admin;
          END IF;
        END $$
      `);
    }
  }

  public async down(): Promise<void> {
    // Não reabre acesso cross-tenant ao runtime em rollback automático.
  }
}
