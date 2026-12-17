#!/usr/bin/env bash
# Deixa ativos no apt deste runner só os repositórios do próprio Ubuntu.
#
# A imagem do GitHub traz repositórios de terceiros em sources.list.d
# (Microsoft, Google Chrome, Docker...). O Chromium do Playwright não usa
# nenhum deles, mas o `apt-get update` do `playwright install --with-deps`
# consulta todos, e um 403 ou uma assinatura vencida em qualquer um derruba a
# instalação (visto duas vezes com packages.microsoft.com). O runner é
# descartável: os arquivos só mudam de pasta, e a verificação de assinatura
# dos repositórios do Ubuntu continua a mesma.
set -euo pipefail

sources_dir=/etc/apt/sources.list.d
disabled_dir=/etc/apt/sources.list.d.disabled-by-sgs

[[ -d "$sources_dir" ]] || exit 0
sudo mkdir -p "$disabled_dir"

while IFS= read -r -d '' file; do
  name="$(basename "$file")"
  case "$name" in
    ubuntu.sources | ubuntu*.list) continue ;;
  esac
  sudo mv "$file" "$disabled_dir/"
  echo "apt: repositório de terceiros desativado neste job: $name"
done < <(find "$sources_dir" -maxdepth 1 -type f \( -name '*.list' -o -name '*.sources' \) -print0)
