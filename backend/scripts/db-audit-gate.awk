# Gate da saída de `db-audit-checks.sql` (psql com `\pset border 2`).
#
# Uso: awk -f scripts/db-audit-gate.awk saida.txt
# Sai com 1 e lista os blocos reprovados quando:
#   - a execução não chegou ao marcador final (erro de SQL no meio);
#   - blocos 1 a 6: alguma linha tem a última coluna numérica maior que zero
#     (contagens de órfãos, cross-tenant, duplicados, datas invertidas...);
#   - blocos "(esperado: vazio)": qualquer linha;
#   - blocos "(esperado: f)": última coluna `t` (no 7.2, só a linha de sgs_app,
#     porque o owner das migrations é superusuário de propósito);
#   - 7.3, 7.6 e 7.8 (dívida estrutural conhecida): mais linhas que a linha de
#     base passada em -v baseline_7_3=N -v baseline_7_6=N -v baseline_7_8=N.
#     A linha de base só impede piora; ela não esconde a dívida existente,
#     que continua listada no relatório.
# O bloco 8 é informativo e não reprova.

function trim(value) {
  gsub(/^[ \t]+|[ \t]+$/, "", value)
  return value
}

function last_cell(line,    cells, count) {
  count = split(line, cells, "|")
  # Com borda, a linha começa e termina em "|": a última célula é count - 1.
  return trim(cells[count - 1])
}

function fail(reason) {
  failures[header] = failures[header] (failures[header] == "" ? "" : "; ") reason
}

/^=== FIM DAS VERIFICACOES ===/ { finished = 1; header = ""; next }

/^=== / {
  header = $0
  columns_seen = 0
  next
}

header == "" || header ~ /^=== 8\./ { next }

/^\|/ {
  if (!columns_seen) { columns_seen = 1; next }
  value = last_cell($0)

  if (header ~ /^=== 7\.2 /) {
    if ($0 ~ /^\| *sgs_app / && $0 ~ /\| *t *\|/) fail("sgs_app com BYPASSRLS ou superusuário")
  } else if (header ~ /^=== 7\.7 /) {
    fail("índice inválido, não pronto ou não live")
  } else if (header ~ /esperado: f/) {
    if (value == "t") fail("valor t")
  } else if (header ~ /esperado: vazio/) {
    fail("linha inesperada")
  } else if (header ~ /^=== [1-6]\./) {
    if (value ~ /^[0-9]+$/ && value + 0 > 0) fail("contagem " value)
  }
  next
}

/^\([0-9]+ rows?\)/ {
  rows = substr($0, 2) + 0
  if (header ~ /^=== 7\.3 / && rows > baseline_7_3 + 0) fail(rows " linhas (base " baseline_7_3 + 0 ")")
  if (header ~ /^=== 7\.6 / && rows > baseline_7_6 + 0) fail(rows " linhas (base " baseline_7_6 + 0 ")")
  if (header ~ /^=== 7\.8 / && rows > baseline_7_8 + 0) fail(rows " linhas (base " baseline_7_8 + 0 ")")
  if (header ~ /^=== 7\.3 /) seen_7_3 = 1
  if (header ~ /^=== 7\.6 /) seen_7_6 = 1
  if (header ~ /^=== 7\.8 /) seen_7_8 = 1
}

END {
  if (!finished) {
    header = "=== execução ==="
    fail("a auditoria não chegou ao fim (erro de SQL?)")
  }
  if (finished && !(seen_7_3 && seen_7_6 && seen_7_8)) {
    header = "=== execução ==="
    fail("blocos 7.3, 7.6 ou 7.8 sem contagem de linhas")
  }
  status = 0
  for (block in failures) {
    print "REPROVADO " block " -> " failures[block]
    status = 1
  }
  exit status
}
