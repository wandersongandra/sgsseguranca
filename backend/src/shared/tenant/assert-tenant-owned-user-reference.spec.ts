import { NotFoundException } from '@nestjs/common';
import { In, type FindOneOptions, type Repository } from 'typeorm';
import type { User } from '../../modules/users/entities/user.entity';
import { assertTenantOwnedUserReference } from './assert-tenant-owned-user-reference';

describe('assertTenantOwnedUserReference', () => {
  const companyId = 'company-1';
  const userId = 'user-1';
  const siteIds = ['site-2', 'site-3'];
  const scope = {
    companyId,
    hasCompanyWideAccess: false,
    siteIds,
  };

  const createRepository = () => {
    const findOne = jest.fn<Promise<User | null>, [FindOneOptions<User>]>();
    const repository = { findOne } as Pick<Repository<User>, 'findOne'>;
    return { findOne, repository };
  };

  it('accepts a user linked to an authorized site through user_sites', async () => {
    const { findOne, repository } = createRepository();
    findOne.mockResolvedValue({ id: userId } as User);

    await expect(
      assertTenantOwnedUserReference(repository, userId, scope),
    ).resolves.toMatchObject({ id: userId });

    expect(findOne).toHaveBeenCalledTimes(1);
    expect(findOne.mock.calls[0]?.[0].where).toEqual([
      {
        id: userId,
        company_id: companyId,
        site_id: In(siteIds),
      },
      {
        id: userId,
        company_id: companyId,
        site_links: {
          company_id: companyId,
          site_id: In(siteIds),
        },
      },
    ]);
  });

  it('rejects a user outside the tenant when neither site membership matches', async () => {
    const { findOne, repository } = createRepository();
    findOne.mockResolvedValue(null);

    await expect(
      assertTenantOwnedUserReference(repository, userId, scope),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(findOne).toHaveBeenCalledTimes(1);
    expect(findOne.mock.calls[0]?.[0].where).toEqual([
      {
        id: userId,
        company_id: companyId,
        site_id: In(siteIds),
      },
      {
        id: userId,
        company_id: companyId,
        site_links: {
          company_id: companyId,
          site_id: In(siteIds),
        },
      },
    ]);
  });

  it('keeps company-wide access independent of site membership', async () => {
    const { findOne, repository } = createRepository();
    findOne.mockResolvedValue({ id: userId } as User);

    await expect(
      assertTenantOwnedUserReference(repository, userId, {
        ...scope,
        hasCompanyWideAccess: true,
        siteIds: [],
      }),
    ).resolves.toMatchObject({ id: userId });

    expect(findOne).toHaveBeenCalledTimes(1);
    expect(findOne.mock.calls[0]?.[0].where).toEqual({
      id: userId,
      company_id: companyId,
    });
  });
});
