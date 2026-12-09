import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { MfaService } from './mfa.service';
import { UserMfaCredential } from '../entities/user-mfa-credential.entity';
import { UserMfaRecoveryCode } from '../entities/user-mfa-recovery-code.entity';
import { PasswordService } from '../../../shared/services/password.service';
import { SecurityAuditService } from '../../../shared/security/security-audit.service';
import { AuthRedisService } from '../../../shared/redis/redis.service';
import { UsersService } from '../../users/users.service';
import { AuthService } from '../auth.service';
import { Role } from '../enums/roles.enum';
import { TenantService } from '../../../shared/tenant/tenant.service';
import { generateTotpCode } from '../utils/totp.util';

function createService(configOverrides: Record<string, string> = {}) {
  const credentialRepository = {
    findOne: jest.fn().mockResolvedValue(null),
    save: jest.fn((input: UserMfaCredential) =>
      Promise.resolve({
        ...input,
        id: input.id ?? 'credential-1',
      } as UserMfaCredential),
    ),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    create: jest.fn((input: Partial<UserMfaCredential>) => ({
      id: 'credential-1',
      ...input,
    })),
  } as unknown as jest.Mocked<Repository<UserMfaCredential>>;
  const recoveryCodeRepository = {
    find: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
    delete: jest.fn(),
    save: jest.fn(),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    create: jest.fn((input: Partial<UserMfaRecoveryCode>) => input),
  } as unknown as jest.Mocked<Repository<UserMfaRecoveryCode>>;
  // Executa o callback como o TypeORM faria dentro de uma transação, entregando
  // um manager cujo repositório é o próprio mock (para preservar as asserções).
  const recoveryTransaction = jest.fn(
    <TResult>(
      callback: (manager: { getRepository: () => unknown }) => Promise<TResult>,
    ): Promise<TResult> =>
      callback({ getRepository: () => recoveryCodeRepository }),
  );
  (recoveryCodeRepository as unknown as { manager: unknown }).manager = {
    transaction: recoveryTransaction,
  };
  const jwtService = {
    signAsync: jest.fn().mockResolvedValue('signed-step-up-token'),
  } as unknown as jest.Mocked<JwtService>;
  const config: Record<string, string> = {
    MFA_ENABLED: 'true',
    JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    ...configOverrides,
  };
  const configService = {
    get: jest.fn((key: string) => config[key]),
  } as unknown as jest.Mocked<ConfigService>;
  const passwordService = {
    verify: jest.fn(),
    hash: jest.fn(),
  } as unknown as jest.Mocked<PasswordService>;
  const securityAudit = {
    stepUpFailed: jest.fn(),
    stepUpIssued: jest.fn(),
    mfaVerificationFailed: jest.fn(),
    mfaUsed: jest.fn(),
    mfaActivated: jest.fn(),
    mfaDisabled: jest.fn(),
    mfaRecoveryCodeUsed: jest.fn(),
  } as unknown as jest.Mocked<SecurityAuditService>;
  const redisClient = {
    setex: jest.fn().mockResolvedValue('OK'),
    eval: jest.fn(),
    get: jest.fn(),
    del: jest.fn(),
  };
  const redisService = {
    getClient: jest.fn(() => redisClient),
  } as unknown as jest.Mocked<AuthRedisService>;
  const usersService = {} as UsersService;
  const authService = {
    verifyUserPassword: jest.fn().mockResolvedValue(true),
  } as unknown as jest.Mocked<AuthService>;
  const tenantService = {
    getContext: jest.fn().mockReturnValue(undefined),
    run: jest.fn(
      <TResult>(
        _context: unknown,
        callback: () => TResult | Promise<TResult>,
      ): TResult | Promise<TResult> => callback(),
    ),
  } as unknown as jest.Mocked<TenantService>;

  const service = new MfaService(
    credentialRepository,
    recoveryCodeRepository,
    jwtService,
    configService,
    passwordService,
    securityAudit,
    redisService,
    usersService,
    authService,
    tenantService,
  );

  return {
    service,
    credentialRepository,
    recoveryCodeRepository,
    recoveryTransaction,
    passwordService,
    jwtService,
    configService,
    securityAudit,
    redisClient,
    authService,
    tenantService,
  };
}

describe('MfaService', () => {
  it('exige MFA de login para ADMIN_GERAL por padrao (default true)', () => {
    const { service } = createService();

    expect(service.requiresMfa(Role.ADMIN_GERAL)).toBe(true);
  });

  it('exige MFA de login para ADMIN_GERAL quando flag ADMIN_GERAL_MFA_REQUIRED=true', () => {
    const { service } = createService({
      ADMIN_GERAL_MFA_REQUIRED: 'true',
    });

    expect(service.requiresMfa(Role.ADMIN_GERAL)).toBe(true);
  });

  it('consome o desafio de login uma única vez mesmo com verificações concorrentes', async () => {
    const { service, jwtService, redisClient, securityAudit } = createService();
    const mockedJwtService = jwtService as unknown as {
      verifyAsync: jest.Mock;
    };
    const mockedRedis = redisClient as unknown as {
      get: jest.Mock;
      eval: jest.Mock;
    };
    const internals = service as unknown as {
      requireCredential: jest.Mock;
      verifyCredentialCode: jest.Mock;
    };

    mockedJwtService.verifyAsync = jest.fn().mockResolvedValue({
      sub: 'user-1',
      company_id: 'company-1',
      token_type: 'mfa_challenge',
      purpose: 'login',
      jti: 'challenge-1',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    mockedRedis.get.mockResolvedValue(
      JSON.stringify({
        userId: 'user-1',
        companyId: 'company-1',
        purpose: 'login',
        attempts: 0,
      }),
    );
    mockedRedis.eval.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    internals.requireCredential = jest
      .fn()
      .mockResolvedValue({ company_id: 'company-1' });
    internals.verifyCredentialCode = jest
      .fn()
      .mockResolvedValue({ valid: true, method: 'totp' });

    const results = await Promise.allSettled([
      service.verifyLoginChallenge({
        challengeToken: 'synthetic-mfa-challenge',
        code: '000000',
      }),
      service.verifyLoginChallenge({
        challengeToken: 'synthetic-mfa-challenge',
        code: '000000',
      }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ForbiddenException);
    expect(mockedRedis.eval).toHaveBeenCalledTimes(2);
    const mfaUsedMock = (securityAudit as unknown as Record<string, unknown>)[
      'mfaUsed'
    ] as jest.Mock;
    expect(mfaUsedMock).toHaveBeenCalledTimes(1);
  });

  it('não recria desafio já consumido por outra verificação concorrente', async () => {
    const { service, jwtService, redisClient } = createService();
    const mockedJwtService = jwtService as unknown as {
      verifyAsync: jest.Mock;
    };
    const mockedRedis = redisClient as unknown as {
      get: jest.Mock;
      eval: jest.Mock;
    };
    const internals = service as unknown as {
      requireCredential: jest.Mock;
      verifyCredentialCode: jest.Mock;
    };

    mockedJwtService.verifyAsync = jest.fn().mockResolvedValue({
      sub: 'user-1',
      company_id: 'company-1',
      token_type: 'mfa_challenge',
      purpose: 'login',
      jti: 'challenge-1',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    mockedRedis.get.mockResolvedValue(
      JSON.stringify({
        userId: 'user-1',
        companyId: 'company-1',
        purpose: 'login',
        attempts: 0,
      }),
    );
    mockedRedis.eval.mockResolvedValue(0);
    internals.requireCredential = jest
      .fn()
      .mockResolvedValue({ company_id: 'company-1' });
    internals.verifyCredentialCode = jest
      .fn()
      .mockResolvedValue({ valid: false, method: 'totp' });

    await expect(
      service.verifyLoginChallenge({
        challengeToken: 'synthetic-consumed-challenge',
        code: '000000',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mockedRedis.eval).toHaveBeenCalledTimes(1);
    expect(redisClient.setex).not.toHaveBeenCalled();
  });

  it('rejeita desafio MFA expirado antes de consultar o estado no Redis', async () => {
    const { service, jwtService, redisClient } = createService();
    const mockedJwtService = jwtService as unknown as {
      verifyAsync: jest.Mock;
    };
    const mockedRedis = redisClient as unknown as { get: jest.Mock };

    mockedJwtService.verifyAsync = jest
      .fn()
      .mockRejectedValue(new Error('expired'));

    await expect(
      service.verifyLoginChallenge({
        challengeToken: 'synthetic-expired-challenge',
        code: '000000',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mockedRedis.get).not.toHaveBeenCalled();
  });

  it('rejeita desafio de bootstrap expirado antes de persistir a ativação', async () => {
    const { service, jwtService, redisClient, credentialRepository } =
      createService();
    const mockedJwtService = jwtService as unknown as {
      verifyAsync: jest.Mock;
    };

    mockedJwtService.verifyAsync = jest
      .fn()
      .mockRejectedValue(new Error('expired'));

    await expect(
      service.activateBootstrapChallenge({
        challengeToken: 'synthetic-expired-bootstrap-challenge',
        code: '000000',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(redisClient.get).not.toHaveBeenCalled();
    const credentialSaveMock = (
      credentialRepository as unknown as Record<string, unknown>
    )['save'] as jest.Mock;
    expect(credentialSaveMock).not.toHaveBeenCalled();
  });

  it('encerra o desafio quando o limite de tentativas já foi atingido', async () => {
    const { service, jwtService, redisClient } = createService();
    const mockedJwtService = jwtService as unknown as {
      verifyAsync: jest.Mock;
    };
    const mockedRedis = redisClient as unknown as {
      get: jest.Mock;
      del: jest.Mock;
    };
    const internals = service as unknown as {
      requireCredential: jest.Mock;
    };

    mockedJwtService.verifyAsync = jest.fn().mockResolvedValue({
      sub: 'user-1',
      company_id: 'company-1',
      token_type: 'mfa_challenge',
      purpose: 'login',
      jti: 'challenge-1',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    mockedRedis.get.mockResolvedValue(
      JSON.stringify({
        userId: 'user-1',
        companyId: 'company-1',
        purpose: 'login',
        attempts: 99,
      }),
    );
    internals.requireCredential = jest.fn();

    await expect(
      service.verifyLoginChallenge({
        challengeToken: 'synthetic-attempt-limited-challenge',
        code: '000000',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mockedRedis.del).toHaveBeenCalledTimes(1);
    expect(internals.requireCredential).not.toHaveBeenCalled();
  });

  it('consome o desafio de bootstrap após ativar o MFA', async () => {
    const { service, jwtService, redisClient, securityAudit } = createService();
    const mockedJwtService = jwtService as unknown as {
      verifyAsync: jest.Mock;
    };
    const mockedRedis = redisClient as unknown as {
      get: jest.Mock;
      eval: jest.Mock;
    };
    const internals = service as unknown as {
      requireCredential: jest.Mock;
      verifyCredentialCode: jest.Mock;
    };
    const credential = {
      id: 'credential-1',
      company_id: 'company-1',
      is_enabled: false,
      verified_at: null,
      disabled_at: null,
      last_used_at: null,
    };

    mockedJwtService.verifyAsync = jest.fn().mockResolvedValue({
      sub: 'user-1',
      company_id: 'company-1',
      token_type: 'mfa_challenge',
      purpose: 'bootstrap',
      jti: 'challenge-bootstrap-1',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    mockedRedis.get.mockResolvedValue(
      JSON.stringify({
        userId: 'user-1',
        companyId: 'company-1',
        purpose: 'bootstrap',
        attempts: 0,
      }),
    );
    mockedRedis.eval.mockResolvedValue(1);
    internals.requireCredential = jest.fn().mockResolvedValue(credential);
    internals.verifyCredentialCode = jest
      .fn()
      .mockResolvedValue({ valid: true, method: 'totp' });

    await expect(
      service.activateBootstrapChallenge({
        challengeToken: 'synthetic-bootstrap-challenge',
        code: '000000',
      }),
    ).resolves.toEqual({ userId: 'user-1', companyId: 'company-1' });
    expect(mockedRedis.eval).toHaveBeenCalledTimes(1);
    expect(credential.is_enabled).toBe(true);
    const mfaActivatedMock = (
      securityAudit as unknown as Record<string, unknown>
    )['mfaActivated'] as jest.Mock;
    expect(mfaActivatedMock).toHaveBeenCalledTimes(1);
  });

  it('persiste a ativação de bootstrap uma única vez sob concorrência', async () => {
    const {
      service,
      jwtService,
      redisClient,
      credentialRepository,
      securityAudit,
    } = createService();
    const mockedJwtService = jwtService as unknown as {
      verifyAsync: jest.Mock;
    };
    const mockedRedis = redisClient as unknown as {
      get: jest.Mock;
      eval: jest.Mock;
    };
    const internals = service as unknown as {
      requireCredential: jest.Mock;
      encryptSecret: (secret: string) => {
        ciphertext: string;
        iv: string;
        tag: string;
      };
    };
    const totpSecret = 'JBSWY3DPEHPK3PXP';
    const code = generateTotpCode({ secret: totpSecret });
    const encrypted = internals.encryptSecret(totpSecret);
    const pendingCredential = {
      id: 'credential-1',
      user_id: 'user-1',
      company_id: 'company-1',
      type: 'totp' as const,
      secret_ciphertext: encrypted.ciphertext,
      secret_iv: encrypted.iv,
      secret_tag: encrypted.tag,
      is_enabled: false,
      verified_at: null,
      disabled_at: null,
      last_used_at: null,
    } as UserMfaCredential;
    let persistedCredential = { ...pendingCredential };
    let saveCalls = 0;
    let releaseLosingVerificationWrite = () => {};
    const losingVerificationWrite = new Promise<void>((resolve) => {
      releaseLosingVerificationWrite = resolve;
    });
    const credentialSaveMock = (
      credentialRepository as unknown as Record<string, unknown>
    )['save'] as jest.Mock;
    credentialSaveMock.mockImplementation(
      async (credential: UserMfaCredential) => {
        saveCalls += 1;
        if (saveCalls === 2) {
          await losingVerificationWrite;
        }
        persistedCredential = { ...persistedCredential, ...credential };
        if (saveCalls === 3) {
          releaseLosingVerificationWrite();
        }
        return { ...credential };
      },
    );
    const saveCallsAtChallengeConsumption: number[] = [];
    let challengeConsumptions = 0;

    mockedJwtService.verifyAsync = jest.fn().mockResolvedValue({
      sub: 'user-1',
      company_id: 'company-1',
      token_type: 'mfa_challenge',
      purpose: 'bootstrap',
      jti: 'challenge-bootstrap-1',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    mockedRedis.get.mockResolvedValue(
      JSON.stringify({
        userId: 'user-1',
        companyId: 'company-1',
        purpose: 'bootstrap',
        attempts: 0,
      }),
    );
    mockedRedis.eval.mockImplementation(() => {
      saveCallsAtChallengeConsumption.push(
        credentialSaveMock.mock.calls.length,
      );
      challengeConsumptions += 1;
      return Promise.resolve(challengeConsumptions === 1 ? 1 : 0);
    });
    internals.requireCredential = jest
      .fn()
      .mockImplementation(() => Promise.resolve({ ...pendingCredential }));

    const results = await Promise.allSettled([
      service.activateBootstrapChallenge({
        challengeToken: 'synthetic-bootstrap-challenge',
        code,
      }),
      service.activateBootstrapChallenge({
        challengeToken: 'synthetic-bootstrap-challenge',
        code,
      }),
    ]);
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(ForbiddenException);
    expect(saveCallsAtChallengeConsumption[0]).toBe(0);
    expect(saveCallsAtChallengeConsumption[1]).toBeLessThanOrEqual(1);
    expect(credentialSaveMock).toHaveBeenCalledTimes(1);
    expect(persistedCredential.is_enabled).toBe(true);
    const mfaActivatedMock = (
      securityAudit as unknown as Record<string, unknown>
    )['mfaActivated'] as jest.Mock;
    expect(mfaActivatedMock).toHaveBeenCalledTimes(1);
  });

  it('consome código de recuperação somente após consumir o desafio de login', async () => {
    const {
      service,
      jwtService,
      redisClient,
      credentialRepository,
      recoveryCodeRepository,
      passwordService,
    } = createService();
    const mockedJwtService = jwtService as unknown as {
      verifyAsync: jest.Mock;
    };
    const mockedRedis = redisClient as unknown as {
      get: jest.Mock;
      eval: jest.Mock;
    };
    const internals = service as unknown as {
      requireCredential: jest.Mock;
      encryptSecret: (secret: string) => {
        ciphertext: string;
        iv: string;
        tag: string;
      };
    };
    const encrypted = internals.encryptSecret('JBSWY3DPEHPK3PXP');
    const credential = {
      id: 'credential-1',
      user_id: 'user-1',
      company_id: 'company-1',
      type: 'totp' as const,
      secret_ciphertext: encrypted.ciphertext,
      secret_iv: encrypted.iv,
      secret_tag: encrypted.tag,
      is_enabled: true,
    } as UserMfaCredential;
    const events: string[] = [];

    mockedJwtService.verifyAsync = jest.fn().mockResolvedValue({
      sub: 'user-1',
      company_id: 'company-1',
      token_type: 'mfa_challenge',
      purpose: 'login',
      jti: 'challenge-login-recovery-1',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    mockedRedis.get.mockResolvedValue(
      JSON.stringify({
        userId: 'user-1',
        companyId: 'company-1',
        purpose: 'login',
        attempts: 0,
      }),
    );
    mockedRedis.eval.mockImplementation(() => {
      events.push('challenge-consumed');
      return Promise.resolve(1);
    });
    internals.requireCredential = jest.fn().mockResolvedValue(credential);
    recoveryCodeRepository.find.mockResolvedValue([
      {
        id: 'recovery-code-1',
        credential_id: credential.id,
        user_id: 'user-1',
        company_id: 'company-1',
        code_hash: 'synthetic-hash',
        consumed_at: null,
      } as UserMfaRecoveryCode,
    ]);
    (passwordService.verify as jest.Mock).mockResolvedValue(true);
    (recoveryCodeRepository.update as jest.Mock).mockImplementation(() => {
      events.push('recovery-code-consumed');
      return Promise.resolve({ affected: 1 });
    });
    (credentialRepository.update as jest.Mock).mockImplementation(() => {
      events.push('credential-last-used');
      return Promise.resolve({ affected: 1 });
    });

    await service.verifyLoginChallenge({
      challengeToken: 'synthetic-login-challenge',
      code: 'SYNTHETIC-RECOVERY-CODE',
    });

    expect(events).toEqual([
      'challenge-consumed',
      'recovery-code-consumed',
      'credential-last-used',
    ]);
    expect((recoveryCodeRepository.save as jest.Mock).mock.calls).toHaveLength(
      0,
    );
  });

  it('reutiliza segredo TOTP pendente no bootstrap para nao invalidar QR ja escaneado', async () => {
    const { service, credentialRepository } = createService();
    const firstEnrollment = await service.startEnrollment({
      userId: 'admin-1',
      companyId: 'company-1',
      label: 'admin@example.com',
    });
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const saveMock = credentialRepository['save'] as jest.MockedFunction<
      Repository<UserMfaCredential>['save']
    >;
    const firstSaveResult = saveMock.mock.results[0];
    const savedPendingCredential =
      firstSaveResult?.type === 'return' ? await firstSaveResult.value : null;
    (
      credentialRepository.findOne as unknown as jest.Mock
    ).mockResolvedValueOnce(savedPendingCredential);

    const secondEnrollment = await service.startEnrollment({
      userId: 'admin-1',
      companyId: 'company-1',
      label: 'admin@example.com',
    });

    expect(secondEnrollment.manualEntryKey).toBe(
      firstEnrollment.manualEntryKey,
    );
    expect(secondEnrollment.otpAuthUrl).toContain(
      firstEnrollment.manualEntryKey,
    );
  });

  describe('troca de codigos de recuperacao', () => {
    const enrollmentParams = {
      userId: 'admin-1',
      companyId: 'company-1',
      label: 'admin@example.com',
    };

    it('apaga os codigos antigos e grava os novos na mesma transacao', async () => {
      const { service, recoveryCodeRepository, recoveryTransaction } =
        createService();

      const result = await service.startEnrollment(enrollmentParams);

      expect(result.recoveryCodes).toHaveLength(10);
      expect(recoveryTransaction).toHaveBeenCalledTimes(1);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const deleteMock = recoveryCodeRepository.delete as jest.Mock;
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const saveMock = recoveryCodeRepository.save as jest.Mock;
      expect(deleteMock).toHaveBeenCalledWith({
        credential_id: 'credential-1',
      });
      expect(saveMock).toHaveBeenCalledTimes(1);
      const [savedEntities] = saveMock.mock.calls[0] as [unknown[]];
      expect(savedEntities).toHaveLength(10);
      expect(deleteMock.mock.invocationCallOrder[0]).toBeLessThan(
        saveMock.mock.invocationCallOrder[0],
      );
    });

    it('nao toca nos codigos antigos quando o hash falha', async () => {
      const {
        service,
        recoveryCodeRepository,
        recoveryTransaction,
        passwordService,
      } = createService();
      (passwordService.hash as jest.Mock).mockRejectedValue(
        new Error('argon2 indisponivel'),
      );

      await expect(service.startEnrollment(enrollmentParams)).rejects.toThrow(
        'argon2 indisponivel',
      );

      expect(recoveryTransaction).not.toHaveBeenCalled();
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(recoveryCodeRepository.delete).not.toHaveBeenCalled();
    });

    it('propaga a falha do save para a transacao desfazer o delete', async () => {
      const { service, recoveryCodeRepository, recoveryTransaction } =
        createService();
      (recoveryCodeRepository.save as jest.Mock).mockRejectedValue(
        new Error('falha ao gravar'),
      );

      await expect(service.startEnrollment(enrollmentParams)).rejects.toThrow(
        'falha ao gravar',
      );

      // Delete e save rodam dentro do mesmo callback transacional: a rejeicao
      // faz o TypeORM dar rollback e preserva os codigos antigos.
      expect(recoveryTransaction).toHaveBeenCalledTimes(1);
    });
  });

  it('resolve auth_user_id UUID valido como fallback no status MFA', async () => {
    const { service, credentialRepository } = createService();
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const credentialFindOneMock = credentialRepository['findOne'] as jest.Mock;

    const result = await service.getStatus({
      userId: 'legacy-admin',
      authUserId: '00000000-0000-4000-8000-000000000001',
      companyId: 'company-1',
      profileName: 'Administrador Geral',
    });

    expect(result.enabled).toBe(false);
    expect(credentialFindOneMock).toHaveBeenCalledWith({
      where: {
        user_id: '00000000-0000-4000-8000-000000000001',
        type: 'totp',
        is_enabled: true,
      },
    });
  });

  it('usa auth_user_id UUID valido ao criar bootstrap MFA', async () => {
    const { service, credentialRepository } = createService();
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const credentialFindOneMock = credentialRepository['findOne'] as jest.Mock;
    credentialFindOneMock.mockResolvedValue(null);

    const result = await service.createBootstrapEnrollmentResponse({
      id: 'legacy-admin',
      nome: 'Administrador',
      cpf: null,
      funcao: null,
      company_id: 'company-1',
      profile: { nome: 'Administrador Geral' },
      auth_user_id: '00000000-0000-4000-8000-000000000001',
    });

    expect(credentialFindOneMock).toHaveBeenCalledWith({
      where: {
        user_id: '00000000-0000-4000-8000-000000000001',
        type: 'totp',
      },
    });
    expect(result.challengeToken).toBeDefined();
  });

  it('permite fallback por senha para ADMIN_GERAL quando MFA obrigatório não está habilitado', async () => {
    const { service, authService, jwtService, redisClient, securityAudit } =
      createService({ ADMIN_GERAL_MFA_REQUIRED: 'false' });

    const result = await service.verifyStepUp({
      userId: 'user-1',
      profileName: Role.ADMIN_GERAL,
      reason: 'admin_gdpr_delete_user',
      password: 'Senha@123',
      accessJti: 'access-jti-1',
    });

    const mockedAuthService = authService as unknown as {
      verifyUserPassword: jest.Mock;
    };
    const mockedJwtService = jwtService as unknown as { signAsync: jest.Mock };
    const mockedRedisClient = redisClient as { setex: jest.Mock };
    const mockedSecurityAudit = securityAudit as unknown as {
      stepUpIssued: jest.Mock;
    };
    expect(mockedAuthService.verifyUserPassword).toHaveBeenCalledWith(
      'user-1',
      'Senha@123',
    );
    expect(mockedJwtService.signAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        sub: 'user-1',
        token_type: 'mfa_step_up',
        purpose: 'step_up',
        reason: 'admin_gdpr_delete_user',
        accessJti: 'access-jti-1',
        method: 'password_fallback',
      }),
      expect.objectContaining({
        secret: 'test-jwt-secret-with-at-least-32-chars',
      }),
    );
    expect(mockedRedisClient.setex).toHaveBeenCalledWith(
      expect.stringMatching(/^mfa:step-up:/),
      expect.any(Number),
      expect.stringContaining('"reason":"admin_gdpr_delete_user"'),
    );
    expect(result).toEqual({
      stepUpToken: 'signed-step-up-token',
      expiresIn: 300,
    });
    expect(mockedSecurityAudit.stepUpIssued).toHaveBeenCalledWith(
      'user-1',
      'admin_gdpr_delete_user',
      'password_fallback',
      undefined,
    );
  });

  it('bloqueia ADMIN_GERAL sem MFA ativo quando a flag de MFA obrigatório está ligada', async () => {
    const { service, securityAudit } = createService({
      ADMIN_GERAL_MFA_REQUIRED: 'true',
    });

    await expect(
      service.verifyStepUp({
        userId: 'user-1',
        profileName: Role.ADMIN_GERAL,
        reason: 'admin_gdpr_delete_user',
        password: 'Senha@123',
        accessJti: 'access-jti-1',
      }),
    ).rejects.toThrow(ForbiddenException);

    const mockedSecurityAudit = securityAudit as unknown as {
      stepUpFailed: jest.Mock;
    };
    const stepUpFailedMock = mockedSecurityAudit.stepUpFailed;
    expect(stepUpFailedMock).toHaveBeenCalledWith(
      'user-1',
      'mfa_required',
      undefined,
    );
  });

  it('permite fallback por senha para ADMIN_EMPRESA antes do enforcement final', async () => {
    const { service, authService, jwtService, redisClient, securityAudit } =
      createService({
        ADMIN_EMPRESA_STEP_UP_PASSWORD_FALLBACK_ENABLED: 'true',
      });

    const result = await service.verifyStepUp({
      userId: 'user-2',
      profileName: Role.ADMIN_EMPRESA,
      reason: 'user_role_change',
      password: 'Senha@123',
      accessJti: 'access-jti-2',
    });

    const mockedAuthService = authService as unknown as {
      verifyUserPassword: jest.Mock;
    };
    const mockedJwtService = jwtService as unknown as { signAsync: jest.Mock };
    const mockedRedisClient = redisClient as { setex: jest.Mock };
    const mockedSecurityAudit = securityAudit as unknown as {
      stepUpIssued: jest.Mock;
    };
    const verifyUserPasswordMock = mockedAuthService.verifyUserPassword;
    const signAsyncMock = mockedJwtService.signAsync;
    const setexMock = mockedRedisClient.setex;
    const stepUpIssuedMock = mockedSecurityAudit.stepUpIssued;
    expect(verifyUserPasswordMock).toHaveBeenCalledWith('user-2', 'Senha@123');
    expect(signAsyncMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sub: 'user-2',
        token_type: 'mfa_step_up',
        purpose: 'step_up',
        reason: 'user_role_change',
        accessJti: 'access-jti-2',
        method: 'password_fallback',
      }),
      expect.objectContaining({
        secret: 'test-jwt-secret-with-at-least-32-chars',
      }),
    );
    expect(setexMock).toHaveBeenCalledWith(
      expect.stringMatching(/^mfa:step-up:/),
      expect.any(Number),
      expect.stringContaining('"reason":"user_role_change"'),
    );
    expect(result).toEqual({
      stepUpToken: 'signed-step-up-token',
      expiresIn: 300,
    });
    expect(stepUpIssuedMock).toHaveBeenCalledWith(
      'user-2',
      'user_role_change',
      'password_fallback',
      undefined,
    );
  });

  describe('reuso de código TOTP (RFC 6238, seção 5.2)', () => {
    const totpSecret = 'JBSWY3DPEHPK3PXP';

    function setUpEnabledCredential() {
      const context = createService();
      const internals = context.service as unknown as {
        encryptSecret: (secret: string) => {
          ciphertext: string;
          iv: string;
          tag: string;
        };
      };
      const encrypted = internals.encryptSecret(totpSecret);
      const credential = {
        id: 'credential-1',
        user_id: 'user-1',
        company_id: 'company-1',
        type: 'totp' as const,
        secret_ciphertext: encrypted.ciphertext,
        secret_iv: encrypted.iv,
        secret_tag: encrypted.tag,
        is_enabled: true,
        last_totp_step: null,
      } as UserMfaCredential;
      (context.credentialRepository.findOne as jest.Mock).mockResolvedValue(
        credential,
      );
      // Simula o UPDATE condicional do banco: só grava passo mais novo.
      let storedStep: number | null = null;
      const claims: Array<Record<string, unknown>> = [];
      (context.credentialRepository.update as jest.Mock).mockImplementation(
        (
          criteria: Record<string, unknown>,
          values: { last_totp_step?: number },
        ) => {
          if (values.last_totp_step === undefined) {
            return Promise.resolve({ affected: 1 });
          }
          claims.push(criteria);
          const step = values.last_totp_step;
          if (storedStep !== null && storedStep >= step) {
            return Promise.resolve({ affected: 0 });
          }
          storedStep = step;
          return Promise.resolve({ affected: 1 });
        },
      );
      return { ...context, credential, claims };
    }

    const stepUp = (
      service: MfaService,
      code: string,
    ): Promise<{ stepUpToken: string; expiresIn: number }> =>
      service.verifyStepUp({
        userId: 'user-1',
        companyId: 'company-1',
        profileName: Role.ADMIN_GERAL,
        reason: 'user_delete',
        code,
        accessJti: 'access-jti-1',
      });

    it('aceita o código uma vez e recusa o reuso com mensagem própria', async () => {
      const { service, securityAudit, credential, claims } =
        setUpEnabledCredential();
      const now = new Date();
      const code = generateTotpCode({ secret: totpSecret, time: now });

      await expect(stepUp(service, code)).resolves.toMatchObject({
        stepUpToken: 'signed-step-up-token',
      });
      expect(credential.last_totp_step).toBe(
        Math.floor(now.getTime() / 1000 / 30),
      );
      expect(claims[0]).toMatchObject({
        id: 'credential-1',
        user_id: 'user-1',
        company_id: 'company-1',
        type: 'totp',
      });
      expect(claims[0]).toHaveProperty('last_totp_step');

      const replay = stepUp(service, code);
      await expect(replay).rejects.toThrow(UnauthorizedException);
      await expect(stepUp(service, code)).rejects.toThrow(/já utilizado/);
      const failures = (
        securityAudit as unknown as { mfaVerificationFailed: jest.Mock }
      ).mfaVerificationFailed;
      expect(failures).toHaveBeenCalledWith('user-1', 'step_up', 'company-1');
    });

    it('aceita o código do passo seguinte depois de um uso', async () => {
      const { service } = setUpEnabledCredential();
      const now = new Date();

      await stepUp(
        service,
        generateTotpCode({ secret: totpSecret, time: now }),
      );
      await expect(
        stepUp(
          service,
          generateTotpCode({
            secret: totpSecret,
            time: new Date(now.getTime() + 30_000),
          }),
        ),
      ).resolves.toMatchObject({ stepUpToken: 'signed-step-up-token' });
    });

    it('recusa código de passo anterior ao último aceito, ainda na janela', async () => {
      const { service } = setUpEnabledCredential();
      const now = new Date();

      await stepUp(
        service,
        generateTotpCode({
          secret: totpSecret,
          time: new Date(now.getTime() + 30_000),
        }),
      );
      await expect(
        stepUp(service, generateTotpCode({ secret: totpSecret, time: now })),
      ).rejects.toThrow(/já utilizado/);
    });

    it('ativação e desativação nunca regravam o passo aceito', async () => {
      const { service, credentialRepository, credential } =
        setUpEnabledCredential();
      credential.is_enabled = false;
      const saveMock = (
        credentialRepository as unknown as Record<string, jest.Mock>
      )['save'];

      await service.activateEnrollment({
        userId: 'user-1',
        companyId: 'company-1',
        code: generateTotpCode({ secret: totpSecret }),
      });
      await service.disableMfa({
        userId: 'user-1',
        companyId: 'company-1',
        code: generateTotpCode({
          secret: totpSecret,
          time: new Date(Date.now() + 30_000),
        }),
      });

      // Um snapshot carregado antes de um uso concorrente não pode voltar o
      // passo gravado no banco: o save não leva a coluna.
      const saved = (saveMock.mock.calls as Array<[object]>).map(
        ([entity]) => entity,
      );
      expect(saved).toHaveLength(2);
      for (const entity of saved) {
        expect(entity).not.toHaveProperty('last_totp_step');
      }
      expect(saved[0]).toMatchObject({ is_enabled: true });
      expect(saved[1]).toMatchObject({ is_enabled: false });
    });

    it('mantém a mensagem genérica para código errado', async () => {
      const { service } = setUpEnabledCredential();

      await expect(stepUp(service, '000000')).rejects.toThrow(
        'Código MFA inválido',
      );
    });
  });

  it('bloqueia fallback por senha de ADMIN_EMPRESA após a data de enforcement', async () => {
    const { service, securityAudit } = createService({
      ADMIN_EMPRESA_MFA_ENFORCEMENT_DATE: '2025-01-01T00:00:00.000Z',
      ADMIN_EMPRESA_STEP_UP_PASSWORD_FALLBACK_ENABLED: 'true',
    });

    await expect(
      service.verifyStepUp({
        userId: 'user-3',
        profileName: Role.ADMIN_EMPRESA,
        reason: 'admin_cleanup_expired',
        password: 'Senha@123',
        accessJti: 'access-jti-3',
      }),
    ).rejects.toThrow(ForbiddenException);

    const mockedSecurityAudit = securityAudit as unknown as {
      stepUpFailed: jest.Mock;
    };
    const stepUpFailedMock = mockedSecurityAudit.stepUpFailed;
    expect(stepUpFailedMock).toHaveBeenCalledWith(
      'user-3',
      'mfa_required',
      undefined,
    );
  });
});
