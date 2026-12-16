#!/bin/sh
# O Postgres só aceita a chave do servidor com dono postgres e modo 0600. O
# diretório do host chega somente leitura e com o dono do host, então o
# certificado e a chave são copiados para dentro do container com a posse
# certa antes de iniciar o entrypoint oficial da imagem.
set -eu

src=/run/sgs-postgres-tls
dst=/var/lib/postgresql/tls

for file in server.crt server.key; do
  if [ ! -s "$src/$file" ]; then
    echo "[sgs-postgres] TLS file missing: $file" >&2
    exit 1
  fi
done

install -d -m 0700 -o postgres -g postgres "$dst"
install -m 0644 -o postgres -g postgres "$src/server.crt" "$dst/server.crt"
install -m 0600 -o postgres -g postgres "$src/server.key" "$dst/server.key"

exec docker-entrypoint.sh "$@"
