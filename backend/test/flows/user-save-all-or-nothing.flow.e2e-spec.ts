import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { Role } from '../../src/modules/auth/enums/roles.enum';
import { RbacService } from '../../src/modules/rbac/rbac.service';
import { User } from '../../src/modules/users/entities/user.entity';
import { UsersService } from '../../src/modules/users/users.service';
import { describeFlows, syntheticCpf, useFlowKit } from './flow-kit';

/**
 * Salvar uma pessoa grava o cadastro, as obras e o papel. Se a última gravação
 * falhava, as outras ficavam: o CPF já constava como cadastrado, sem o acesso.
 */
describeFlows('Fluxos — cadastro de pessoa grava tudo ou nada', () => {
  const kit = useFlowKit('pessoa-tudo-ou-nada');

  // A limpeza do banco de testes apaga os papéis que as migrations criam.
  beforeAll(async () => {
    const client = new Client({
      connectionString: process.env.DATABASE_MIGRATION_URL,
    });
    await client.connect();
    try {
      await client.query(
        `INSERT INTO roles (name) SELECT unnest($1::text[]) ON CONFLICT (name) DO NOTHING`,
        [[Role.TRABALHADOR, Role.TST]],
      );
    } finally {
      await client.end();
    }
  });

  afterEach(() => jest.restoreAllMocks());

  const failNextRoleSave = () =>
    jest
      .spyOn(kit.getService(RbacService), 'syncUserRoleFromProfileName')
      .mockRejectedValueOnce(new Error('falha simulada ao gravar o papel'));

  /** A leitura de pessoas no banco também depende do alcance de obra. */
  const inCompany = <T>(run: () => Promise<T>) =>
    kit.runInTenant(kit.tenant().companyId, run, undefined, {
      siteScope: 'all',
    });

  const rolesOf = (userId: string) =>
    inCompany(async () => {
      const rows: Array<{ name: string }> = await kit
        .getService(DataSource)
        .query(
          `SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1`,
          [userId],
        );
      return rows.map((row) => row.name);
    });

  it('uma falha no meio não deixa cadastro pela metade, e repetir funciona', async () => {
    const { siteId } = kit.tenant();
    const body = {
      nome: 'Pessoa Inteira',
      cpf: syntheticCpf(20270102),
      identity_type: 'employee_signer',
      profile_id: kit.user(Role.TRABALHADOR).profileId,
      site_id: siteId,
      site_ids: [siteId],
    };

    failNextRoleSave();
    await kit.actors.admin.post('/users', { expect: 500, body });
    const created = await kit.actors.admin.post<{ id: string }>('/users', {
      expect: 201,
      body,
    });

    const { id } = created.body;
    expect(await rolesOf(id)).toEqual([Role.TRABALHADOR]);

    // Na troca de perfil, o cadastro e o papel também mudam juntos. A rota pede
    // confirmação de identidade, então o teste chama o serviço direto.
    const changeProfile = () =>
      inCompany(() =>
        kit.getService(UsersService).update(id, {
          profile_id: kit.user(Role.TST).profileId,
        }),
      );
    failNextRoleSave();
    await expect(changeProfile()).rejects.toThrow('falha simulada');
    const unchanged = await inCompany(() =>
      kit.getService(DataSource).getRepository(User).findOneByOrFail({ id }),
    );
    expect(unchanged.profile_id).toBe(body.profile_id);
    expect(await rolesOf(id)).toEqual([Role.TRABALHADOR]);

    await changeProfile();
    expect(await rolesOf(id)).toEqual([Role.TST]);
  });

  it('sincronizar de novo o mesmo papel não o apaga', async () => {
    const { id } = kit.user(Role.TST);
    for (let round = 0; round < 2; round += 1) {
      await inCompany(() =>
        kit
          .getService(DataSource)
          .transaction((manager) =>
            kit
              .getService(RbacService)
              .syncUserRoleFromProfileName(manager, id, Role.TST),
          ),
      );
    }

    expect(await rolesOf(id)).toEqual([Role.TST]);
  });
});
