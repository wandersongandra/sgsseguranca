#!/usr/bin/env bash
# Gitleaks direto pela imagem oficial, fixada por digest: este repositório é
# privado e a política de Actions não aceita ações de terceiros.
# O Dependabot não atualiza este digest; a troca de versão é manual.
#
# Entrada (variáveis de ambiente):
#   BASE_SHA  commit anterior ao intervalo (opcional)
#   HEAD_SHA  último commit do intervalo (padrão: HEAD)
set -euo pipefail

# v8.30.1
GITLEAKS_IMAGE="ghcr.io/gitleaks/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f"

base="${BASE_SHA:-}"
head="${HEAD_SHA:-HEAD}"

if [[ -n "$base" && ! "$base" =~ ^0+$ ]] && git cat-file -e "${base}^{commit}" 2>/dev/null; then
  log_opts="${base}..${head}"
else
  # Sem base conhecida (agendado, branch novo, force-push): histórico completo.
  log_opts="${head}"
fi
echo "Gitleaks: git log ${log_opts}"

# O .gitleaksignore é lido do diretório de trabalho, por isso o -w /repo.
docker run --rm \
  -e GIT_CONFIG_COUNT=1 \
  -e GIT_CONFIG_KEY_0=safe.directory \
  -e GIT_CONFIG_VALUE_0=/repo \
  -v "$PWD:/repo:ro" \
  -w /repo \
  "$GITLEAKS_IMAGE" \
  git /repo --redact --verbose --no-banner --exit-code 2 --log-opts="$log_opts"
