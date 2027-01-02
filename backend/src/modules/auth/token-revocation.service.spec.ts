import { ServiceUnavailableException } from '@nestjs/common';
import { TokenRevocationService } from './token-revocation.service';

// Fábrica de mocks do cliente Redis para isolar o comportamento do serviço
function makeRedis(
  overrides: {
    get?: jest.Mock;
    set?: jest.Mock;
  } = {},
): { get: jest.Mock; set: jest.Mock } {
  return {
    get: overrides.get ?? jest.fn().mockResolvedValue(null),
    set: overrides.set ?? jest.fn().mockResolvedValue('OK'),
  };
}

function makeService(
  redis: ReturnType<typeof makeRedis>,
): TokenRevocationService {
  return new TokenRevocationService(redis as never);
}

describe('TokenRevocationService', () => {
  describe('isRevoked', () => {
    it('retorna false quando o token nao esta no Redis', async () => {
      const svc = makeService(makeRedis());
      expect(await svc.isRevoked('jti-unknown')).toBe(false);
    });

    it('retorna true quando o Redis confirma revogacao', async () => {
      const svc = makeService(
        makeRedis({ get: jest.fn().mockResolvedValue('revoked') }),
      );
      expect(await svc.isRevoked('jti-revoked')).toBe(true);
    });

    it('fail-open quando o Redis esta indisponivel — retorna false sem lancar', async () => {
      const svc = makeService(
        makeRedis({
          get: jest
            .fn()
            .mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:6379')),
        }),
      );
      // Nao deve lancar — fail-open
      await expect(svc.isRevoked('jti-redis-down')).resolves.toBe(false);
    });

    it('bloqueia pelo cache local mesmo quando o Redis esta down apos revoke()', async () => {
      // Simula: revoke() escreve no cache local; Redis esta down tanto no set quanto no get
      const redis = makeRedis({
        set: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
        get: jest.fn().mockResolvedValue(null), // Redis diz nao esta revogado
      });
      const svc = makeService(redis);

      await svc.revoke('jti-local-only', 900); // falha no Redis, mas cache local e populado
      // Cache local deve bloquear independente do Redis
      expect(await svc.isRevoked('jti-local-only')).toBe(true);
    });

    it('popula o cache local apos hit no Redis para reduzir pressao futura', async () => {
      const getMock = jest.fn().mockResolvedValue('revoked');
      const _svc = makeService(makeRedis({ get: getMock }));

      expect(await _svc.isRevoked('jti-warm')).toBe(true); // 1a consulta vai ao Redis
      expect(getMock).toHaveBeenCalledTimes(1);

      // Simular Redis down agora — cache local deve cobrir
      getMock.mockRejectedValue(new Error('ECONNREFUSED'));
      expect(await _svc.isRevoked('jti-warm')).toBe(true); // cache local bloqueia
      // Redis nao e consultado na 2a chamada — cache local respondeu diretamente
      expect(getMock).toHaveBeenCalledTimes(1);
    });

    it('nao consulta o Redis quando o cache local ja tem o token', async () => {
      const getMock = jest.fn().mockResolvedValue('revoked');
      const _svc = makeService(makeRedis({ get: getMock }));

      // Popular cache local via revoke()
      const setMock = jest.fn().mockResolvedValue('OK');
      const redis = makeRedis({ get: getMock, set: setMock });
      const svcWithLocal = makeService(redis);
      await svcWithLocal.revoke('jti-cached', 900); // escreve no cache local

      getMock.mockClear(); // zerar contagem
      expect(await svcWithLocal.isRevoked('jti-cached')).toBe(true);
      expect(getMock).not.toHaveBeenCalled(); // cache local respondeu sem ir ao Redis
    });
  });

  describe('revoke', () => {
    it('persiste no Redis com TTL correto', async () => {
      const setMock = jest.fn().mockResolvedValue('OK');
      const svc = makeService(makeRedis({ set: setMock }));

      await svc.revoke('jti-abc', 900);

      expect(setMock).toHaveBeenCalledWith(
        'revoked-token:jti-abc',
        'revoked',
        'EX',
        900,
      );
    });

    it('nao lanca quando o Redis esta indisponivel', async () => {
      const svc = makeService(
        makeRedis({
          set: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
        }),
      );
      await expect(svc.revoke('jti-fail', 900)).resolves.not.toThrow();
    });

    it('popula o cache local mesmo quando o Redis falha', async () => {
      const redis = makeRedis({
        set: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
        get: jest.fn().mockResolvedValue(null),
      });
      const svc = makeService(redis);

      await svc.revoke('jti-cache-only', 900);
      // Cache local deve bloquear sem precisar do Redis
      expect(await svc.isRevoked('jti-cache-only')).toBe(true);
    });
  });

  describe('corte de access tokens por usuário', () => {
    it('não revoga um token emitido depois da ação no mesmo segundo do JWT', async () => {
      const now = new Date('2027-01-01T12:00:00.250Z');
      jest.useFakeTimers().setSystemTime(now);
      try {
        const setMock = jest.fn().mockResolvedValue('OK');
        const service = makeService(makeRedis({ set: setMock }));

        await service.revokeUserAccess('user-1');

        expect(
          await service.isUserAccessRevoked('user-1', now.getTime() / 1000),
        ).toBe(false);
      } finally {
        jest.useRealTimers();
      }
    });

    it('persiste o corte no Redis AUTH e rejeita tokens anteriores em outro processo', async () => {
      const setMock = jest.fn().mockResolvedValue('OK');
      const getMock = jest.fn((key: string): string | null => {
        if (key === 'revoked-user-access:user-1') {
          const lastSet = setMock.mock.calls.at(-1) as
            [string, string, ...unknown[]] | undefined;
          return lastSet?.[1] ?? null;
        }
        return null;
      });
      const firstProcess = makeService(
        makeRedis({ get: getMock, set: setMock }),
      );

      const before = Math.floor(Date.now() / 1000) - 1;
      await firstProcess.revokeUserAccess('user-1');

      const secondProcess = makeService(
        makeRedis({ get: getMock, set: jest.fn().mockResolvedValue('OK') }),
      );

      expect(await secondProcess.isUserAccessRevoked('user-1', before)).toBe(
        true,
      );
      expect(
        await secondProcess.isUserAccessRevoked(
          'user-1',
          Math.floor(Date.now() / 1000) + 2,
        ),
      ).toBe(false);
      expect(setMock).toHaveBeenCalledWith(
        'revoked-user-access:user-1',
        expect.any(String),
        'EX',
        900,
      );
    });

    it('mantém o uso comum disponível, mas falha fechado quando Redis cai em rota sensível', async () => {
      const redis = makeRedis({
        get: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      });
      const service = makeService(redis);

      await expect(
        service.isUserAccessRevoked('user-1', 1_700_000_000),
      ).resolves.toBe(false);
      await expect(
        service.isUserAccessRevoked('user-1', 1_700_000_000, {
          failClosed: true,
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(
        service.isRevoked('jti-1', { failClosed: true }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('um corte antigo lido do Redis não apaga o mais novo deste processo', async () => {
      const changedAt = new Date('2027-01-01T12:00:00Z').getTime() / 1000;
      jest.useFakeTimers().setSystemTime(changedAt * 1000);
      try {
        const service = makeService(
          makeRedis({
            get: jest.fn().mockResolvedValue(String((changedAt - 300) * 1000)),
            set: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
          }),
        );

        await service.revokeUserAccess('user-1');
        // Login feito depois da troca: consulta o Redis, que ficou com o antigo.
        expect(await service.isUserAccessRevoked('user-1', changedAt + 5)).toBe(
          false,
        );
        expect(
          await service.isUserAccessRevoked('user-1', changedAt - 60),
        ).toBe(true);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('cache local — limite de capacidade', () => {
    it('nao excede o tamanho maximo evictando a entrada mais antiga', () => {
      // Acessar os internos via cast para testar a RevokedTokenCache isolada
      // A cobertura funcional e suficiente: o servico nao deve lancar ao estourar o cap
      const redis = makeRedis();
      const svc = makeService(redis);

      // Invocar revoke sincronamente no cache local via hack de acesso a localBlacklist
      const lb = (
        svc as unknown as {
          localBlacklist: { set(j: string): void; size: number };
        }
      ).localBlacklist;

      // Preencher ate a borda — nao deve lancar
      for (let i = 0; i < 2001; i++) {
        lb.set(`jti-${i}`);
      }
      // O cap e 2000; nao deve lancar ao inserir o 2001o
      expect(lb.size).toBe(2000);
    });
  });
});
