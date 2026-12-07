import { NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import type { Repository } from 'typeorm';
import type { User } from '../../modules/users/entities/user.entity';
import type { ResolvedSiteAccessScope } from './site-access-scope.util';

type UserOwnershipScope = Pick<
  ResolvedSiteAccessScope,
  'companyId' | 'hasCompanyWideAccess' | 'siteIds'
>;

export async function assertTenantOwnedUserReference(
  usersRepository: Pick<Repository<User>, 'findOne'>,
  userId: string | null | undefined,
  scope: UserOwnershipScope,
): Promise<User | null> {
  if (userId == null) {
    return null;
  }

  const companyScopedWhere = {
    id: userId,
    company_id: scope.companyId,
  };

  const where = scope.hasCompanyWideAccess
    ? companyScopedWhere
    : [
        {
          ...companyScopedWhere,
          site_id: In(scope.siteIds),
        },
        {
          ...companyScopedWhere,
          site_links: {
            company_id: scope.companyId,
            site_id: In(scope.siteIds),
          },
        },
      ];

  const user = await usersRepository.findOne({
    where,
    select: { id: true },
  });

  if (!user) {
    throw new NotFoundException('Referência não encontrada.');
  }

  return user;
}
