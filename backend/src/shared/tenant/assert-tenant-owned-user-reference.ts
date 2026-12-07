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

  const user = await usersRepository.findOne({
    where: {
      id: userId,
      company_id: scope.companyId,
      ...(!scope.hasCompanyWideAccess ? { site_id: In(scope.siteIds) } : {}),
    },
    select: { id: true },
  });

  if (!user) {
    throw new NotFoundException('Referência não encontrada.');
  }

  return user;
}
