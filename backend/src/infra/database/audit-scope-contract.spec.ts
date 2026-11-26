import { setRoleGatedAdminContext } from '../../../scripts/lib/rls-role-gate.js';

describe('database audit scope contract', () => {
  it('sets the admin GUC only for the approved role-gated scope', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };

    await expect(
      setRoleGatedAdminContext(client, {
        role_gated_global_access: true,
      }),
    ).resolves.toBe(true);
    expect(client.query).toHaveBeenCalledTimes(1);

    client.query.mockClear();
    await expect(
      setRoleGatedAdminContext(client, {
        role_gated_global_access: false,
      }),
    ).resolves.toBe(false);
    expect(client.query).not.toHaveBeenCalled();

    await expect(
      setRoleGatedAdminContext(client, {
        role_gated_global_access: false,
      }),
    ).resolves.toBe(false);
    expect(client.query).not.toHaveBeenCalled();
  });
});
