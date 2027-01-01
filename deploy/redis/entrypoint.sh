#!/bin/sh
set -eu

if [ -z "${REDIS_PASSWORD:-}" ] || [ "${#REDIS_PASSWORD}" -lt 64 ]; then
  echo '[sgs-redis] REDIS_PASSWORD must contain at least 64 characters' >&2
  exit 1
fi

if [ "${REDIS_USERNAME:-sgs_app}" != "sgs_app" ]; then
  echo '[sgs-redis] REDIS_USERNAME must be sgs_app' >&2
  exit 1
fi

case "$REDIS_PASSWORD" in
  *[!a-fA-F0-9]*)
    echo '[sgs-redis] REDIS_PASSWORD must be hexadecimal' >&2
    exit 1
    ;;
esac

umask 077
password_hash=$(printf '%s' "$REDIS_PASSWORD" | sha256sum | awk '{print $1}')
mkdir -p /run/redis
chown root:redis /run/redis
chmod 0750 /run/redis
# Sem uma linha para o default, o Redis o recria com "on nopass ~* +@all" e
# qualquer container da rede app entraria sem senha. INFO fica liberado: o
# ioredis e o BullMQ o usam ao conectar, e ele está em @dangerous.
{
  printf 'user default off resetpass resetkeys resetchannels -@all\n'
  printf 'user sgs_app reset on #%s ~* +@all -@dangerous +@scripting +info -FLUSHALL -FLUSHDB -CONFIG -DEBUG\n' \
    "$password_hash"
} > /run/redis/users.acl
chown root:redis /run/redis/users.acl
chmod 0440 /run/redis/users.acl
unset REDIS_PASSWORD password_hash

if [ "${REDIS_APPENDONLY:-yes}" = "no" ]; then
  exec /usr/local/bin/docker-entrypoint.sh redis-server \
    --aclfile /run/redis/users.acl \
    --appendonly no \
    --save "" \
    --appendfsync everysec \
    --maxmemory "${REDIS_MAXMEMORY:?REDIS_MAXMEMORY is required}" \
    --maxmemory-policy "${REDIS_MAXMEMORY_POLICY:-noeviction}"
fi

exec /usr/local/bin/docker-entrypoint.sh redis-server \
  --aclfile /run/redis/users.acl \
  --appendonly yes \
  --appendfsync everysec \
  --maxmemory "${REDIS_MAXMEMORY:?REDIS_MAXMEMORY is required}" \
  --maxmemory-policy "${REDIS_MAXMEMORY_POLICY:-noeviction}"
