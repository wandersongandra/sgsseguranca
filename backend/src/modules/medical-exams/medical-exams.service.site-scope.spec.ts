import type { Repository } from 'typeorm';
import { MedicalExamsService } from './medical-exams.service';
import type { MedicalExam } from './entities/medical-exam.entity';
import type { TenantService } from '../../shared/tenant/tenant.service';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const SITE_IDS = [
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
];

function makeQueryBuilder() {
  const qb = {
    leftJoin: jest.fn(),
    leftJoinAndSelect: jest.fn(),
    select: jest.fn(),
    addSelect: jest.fn(),
    where: jest.fn(),
    andWhere: jest.fn(),
    orderBy: jest.fn(),
    addOrderBy: jest.fn(),
    skip: jest.fn(),
    take: jest.fn(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    getMany: jest.fn().mockResolvedValue([]),
    getOne: jest.fn().mockResolvedValue(null),
  };
  for (const key of Object.keys(qb) as Array<keyof typeof qb>) {
    if (!key.startsWith('get')) {
      qb[key].mockReturnValue(qb);
    }
  }
  return qb;
}

describe('MedicalExamsService — site-restricted reads', () => {
  it('lists exams of users linked to an authorized site, not only by primary site', async () => {
    const qb = makeQueryBuilder();
    const repository = { createQueryBuilder: jest.fn(() => qb) };
    const tenantService = {
      getTenantId: jest.fn(() => COMPANY_ID),
      isSuperAdmin: jest.fn(() => false),
      getContext: jest.fn(() => ({
        companyId: COMPANY_ID,
        userId: '44444444-4444-4444-8444-444444444444',
        isSuperAdmin: false,
        siteScope: 'single' as const,
        siteIds: SITE_IDS,
      })),
    };
    const service = new MedicalExamsService(
      repository as unknown as Repository<MedicalExam>,
      tenantService as unknown as TenantService,
    );

    await service.findPaginated({ page: 1, limit: 20 });

    const andWhereCalls = qb.andWhere.mock.calls as Array<[unknown, unknown?]>;
    const siteScopeCall = andWhereCalls.find(
      ([condition]) =>
        typeof condition === 'string' && condition.includes('user_sites'),
    );
    expect(siteScopeCall).toBeDefined();
    expect(siteScopeCall?.[0]).toContain(
      '"user"."site_id" IN (:...scopeSiteIds)',
    );
    expect(siteScopeCall?.[1]).toEqual({
      scopeSiteIds: SITE_IDS,
      scopeCompanyId: COMPANY_ID,
    });
  });
});
