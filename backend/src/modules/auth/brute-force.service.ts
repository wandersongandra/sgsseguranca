import {
  Injectable,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
} from '@nestjs/common';
import { AuthRedisService } from '../../shared/redis/redis.service';
import { CpfUtil } from '../../shared/utils/cpf.util';
import { hashSensitiveValue } from '../../shared/security/field-encryption.util';
import { ForensicTrailService } from '../forensic-trail/forensic-trail.service';

@Injectable()
export class BruteForceService {
  private readonly logger = new Logger(BruteForceService.name);

  constructor(
    private readonly redisService: AuthRedisService,
    // Opcional para não quebrar contextos que instanciam o serviço isolado
    // (testes unitários e utilitários de linha de comando).
    @Optional() private readonly forensicTrail?: ForensicTrailService,
  ) {}

  /**
   * Registra bloqueio de força bruta na trilha forense.
   *
   * Antes disso, um bloqueio só existia como `logger.warn` — log de aplicação é
   * volátil e rotacionado, então não havia registro consultável de que uma conta
   * ou origem foi bloqueada, justamente o tipo de evento que se precisa provar
   * depois de um incidente.
   *
   * O bloqueio acontece antes da autenticação, então não há empresa. Desde a
   * migration 0428 o runtime não grava linhas sem empresa diretamente; o evento
   * vai pela função restrita a eventos globais de autenticação.
   *
   * Nunca propaga erro: falha ao registrar não pode transformar um bloqueio de
   * segurança bem-sucedido em erro de login. A falha sai como erro estruturado,
   * para alerta.
   */
  private async recordBlockEvent(
    eventType: string,
    entityId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    if (!this.forensicTrail) {
      return;
    }

    try {
      await this.forensicTrail.appendGlobalSecurityEvent({
        eventType,
        entityId,
        metadata,
      });
    } catch (err) {
      this.logger.error({
        event: 'forensic_global_security_event_failed',
        severity: 'CRITICAL',
        eventType,
        errorType: err instanceof Error ? err.name : typeof err,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private getMaxAttempts(): number {
    const v = Number(process.env.LOGIN_FAIL_MAX || 10);
    return Number.isFinite(v) ? Math.min(Math.max(Math.floor(v), 3), 50) : 10;
  }

  private getAccountMaxAttempts(): number {
    const v = Number(
      process.env.LOGIN_FAIL_ACCOUNT_MAX || process.env.LOGIN_FAIL_MAX || 10,
    );
    return Number.isFinite(v) ? Math.min(Math.max(Math.floor(v), 3), 50) : 10;
  }

  private getWindowSeconds(): number {
    const v = Number(process.env.LOGIN_FAIL_WINDOW_SECONDS || 900);
    return Number.isFinite(v)
      ? Math.min(Math.max(Math.floor(v), 60), 3600)
      : 900;
  }

  private getBlockSeconds(): number {
    const v = Number(process.env.LOGIN_FAIL_BLOCK_SECONDS || 900);
    return Number.isFinite(v)
      ? Math.min(Math.max(Math.floor(v), 60), 86400)
      : 900;
  }

  private getAccountBlockSeconds(): number {
    const v = Number(
      process.env.LOGIN_FAIL_ACCOUNT_BLOCK_SECONDS ||
        process.env.LOGIN_FAIL_BLOCK_SECONDS ||
        900,
    );
    return Number.isFinite(v)
      ? Math.min(Math.max(Math.floor(v), 60), 86400)
      : 900;
  }

  private keyCounter(tracker: string) {
    return `auth:bf:ip:${tracker}`;
  }

  private keyBlock(tracker: string) {
    return `auth:bf:block:${tracker}`;
  }

  private keyCpfCounter(cpf: string) {
    return `auth:bf:cpf:${hashSensitiveValue(cpf)}`;
  }

  private keyCpfBlock(cpf: string) {
    return `auth:bf:cpf:block:${hashSensitiveValue(cpf)}`;
  }

  async assertAllowed(tracker: string | null) {
    if (!tracker) {
      this.logger.error(
        'BruteForce: identificador do cliente indisponível — bloqueando tentativa de login (fail-closed)',
      );
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Serviço temporariamente indisponível. Tente novamente.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    // Fail-closed: se o Redis estiver indisponível, bloquear o login.
    // Nunca permitir autenticação sem proteção ativa contra brute force.
    try {
      const client = this.redisService.getClient();
      const blocked = await client.get(this.keyBlock(tracker));
      if (blocked) {
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message:
              'Muitas tentativas de login. IP temporariamente bloqueado. Tente novamente em alguns minutos.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.error(
        'BruteForce: Redis indisponível — bloqueando login por segurança (fail-closed)',
        err instanceof Error ? err.message : String(err),
      );
      throw new HttpException(
        {
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          message:
            'Serviço temporariamente indisponível. Tente novamente em instantes.',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  async registerFailure(tracker: string | null) {
    if (!tracker) {
      this.logger.error(
        'BruteForce: identificador do cliente indisponível — falha de login não pôde ser registrada',
      );
      return;
    }
    let client: ReturnType<typeof this.redisService.getClient>;
    try {
      client = this.redisService.getClient();
    } catch (err) {
      this.logger.error(
        'BruteForce: Redis indisponível — falha de login não registrada',
        err instanceof Error ? err.message : String(err),
      );
      return;
    }
    const key = this.keyCounter(tracker);
    const max = this.getMaxAttempts();
    const windowSeconds = this.getWindowSeconds();
    const blockSeconds = this.getBlockSeconds();

    // Lua script: INCR e EXPIRE na mesma operação atômica.
    // Garante que a chave NUNCA fique sem TTL mesmo em caso de crash
    // entre as duas operações — elimina risco de bloqueio permanente.
    const incrScript = `
      local count = redis.call('INCR', KEYS[1])
      if count == 1 then
        redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
      end
      return count
    `;
    try {
      const count = (await client.eval(
        incrScript,
        1,
        key,
        String(windowSeconds),
      )) as number;

      if (count >= max) {
        await client
          .multi()
          .del(key)
          .set(this.keyBlock(tracker), '1', 'EX', blockSeconds)
          .exec();
      }
    } catch (err) {
      this.logger.error(
        'BruteForce: falha ao registrar tentativa inválida por IP',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  async reset(tracker: string | null) {
    if (!tracker) return;
    try {
      const client = this.redisService.getClient();
      await client.del(this.keyCounter(tracker), this.keyBlock(tracker));
    } catch {
      // Melhor esforço: reset do contador não deve derrubar login válido.
    }
  }

  /**
   * Verifica se o CPF está bloqueado por excesso de tentativas.
   * Complementa o rate limit por IP para cobrir ataques distribuídos.
   * Resposta genérica para não permitir enumeração de CPFs.
   */
  async assertCpfAllowed(cpf: string | null) {
    if (!cpf) return;
    try {
      const client = this.redisService.getClient();
      const blocked = await client.get(this.keyCpfBlock(cpf));
      if (blocked) {
        throw new HttpException(
          {
            statusCode: HttpStatus.TOO_MANY_REQUESTS,
            message:
              'Muitas tentativas de login. Tente novamente em alguns minutos.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.error(
        'BruteForce CPF: Redis indisponível — bloqueando login por segurança (fail-closed)',
        err instanceof Error ? err.message : String(err),
      );
      throw new HttpException(
        {
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          message:
            'Serviço temporariamente indisponível. Tente novamente em instantes.',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  async registerCpfFailure(cpf: string | null) {
    if (!cpf) return;
    let client: ReturnType<typeof this.redisService.getClient>;
    try {
      client = this.redisService.getClient();
    } catch {
      return;
    }
    const key = this.keyCpfCounter(cpf);
    const max = this.getAccountMaxAttempts();
    const windowSeconds = this.getWindowSeconds();
    const blockSeconds = this.getAccountBlockSeconds();

    const incrScript = `
      local count = redis.call('INCR', KEYS[1])
      if count == 1 then
        redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
      end
      return count
    `;
    try {
      const count = (await client.eval(
        incrScript,
        1,
        key,
        String(windowSeconds),
      )) as number;

      if (count >= max) {
        // NX garante que apenas o primeiro request concorrente a atingir o
        // limiar grava a chave de bloqueio — evitando eventos forenses duplicados
        // quando várias requisições simultâneas passam pelo count >= max ao mesmo tempo.
        const results = await client
          .multi()
          .del(key)
          .set(this.keyCpfBlock(cpf), '1', 'EX', blockSeconds, 'NX')
          .exec();

        this.logger.warn({
          event: 'cpf_brute_force_blocked',
          cpf: CpfUtil.mask(cpf),
          threshold: max,
          blockSeconds,
        });

        // results[1] = [error, result] do SET NX: result === 'OK' se a chave
        // foi criada pela primeira vez (este request é o bloqueador original).
        const blockKeyWasNew =
          Array.isArray(results) &&
          Array.isArray(results[1]) &&
          results[1][1] === 'OK';

        if (blockKeyWasNew) {
          await this.recordBlockEvent(
            'AUTH_BRUTE_FORCE_ACCOUNT_BLOCKED',
            hashSensitiveValue(cpf),
            {
              subject: 'cpf',
              cpfMasked: CpfUtil.mask(cpf),
              threshold: max,
              blockSeconds,
            },
          );
        }
      }
    } catch (err) {
      this.logger.error(
        'BruteForce CPF: falha ao registrar tentativa inválida por CPF',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  async resetCpf(cpf: string | null) {
    if (!cpf) return;
    try {
      const client = this.redisService.getClient();
      await client.del(this.keyCpfCounter(cpf), this.keyCpfBlock(cpf));
    } catch {
      // Best-effort cleanup
    }
  }
}
