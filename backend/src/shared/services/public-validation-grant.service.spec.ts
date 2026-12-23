import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import { DataSource, Repository } from 'typeorm';
import {
  DocumentRegistryEntry,
  DocumentRegistryStatus,
} from '../../modules/document-registry/entities/document-registry.entity';
import { PublicValidationGrant } from '../entities/public-validation-grant.entity';
import { TenantService } from '../tenant/tenant.service';
import { PublicValidationGrantService } from './public-validation-grant.service';
import {
  createShortValidationToken,
  hashPublicValidationToken,
} from '../security/validation-token.util';

const SECRET = randomBytes(32).toString('hex');
const DAY_SECONDS = 60 * 60 * 24;
const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const DOCUMENT_ID = '22222222-2222-4222-8222-222222222222';
const GRANT_ID = '33333333-3333-4333-8333-333333333333';
const CODE = 'APR-2026-ABCDEF12';
const PORTAL = 'apr_public_validation';

describe('PublicValidationGrantService', () => {
  const previousSecret = process.env.VALIDATION_TOKEN_SECRET;

  beforeEach(() => {
    process.env.VALIDATION_TOKEN_SECRET = SECRET;
  });

  afterAll(() => {
    if (previousSecret === undefined) {
      delete process.env.VALIDATION_TOKEN_SECRET;
    } else {
      process.env.VALIDATION_TOKEN_SECRET = previousSecret;
    }
  });

  function printedToken(ageInDays: number, secret = SECRET): string {
    const issuedAt = Math.floor(Date.now() / 1000) - ageInDays * DAY_SECONDS;
    return jwt.sign(
      {
        jti: GRANT_ID,
        code: CODE,
        companyId: COMPANY_ID,
        portal: PORTAL,
        iat: issuedAt,
        exp: issuedAt + 7 * DAY_SECONDS,
      },
      secret,
      { algorithm: 'HS256' },
    );
  }

  function createService(options: {
    ageInDays: number;
    grant?: Partial<PublicValidationGrant>;
    stored?: boolean;
    killSwitch?: boolean;
  }) {
    const grant = {
      id: GRANT_ID,
      company_id: COMPANY_ID,
      document_code: CODE,
      portal: PORTAL,
      document_id: DOCUMENT_ID,
      expires_at: new Date(
        Date.now() + (7 - options.ageInDays) * DAY_SECONDS * 1000,
      ),
      revoked_at: null,
      disabled_at: null,
      last_validated_at: null,
      ...options.grant,
    } as PublicValidationGrant;
    const queryBuilder = {
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(grant),
    };
    const grantRepository = {
      create: jest.fn((value: Partial<PublicValidationGrant>) => ({
        ...value,
      })),
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      save: jest.fn((value: Partial<PublicValidationGrant>) =>
        Promise.resolve({ ...grant, ...value }),
      ),
    };
    const registryRepository = {
      exists: jest.fn().mockResolvedValue(options.stored ?? false),
    };
    const manager = {
      getRepository: jest.fn((entity: unknown) =>
        entity === DocumentRegistryEntry ? registryRepository : grantRepository,
      ),
    };
    const tenantRun = jest.fn(
      (_context: unknown, callback: () => Promise<unknown>) => callback(),
    );
    const service = new PublicValidationGrantService(
      grantRepository as unknown as Repository<PublicValidationGrant>,
      {
        transaction: (callback: (value: typeof manager) => Promise<unknown>) =>
          callback(manager),
      } as unknown as DataSource,
      {
        get: jest.fn((key: string, fallback?: unknown) =>
          key === 'PUBLIC_VALIDATION_KILL_SWITCH'
            ? (options.killSwitch ?? false)
            : fallback,
        ),
      } as unknown as ConfigService,
      { run: tenantRun } as unknown as TenantService,
    );
    return {
      service,
      grantRepository,
      queryBuilder,
      registryRepository,
      tenantRun,
    };
  }

  const validate = (service: PublicValidationGrantService, token: string) =>
    service.assertActiveToken(token, CODE, PORTAL);

  it('valida o QR de um documento oficial guardado, mesmo anos depois', async () => {
    const { service, grantRepository, registryRepository, tenantRun } =
      createService({ ageInDays: 4 * 365, stored: true });

    await expect(
      validate(service, printedToken(4 * 365)),
    ).resolves.toMatchObject({ code: CODE, companyId: COMPANY_ID });

    expect(registryRepository.exists).toHaveBeenCalledWith({
      where: {
        module: 'apr',
        entity_id: DOCUMENT_ID,
        company_id: COMPANY_ID,
        status: DocumentRegistryStatus.ACTIVE,
      },
    });
    expect(tenantRun).toHaveBeenCalledWith(
      { companyId: COMPANY_ID, isSuperAdmin: false, siteScope: 'all' },
      expect.any(Function),
    );
    expect(grantRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: GRANT_ID,
        last_validated_at: expect.any(Date) as Date,
      }),
    );
  });

  it('aceita o token no prazo sem consultar o registro', async () => {
    const { service, registryRepository } = createService({ ageInDays: 2 });

    await expect(validate(service, printedToken(2))).resolves.toMatchObject({
      code: CODE,
    });
    expect(registryRepository.exists).not.toHaveBeenCalled();
  });

  it('recusa o token vencido de um documento que não foi emitido ou já foi descartado', async () => {
    const { service, grantRepository } = createService({
      ageInDays: 8,
      stored: false,
    });

    await expect(validate(service, printedToken(8))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(grantRepository.save).not.toHaveBeenCalled();
  });

  it('recusa o token vencido que não aponta para nenhum documento', async () => {
    const { service, registryRepository } = createService({
      ageInDays: 8,
      stored: true,
      grant: { document_id: null },
    });

    await expect(validate(service, printedToken(8))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(registryRepository.exists).not.toHaveBeenCalled();
  });

  it.each([
    ['cancelado', { revoked_at: new Date() }],
    ['desativado', { disabled_at: new Date() }],
    ['de outro código', { document_code: 'APR-2026-FFFFFFFF' }],
    ['de outro portal', { portal: 'pt_public_validation' }],
    [
      'de outra empresa',
      { company_id: '44444444-4444-4444-8444-444444444444' },
    ],
  ])(
    'recusa o QR %s mesmo com o documento guardado',
    async (_caso, grant: Partial<PublicValidationGrant>) => {
      const { service, grantRepository } = createService({
        ageInDays: 400,
        stored: true,
        grant,
      });

      await expect(validate(service, printedToken(400))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(grantRepository.save).not.toHaveBeenCalled();
    },
  );

  it('recusa token com assinatura falsa, vencido ou não', async () => {
    for (const ageInDays of [1, 400]) {
      const { service, grantRepository } = createService({
        ageInDays,
        stored: true,
      });

      await expect(
        validate(
          service,
          printedToken(ageInDays, randomBytes(32).toString('hex')),
        ),
      ).rejects.toThrow('invalid signature');
      expect(grantRepository.createQueryBuilder).not.toHaveBeenCalled();
    }
  });

  it('recusa tudo com a validação pública desligada', async () => {
    const { service } = createService({
      ageInDays: 1,
      stored: true,
      killSwitch: true,
    });

    await expect(validate(service, printedToken(1))).rejects.toThrow(
      'Validação pública temporariamente desabilitada.',
    );
  });

  describe('token curto (43 caracteres, base64url(companyId + randomBytes))', () => {
    const OTHER_COMPANY_ID = '44444444-4444-4444-8444-444444444444';

    function swapCompanyPrefix(token: string, otherCompanyId: string): string {
      const raw = Buffer.from(token, 'base64url');
      const otherBytes = Buffer.from(otherCompanyId.replace(/-/g, ''), 'hex');
      return Buffer.concat([otherBytes, raw.subarray(16)]).toString(
        'base64url',
      );
    }

    it('issueToken retorna 43 caracteres sem pontos e grava somente o SHA-256 em token_hash (nunca o token puro)', async () => {
      const { service, grantRepository, tenantRun } = createService({
        ageInDays: 0,
      });

      const token = await service.issueToken({
        code: CODE,
        companyId: COMPANY_ID,
        portal: PORTAL,
        documentId: DOCUMENT_ID,
      });

      expect(token).toHaveLength(43);
      expect(token).not.toContain('.');
      const expectedHash = createHash('sha256')
        .update(token, 'utf8')
        .digest('hex');

      expect(tenantRun).toHaveBeenCalledWith(
        { companyId: COMPANY_ID, isSuperAdmin: false, siteScope: 'all' },
        expect.any(Function),
      );
      const savedArg = grantRepository.save.mock.calls[0]?.[0] as Record<
        string,
        unknown
      >;
      expect(savedArg.token_hash).toBe(expectedHash);
      expect(JSON.stringify(savedArg)).not.toContain(token);
    });

    it('issueToken recusa companyId que não seja UUID válido', async () => {
      const { service, grantRepository } = createService({ ageInDays: 0 });

      await expect(
        service.issueToken({
          code: CODE,
          companyId: 'empresa-invalida',
          portal: PORTAL,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(grantRepository.save).not.toHaveBeenCalled();
    });

    it('valida token curto pelo token_hash com lock pessimista, sem consulta anterior ao grant, e retorna dados da linha do grant', async () => {
      const token = createShortValidationToken(COMPANY_ID);
      const tokenHash = hashPublicValidationToken(token);
      const {
        service,
        queryBuilder,
        grantRepository,
        registryRepository,
        tenantRun,
      } = createService({
        ageInDays: 2,
        grant: { token_hash: tokenHash },
      });

      const result = await service.assertActiveToken(token, CODE, PORTAL);

      expect(tenantRun).toHaveBeenCalledWith(
        { companyId: COMPANY_ID, isSuperAdmin: false, siteScope: 'all' },
        expect.any(Function),
      );
      expect(queryBuilder.setLock).toHaveBeenCalledWith('pessimistic_write');
      expect(queryBuilder.where).toHaveBeenCalledWith(
        'grant.token_hash = :tokenHash',
        { tokenHash },
      );
      expect(registryRepository.exists).not.toHaveBeenCalled();
      expect(result).toEqual({
        jti: GRANT_ID,
        code: CODE,
        companyId: COMPANY_ID,
        portal: PORTAL,
      });
      expect(grantRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: GRANT_ID,
          last_validated_at: expect.any(Date) as Date,
        }),
      );
    });

    it('valida token curto vencido quando o documento oficial continua ativo no registro', async () => {
      const token = createShortValidationToken(COMPANY_ID);
      const { service, registryRepository } = createService({
        ageInDays: 400,
        stored: true,
        grant: { token_hash: hashPublicValidationToken(token) },
      });

      await expect(
        service.assertActiveToken(token, CODE, PORTAL),
      ).resolves.toEqual({
        jti: GRANT_ID,
        code: CODE,
        companyId: COMPANY_ID,
        portal: PORTAL,
      });
      expect(registryRepository.exists).toHaveBeenCalledWith({
        where: {
          module: 'apr',
          entity_id: DOCUMENT_ID,
          company_id: COMPANY_ID,
          status: DocumentRegistryStatus.ACTIVE,
        },
      });
    });

    it.each([
      ['ausente no banco', { notFound: true }],
      ['cancelado', { grant: { revoked_at: new Date() } }],
      ['desativado', { grant: { disabled_at: new Date() } }],
      ['vencido sem documento armazenado', { ageInDays: 8, stored: false }],
      [
        'vencido sem document_id',
        { ageInDays: 8, stored: true, grant: { document_id: null } },
      ],
      ['de outro código esperado', { expectedCode: 'APR-2026-OUTRO999' }],
      ['de outro portal esperado', { expectedPortal: 'pt_public_validation' }],
    ])(
      'recusa token curto %s',
      async (
        _caso,
        cfg: {
          notFound?: boolean;
          ageInDays?: number;
          stored?: boolean;
          grant?: Partial<PublicValidationGrant>;
          expectedCode?: string;
          expectedPortal?: string;
        },
      ) => {
        const token = createShortValidationToken(COMPANY_ID);
        const { service, queryBuilder, grantRepository } = createService({
          ageInDays: cfg.ageInDays ?? 1,
          stored: cfg.stored ?? true,
          grant: {
            token_hash: hashPublicValidationToken(token),
            ...cfg.grant,
          },
        });
        if (cfg.notFound) {
          queryBuilder.getOne.mockResolvedValueOnce(null);
        }

        await expect(
          service.assertActiveToken(
            token,
            cfg.expectedCode ?? CODE,
            cfg.expectedPortal ?? PORTAL,
          ),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(grantRepository.save).not.toHaveBeenCalled();
      },
    );

    it('recusa token curto quando o kill switch está ligado antes de consultar o banco', async () => {
      const token = createShortValidationToken(COMPANY_ID);
      const { service, grantRepository } = createService({
        ageInDays: 1,
        stored: true,
        killSwitch: true,
      });

      await expect(
        service.assertActiveToken(token, CODE, PORTAL),
      ).rejects.toThrow('Validação pública temporariamente desabilitada.');
      expect(grantRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('recusa token curto quando os primeiros 16 bytes são trocados pelo id de outra empresa', async () => {
      const originalToken = createShortValidationToken(COMPANY_ID);
      const tamperedToken = swapCompanyPrefix(originalToken, OTHER_COMPANY_ID);
      const { service, grantRepository, tenantRun } = createService({
        ageInDays: 1,
        stored: true,
        grant: {
          company_id: COMPANY_ID,
          token_hash: hashPublicValidationToken(tamperedToken),
        },
      });

      await expect(
        service.assertActiveToken(tamperedToken, CODE, PORTAL),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(tenantRun).toHaveBeenCalledWith(
        { companyId: OTHER_COMPANY_ID, isSuperAdmin: false, siteScope: 'all' },
        expect.any(Function),
      );
      expect(grantRepository.save).not.toHaveBeenCalled();
    });
  });
});
