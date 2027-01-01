import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { SessionsService } from './sessions.service';
import { UserSession } from '../entities/user-session.entity';
import { AuthRedisService } from '../../../shared/redis/redis.service';
import { SecurityAuditService } from '../../../shared/security/security-audit.service';
import { TokenRevocationService } from '../token-revocation.service';
import { FindOperator, IsNull, Not, Or } from 'typeorm';

const SESSION_STUB: UserSession = {
  id: 'sess-1',
  user_id: 'user-1',
  ip: '1.2.3.4',
  device: 'Chrome/Windows',
  city: 'São Paulo',
  state: 'SP',
  country: 'Brasil',
  is_active: true,
  last_active: new Date('2024-01-01T10:00:00Z'),
  created_at: new Date('2024-01-01T09:00:00Z'),
  token_hash: 'hash-abc',
  expires_at: new Date('2099-01-01T00:00:00Z'),
  revoked_at: null,
} as UserSession;

type SessionFindArgs = {
  where: {
    user_id: string;
    is_active: boolean;
    revoked_at: FindOperator<null>;
    expires_at: FindOperator<Date>;
  };
};

describe('SessionsService', () => {
  let service: SessionsService;

  const mockRepo = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
  };
  const mockRedis = {
    revokeRefreshToken: jest.fn(),
    clearAllRefreshTokens: jest.fn(),
  };
  const mockAudit = { sessionRevoked: jest.fn() };
  const mockRevocation = { revokeUserAccess: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionsService,
        { provide: getRepositoryToken(UserSession), useValue: mockRepo },
        { provide: AuthRedisService, useValue: mockRedis },
        { provide: SecurityAuditService, useValue: mockAudit },
        { provide: TokenRevocationService, useValue: mockRevocation },
      ],
    }).compile();

    service = module.get<SessionsService>(SessionsService);
  });

  afterEach(() => jest.clearAllMocks());

  describe('findAllActive()', () => {
    it('deve retornar sessões mapeadas para SessionView', async () => {
      mockRepo.find.mockResolvedValue([SESSION_STUB]);

      const result = await service.findAllActive('user-1');

      const [findArgs] = mockRepo.find.mock.calls[0] as [SessionFindArgs];

      expect(findArgs.where.user_id).toBe('user-1');
      expect(findArgs.where.is_active).toBe(true);
      expect(findArgs.where.revoked_at).toEqual(IsNull());
      expect(findArgs.where.expires_at).toBeDefined();
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        id: 'sess-1',
        ip: '1.2.3.4',
        device: 'Chrome/Windows',
        location: 'São Paulo, SP, Brasil',
      });
    });

    it('deve retornar lista vazia quando não há sessões ativas', async () => {
      mockRepo.find.mockResolvedValue([]);
      const result = await service.findAllActive('user-1');
      expect(result).toEqual([]);
    });
  });

  describe('revokeOne()', () => {
    it('deve revogar sessão e token Redis', async () => {
      mockRepo.findOne.mockResolvedValue({ ...SESSION_STUB });
      mockRepo.save.mockResolvedValue(undefined);

      await service.revokeOne('sess-1', 'user-1');

      const [savedSession] = mockRepo.save.mock.calls[0] as [UserSession];

      expect(savedSession.is_active).toBe(false);
      expect(savedSession.revoked_at).toBeInstanceOf(Date);
      expect(mockRedis.revokeRefreshToken).toHaveBeenCalledWith(
        'user-1',
        'hash-abc',
      );
      expect(mockRevocation.revokeUserAccess).toHaveBeenCalledWith('user-1');
      expect(mockAudit.sessionRevoked).toHaveBeenCalledWith(
        'user-1',
        'sess-1',
        'user-1',
      );
    });

    it('deve lançar NotFoundException quando sessão não pertence ao usuário', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await expect(service.revokeOne('sess-x', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('não deve chamar revokeRefreshToken se token_hash for nulo', async () => {
      mockRepo.findOne.mockResolvedValue({ ...SESSION_STUB, token_hash: null });
      mockRepo.save.mockResolvedValue(undefined);

      await service.revokeOne('sess-1', 'user-1');

      expect(mockRedis.revokeRefreshToken).not.toHaveBeenCalled();
    });
  });

  describe('revokeAllOthers()', () => {
    it('deve marcar todas as sessões como inativas e limpar tokens Redis', async () => {
      mockRepo.update.mockResolvedValue(undefined);

      await service.revokeAllOthers('user-1');

      const [updateWhere, updatePayload] = mockRepo.update.mock.calls[0] as [
        { user_id: string; is_active: boolean },
        Partial<UserSession>,
      ];

      expect(updateWhere).toEqual({
        user_id: 'user-1',
        is_active: true,
      });
      expect(updatePayload.is_active).toBe(false);
      expect(updatePayload.revoked_at).toBeInstanceOf(Date);
      expect(mockRedis.clearAllRefreshTokens).toHaveBeenCalledWith(
        'user-1',
        undefined,
      );
      expect(mockRevocation.revokeUserAccess).toHaveBeenCalledWith('user-1');
      expect(mockAudit.sessionRevoked).toHaveBeenCalledWith(
        'user-1',
        'all',
        'user-1',
      );
    });

    it('preserva a sessão atual e encerra também as que não têm hash', async () => {
      mockRepo.update.mockResolvedValue(undefined);

      await service.revokeAllOthers('user-1', 'hash-atual');

      expect(mockRepo.update).toHaveBeenCalledWith(
        {
          user_id: 'user-1',
          is_active: true,
          token_hash: Or(IsNull(), Not('hash-atual')),
        },
        expect.objectContaining({ is_active: false }),
      );
      expect(mockRedis.clearAllRefreshTokens).toHaveBeenCalledWith(
        'user-1',
        'hash-atual',
      );
    });
  });
});
