import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { REDIS_CLIENT_AUTH } from '../../shared/redis/redis.constants';
import { captureException } from '../../shared/monitoring/sentry';
import { getAccessTokenTtlMs } from './auth-security.config';

/**
 * Cache local de JTIs revogados recentemente.
 *
 * Serve dois propósitos:
 *  1. Cobertura durante outages transitórios do Redis auth (até `defaultTtlMs`)
 *  2. Evitar round-trip ao Redis para tokens recém-revogados neste pod
 *
 * Evicção: FIFO de inserção ao atingir `maxSize` + TTL por entrada.
 * Map em JS preserva ordem de inserção, então a primeira chave é sempre a mais antiga.
 */
class RevokedTokenCache {
  private readonly entries = new Map<string, number>(); // jti → expiresAt (epoch ms)

  constructor(
    private readonly maxSize: number,
    private readonly defaultTtlMs: number,
  ) {}

  set(jti: string, ttlMs?: number): void {
    const effectiveTtlMs = ttlMs ?? this.defaultTtlMs;
    if (this.entries.size >= this.maxSize) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(jti, Date.now() + effectiveTtlMs);
  }

  has(jti: string): boolean {
    const expiresAt = this.entries.get(jti);
    if (expiresAt === undefined) return false;
    if (Date.now() > expiresAt) {
      this.entries.delete(jti);
      return false;
    }
    return true;
  }

  get size(): number {
    return this.entries.size;
  }
}

type RevocationReadOptions = {
  /** Rotas administrativas e ações sensíveis precisam falhar fechado. */
  failClosed?: boolean;
};

/**
 * 503, e não 401: a sessão pode estar boa, só não dá para confirmar agora. Um
 * 401 faria a tela tentar renovar, falhar e mandar a pessoa para o login, e ela
 * perderia o formulário aberto por causa de segundos de Redis fora.
 */
const revocationCheckUnavailable = () =>
  new ServiceUnavailableException(
    'Não foi possível confirmar a sua sessão agora. Tente de novo em instantes.',
  );

type RevokedUserAccessEntry = {
  revokedBeforeMs: number;
  expiresAt: number;
};

@Injectable()
export class TokenRevocationService {
  // P1: usa tier AUTH (noeviction) — tokens de revogação nunca podem ser evictados
  private readonly logger = new Logger(TokenRevocationService.name);

  /**
   * Cache local de JTIs revogados recentemente.
   * TTL de 60s cobre outages transitórios do Redis.
   * Cap de 2000 entradas equivale a ~2000 logouts simultâneos no mesmo pod —
   * bem acima do pico esperado; caso estoure, evicta o mais antigo (FIFO).
   */
  private readonly localBlacklist = new RevokedTokenCache(2_000, 60_000);

  /** Corte de credenciais replicado no Redis AUTH entre processos. */
  private readonly localUserAccessRevocations = new Map<
    string,
    RevokedUserAccessEntry
  >();

  constructor(@Inject(REDIS_CLIENT_AUTH) private readonly redis: Redis) {}

  private getKey(tokenId: string): string {
    return `revoked-token:${tokenId}`;
  }

  /**
   * Revoga um refresh token impedindo seu uso futuro.
   *
   * Escreve no cache local imediatamente (efetivo neste pod) e persiste no Redis.
   * Se o Redis estiver indisponível, loga o aviso mas não propaga o erro:
   * a revogação local cobre este pod por 60s; tokens têm TTL de 15min.
   */
  async revoke(tokenId: string, expiresInSeconds: number): Promise<void> {
    // Cache local antes do Redis garante revogação imediata neste pod
    this.localBlacklist.set(tokenId);
    try {
      const key = this.getKey(tokenId);
      await this.redis.set(key, 'revoked', 'EX', expiresInSeconds);
    } catch (error) {
      this.logger.warn(
        `[TokenRevocation] Falha ao persistir revogação no Redis — revogado apenas localmente (60s). jti=${tokenId.slice(0, 8)}... erro=${error instanceof Error ? error.message : String(error)}`,
      );
      captureException(error, {
        tags: { 'redis.auth.unavailable': 'true', operation: 'revoke' },
        extra: { jtiPrefix: tokenId.slice(0, 8) },
      });
    }
  }

  /**
   * Verifica se um token foi revogado.
   *
   * Estratégia de 2 camadas:
   *  1. Cache local em memória (sub-ms, cobre outages de Redis por até 60s)
   *  2. Redis — fonte da verdade persistida
   *
   * Fail-open quando o Redis está indisponível: retorna `false` em vez de propagar erro.
   * Justificativa: access tokens têm TTL de 15min — janela de risco aceitável
   * vs derrubar 100% das rotas autenticadas durante um outage do Redis auth.
   */
  async isRevoked(
    tokenId: string,
    options: RevocationReadOptions = {},
  ): Promise<boolean> {
    // 1. Cache local — cobre tokens recém-revogados neste pod e outages de Redis
    if (this.localBlacklist.has(tokenId)) {
      return true;
    }

    // 2. Redis — fonte da verdade
    try {
      const key = this.getKey(tokenId);
      const result = await this.redis.get(key);
      if (result === 'revoked') {
        // Populamos o cache local para: (a) evitar round-trips futuros e
        // (b) manter o bloqueio durante eventual outage de Redis logo após
        this.localBlacklist.set(tokenId);
        return true;
      }
      return false;
    } catch (error) {
      // Redis auth indisponível — fail-open para rotas comuns, mas fail-closed
      // para administração e ações sensíveis.
      this.logger.warn(
        `[TokenRevocation] Redis auth indisponível — fail-open=${!options.failClosed}. jti=${tokenId.slice(0, 8)}... erro=${error instanceof Error ? error.message : String(error)}`,
      );
      captureException(error, {
        tags: { 'redis.auth.unavailable': 'true', operation: 'isRevoked' },
        extra: { jtiPrefix: tokenId.slice(0, 8) },
      });
      if (options.failClosed) {
        throw revocationCheckUnavailable();
      }
      return false;
    }
  }

  /**
   * Revoga todos os access tokens emitidos antes deste instante para o
   * usuário, em todos os processos, via Redis AUTH. Quem ainda tem um refresh
   * token válido renova e segue; quem teve a sessão encerrada não consegue.
   */
  async revokeUserAccess(userId: string): Promise<void> {
    const normalizedUserId = String(userId || '').trim();
    if (!normalizedUserId) {
      return;
    }

    // JWT `iat` tem precisão de segundos. Usar o início do segundo atual evita
    // revogar um token novo emitido depois da ação, dentro do mesmo segundo.
    // Em troca, um token emitido antes da ação nesse mesmo segundo continua
    // valendo até expirar. Só um login no segundo exato da troca cai nisso.
    const revokedBeforeMs = Math.floor(Date.now() / 1000) * 1000;
    // O corte precisa durar tanto quanto o último token emitido antes dele.
    const ttlSeconds = Math.max(
      1,
      Math.ceil((getAccessTokenTtlMs() ?? 60 * 60 * 1000) / 1000),
    );
    this.localUserAccessRevocations.set(normalizedUserId, {
      revokedBeforeMs,
      expiresAt: revokedBeforeMs + ttlSeconds * 1000,
    });

    try {
      await this.redis.set(
        this.getUserAccessRevocationKey(normalizedUserId),
        String(revokedBeforeMs),
        'EX',
        ttlSeconds,
      );
    } catch (error) {
      this.logger.warn(
        `[TokenRevocation] Falha ao persistir corte de access tokens no Redis — revogado apenas localmente. user=${normalizedUserId.slice(0, 8)}... erro=${error instanceof Error ? error.message : String(error)}`,
      );
      captureException(error, {
        tags: {
          'redis.auth.unavailable': 'true',
          operation: 'revokeUserAccess',
        },
        extra: { userIdPrefix: normalizedUserId.slice(0, 8) },
      });
    }
  }

  /** Verifica se o `iat` de um access token está antes do corte do usuário. */
  async isUserAccessRevoked(
    userId: string,
    issuedAtSeconds: number | undefined,
    options: RevocationReadOptions = {},
  ): Promise<boolean> {
    const normalizedUserId = String(userId || '').trim();
    if (!normalizedUserId) {
      return false;
    }

    const issuedAtMs =
      typeof issuedAtSeconds === 'number' && Number.isFinite(issuedAtSeconds)
        ? issuedAtSeconds * 1000
        : 0;
    const local = this.localUserAccessRevocations.get(normalizedUserId);
    if (local && local.expiresAt <= Date.now()) {
      this.localUserAccessRevocations.delete(normalizedUserId);
    }
    if (
      local &&
      local.expiresAt > Date.now() &&
      issuedAtMs < local.revokedBeforeMs
    ) {
      return true;
    }

    try {
      const raw = await this.redis.get(
        this.getUserAccessRevocationKey(normalizedUserId),
      );
      const revokedBeforeMs = Number(raw);
      if (!Number.isFinite(revokedBeforeMs) || revokedBeforeMs <= 0) {
        return false;
      }

      // Se o Redis caiu na última gravação, o corte mais novo só existe aqui.
      if (!local || local.revokedBeforeMs < revokedBeforeMs) {
        this.localUserAccessRevocations.set(normalizedUserId, {
          revokedBeforeMs,
          expiresAt: Date.now() + 60_000,
        });
      }
      return issuedAtMs < revokedBeforeMs;
    } catch (error) {
      this.logger.warn(
        `[TokenRevocation] Redis auth indisponível ao consultar corte de access token — fail-open=${!options.failClosed}. user=${normalizedUserId.slice(0, 8)}... erro=${error instanceof Error ? error.message : String(error)}`,
      );
      captureException(error, {
        tags: {
          'redis.auth.unavailable': 'true',
          operation: 'isUserAccessRevoked',
        },
        extra: { userIdPrefix: normalizedUserId.slice(0, 8) },
      });
      if (options.failClosed) {
        throw revocationCheckUnavailable();
      }
      return false;
    }
  }

  private getUserAccessRevocationKey(userId: string): string {
    return `revoked-user-access:${userId}`;
  }
}
