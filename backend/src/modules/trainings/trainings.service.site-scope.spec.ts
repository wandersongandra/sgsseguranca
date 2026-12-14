import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { In } from 'typeorm';
import { TrainingsService } from './trainings.service';
import { Training } from './entities/training.entity';
import { TenantService } from '../../shared/tenant/tenant.service';
import { DocumentStorageService } from '../../shared/services/document-storage.service';
import { MetricsService } from '../../shared/observability/metrics.service';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { DocumentGovernanceService } from '../document-registry/document-governance.service';
import { DocumentRegistryService } from '../document-registry/document-registry.service';
import { SignaturesService } from '../signatures/signatures.service';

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
  };
  for (const key of Object.keys(qb) as Array<keyof typeof qb>) {
    if (!key.startsWith('get')) {
      qb[key].mockReturnValue(qb);
    }
  }
  return qb;
}

describe('TrainingsService — site-restricted reads', () => {
  let service: TrainingsService;
  const qb = makeQueryBuilder();
  const repository = {
    createQueryBuilder: jest.fn(() => qb),
    count: jest.fn().mockResolvedValue(0),
    find: jest.fn().mockResolvedValue([]),
  };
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

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TrainingsService,
        { provide: getRepositoryToken(Training), useValue: repository },
        { provide: TenantService, useValue: tenantService },
        { provide: DocumentStorageService, useValue: {} },
        { provide: DocumentGovernanceService, useValue: {} },
        { provide: DocumentRegistryService, useValue: {} },
        { provide: MetricsService, useValue: {} },
        { provide: SignaturesService, useValue: {} },
        { provide: PublicValidationGrantService, useValue: {} },
      ],
    }).compile();

    service = module.get(TrainingsService);
  });

  afterEach(() => jest.clearAllMocks());

  it('lists trainings of users linked to an authorized site, not only by primary site', async () => {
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

  it('counts with the same primary-site-or-site-link rule', async () => {
    await service.count();

    expect(repository.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { company_id: COMPANY_ID, user: { site_id: In(SITE_IDS) } },
          {
            company_id: COMPANY_ID,
            user: {
              site_links: { company_id: COMPANY_ID, site_id: In(SITE_IDS) },
            },
          },
        ],
      }),
    );
  });
});
