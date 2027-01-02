import { Client } from 'pg';
import { describeFlows, useFlowKit } from './flow-kit';

/**
 * Numa empresa grande, os formulários mostravam só as 100 primeiras pessoas: a
 * de número 101 não podia ser escolhida, e nenhuma tela avisava.
 */
describeFlows('Fluxos — escolher pessoas numa empresa grande', () => {
  const kit = useFlowKit('pessoas-opcoes');

  type Option = { id: string; nome: string; site_ids: string[] };
  type Page = { data: Option[]; total: number; lastPage: number };

  it('todos aparecem uma vez só, mesmo com nomes repetidos, e sem dados pessoais', async () => {
    // Nome igual de propósito: sem desempate, a ordem entre páginas não é fixa.
    const client = new Client({
      connectionString: process.env.DATABASE_MIGRATION_URL,
    });
    await client.connect();
    try {
      await client.query(
        `INSERT INTO users (id, nome, company_id, site_id, profile_id, status, identity_type, access_status)
         SELECT gen_random_uuid(), 'Pessoa Repetida', u.company_id, u.site_id, u.profile_id, true, 'employee_signer', 'no_login'
           FROM users u CROSS JOIN generate_series(1, 1050)
          WHERE u.id = $1`,
        [kit.actors.admin.userId],
      );
    } finally {
      await client.end();
    }

    const ids: string[] = [];
    let lastPage = 1;
    let total = 0;
    for (let page = 1; page <= lastPage; page += 1) {
      const { body } = await kit.actors.admin.get<Page>(
        `/users/options?page=${page}`,
        { expect: 200 },
      );
      lastPage = body.lastPage;
      total = body.total;
      ids.push(...body.data.map((person) => person.id));
      for (const person of body.data.slice(0, 3)) {
        expect(Object.keys(person).sort()).toEqual([
          'company_id',
          'funcao',
          'id',
          'nome',
          'profile',
          'site_id',
          'site_ids',
          'status',
        ]);
      }
    }

    expect(lastPage).toBe(2);
    expect(total).toBeGreaterThanOrEqual(1050);
    expect(ids).toHaveLength(total);
    expect(new Set(ids).size).toBe(total);

    // As listas de apoio dos módulos usam a mesma página.
    for (const path of [
      '/epi-assignments/lookups/users',
      '/trainings/lookups/users',
      '/medical-exams/lookups/users',
      '/dds/people',
      '/dids/people',
    ]) {
      const { body } = await kit.actors.admin.get<Page>(path, { expect: 200 });
      expect({ path, count: body.data.length }).toEqual({ path, count: 1000 });
    }

    // A outra empresa não vê ninguém daqui.
    const other = await kit.actors.adminB.get<Page>('/users/options', {
      expect: 200,
    });
    expect(other.body.data.some((person) => ids.includes(person.id))).toBe(
      false,
    );
  });
});
