export const REDIS_CLIENT = 'REDIS_CLIENT';

/**
 * P1 — Redis separado por criticidade.
 *
 * REDIS_CLIENT       : Redis principal para estado operacional: locks,
 *                      quotas, heartbeat e compatibilidade do runtime.
 *                      Política: noeviction.
 *
 * REDIS_CLIENT_AUTH  : tokens de sessão/refresh, revogação de JTI.
 *                      Política: noeviction — nunca pode perder chaves de sessão.
 *
 * REDIS_CLIENT_CACHE : apenas cache recalculável de dashboard, RBAC e catálogos.
 *                      Política: allkeys-lru — pode evictar sob pressão.
 *
 * REDIS_CLIENT_RATE_LIMIT : contadores de abuso e idempotência.
 *                           Política: noeviction — falha fechado em prod.
 *
 * REDIS_CLIENT_QUEUE : reservado para integração futura com BullMQ dedicado.
 *                      BullMQ já usa sua própria conexão (forRoot connection option).
 *
 * REDIS_CLIENT_BULLMQ : conexão dedicada ao BullMQ com maxRetriesPerRequest=null.
 */
export const REDIS_CLIENT_AUTH = 'REDIS_CLIENT_AUTH';
export const REDIS_CLIENT_CACHE = 'REDIS_CLIENT_CACHE';
export const REDIS_CLIENT_QUEUE = 'REDIS_CLIENT_QUEUE';
export const REDIS_CLIENT_BULLMQ = 'REDIS_CLIENT_BULLMQ';
export const REDIS_CLIENT_RATE_LIMIT = 'REDIS_CLIENT_RATE_LIMIT';
