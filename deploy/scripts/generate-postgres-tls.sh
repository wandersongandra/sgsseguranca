#!/usr/bin/env bash
# Gera o TLS interno do Postgres: uma CA própria e um certificado de servidor
# para o host "postgres" da rede do Compose. A API, o worker e as migrations
# rodam com NODE_ENV=production, e o código exige DATABASE_SSL=true com
# verificação do certificado; esta CA é entregue a eles por NODE_EXTRA_CA_CERTS.
#
# Uso: generate-postgres-tls.sh <diretório de saída>
# Saída: ca.crt (público), server.crt e server.key (só para o Postgres).
# A chave da CA é descartada depois de assinar: para renovar, gere tudo de
# novo e reinicie postgres, api, worker e as migrations.
set -Eeuo pipefail
umask 077

out_dir=${1:?output directory is required}
if [[ -e "$out_dir/server.key" ]]; then
  echo "[postgres-tls] $out_dir already has a server key; refusing to overwrite" >&2
  exit 1
fi

command -v openssl >/dev/null || {
  echo '[postgres-tls] openssl is required' >&2
  exit 1
}

mkdir -p -- "$out_dir"
chmod 0750 "$out_dir"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 3650 \
  -subj '/CN=SGS Postgres Internal CA' \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -keyout "$work/ca.key" -out "$work/ca.crt" 2>/dev/null

openssl req -newkey rsa:3072 -sha256 -nodes \
  -subj '/CN=postgres' \
  -keyout "$work/server.key" -out "$work/server.csr" 2>/dev/null

cat > "$work/server.ext" <<'EOF'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:postgres
EOF

openssl x509 -req -sha256 -days 3650 \
  -in "$work/server.csr" -CA "$work/ca.crt" -CAkey "$work/ca.key" \
  -CAcreateserial -extfile "$work/server.ext" \
  -out "$work/server.crt" 2>/dev/null

openssl verify -CAfile "$work/ca.crt" "$work/server.crt" >/dev/null

install -m 0644 "$work/ca.crt" "$out_dir/ca.crt"
install -m 0644 "$work/server.crt" "$out_dir/server.crt"
install -m 0600 "$work/server.key" "$out_dir/server.key"
echo "[postgres-tls] internal CA and server certificate written to $out_dir"
