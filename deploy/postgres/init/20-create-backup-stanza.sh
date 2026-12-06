#!/usr/bin/env bash
set -euo pipefail

if [[ "${PGBACKREST_STANZA:-}" != "sgs" ]]; then
  echo '[sgs-postgres] backup stanza contract rejected' >&2
  exit 1
fi

pgbackrest --stanza=sgs stanza-create
pgbackrest --stanza=sgs check
