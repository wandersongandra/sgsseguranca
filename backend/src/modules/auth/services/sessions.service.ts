import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, MoreThan, Not, Or, Repository } from 'typeorm';
import { UserSession } from '../entities/user-session.entity';
import { AuthRedisService } from '../../../shared/redis/redis.service';
import { SecurityAuditService } from '../../../shared/security/security-audit.service';
import { TokenRevocationService } from '../token-revocation.service';

export interface SessionView {
  id: string;
  ip: string;
  device: string;
  location: string;
  lastActive: Date;
  createdAt: Date;
}

@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    @InjectRepository(UserSession)
    private readonly userSessionRepository: Repository<UserSession>,
    private readonly redisService: AuthRedisService,
    private readonly securityAudit: SecurityAuditService,
    private readonly tokenRevocation: TokenRevocationService,
  ) {}

  async findAllActive(userId: string): Promise<SessionView[]> {
    const sessions = await this.userSessionRepository.find({
      where: {
        user_id: userId,
        is_active: true,
        revoked_at: IsNull(),
        expires_at: MoreThan(new Date()),
      },
      order: { last_active: 'DESC' },
    });

    return sessions.map((session) => ({
      id: session.id,
      ip: session.ip,
      device: session.device || 'unknown',
      location:
        `${session.city || ''}, ${session.state || ''}, ${session.country || ''}`
          .replace(/^, /, '')
          .replace(/, $/, ''),
      lastActive: session.last_active,
      createdAt: session.created_at,
    }));
  }

  async revokeOne(id: string, userId: string): Promise<void> {
    const session = await this.userSessionRepository.findOne({
      where: { id, user_id: userId },
    });

    if (!session) {
      throw new NotFoundException('Session not found');
    }

    session.is_active = false;
    session.revoked_at = new Date();
    await this.userSessionRepository.save(session);

    if (session.token_hash) {
      await this.redisService.revokeRefreshToken(userId, session.token_hash);
    }
    // O access token não diz de qual sessão é, então caem todos: as sessões que
    // continuam renovam sozinhas, e a encerrada não consegue.
    await this.tokenRevocation.revokeUserAccess(userId);

    this.securityAudit.sessionRevoked(userId, id, userId);
    this.logger.log({ event: 'session_revoked', userId, sessionId: id });
  }

  /**
   * Encerra as outras sessões. Sem `currentTokenHash` não dá para saber qual é
   * a atual, e todas terminam.
   */
  async revokeAllOthers(
    userId: string,
    currentTokenHash?: string,
  ): Promise<void> {
    await this.userSessionRepository.update(
      {
        user_id: userId,
        is_active: true,
        ...(currentTokenHash
          ? { token_hash: Or(IsNull(), Not(currentTokenHash)) }
          : {}),
      },
      { is_active: false, revoked_at: new Date() },
    );

    await this.redisService.clearAllRefreshTokens(userId, currentTokenHash);
    await this.tokenRevocation.revokeUserAccess(userId);

    this.securityAudit.sessionRevoked(userId, 'all', userId);
    this.logger.log({ event: 'all_sessions_revoked', userId });
  }
}
